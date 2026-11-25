import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import {
  JOB_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  areaOf,
  balanceDue,
  googleMapsUrl,
  jobTypeOf,
  sourceOptionOf,
  timeLabel,
  type Booking,
} from './booking-types'
import { getTravelLegs, travelLegsReady, type TravelLeg } from './travel-legs'
import type { InspectionReport, ReportStatus } from './report-types'
import { isB2B } from './b2b-accounts'
import type { SessionUser } from './auth'

/**
 * The job behind a report (D1: money lives on the booking, the inspection on
 * the report). The editor shows it as read-only context for inspectors
 * ("never re-entered", v291), asks the one missing customer detail (where they
 * found us, v284), and holds the Travel card (v310). Server only.
 *
 * Two ways a report has a job:
 *  • the booking's own report (bookings.report_id) — the assigned inspector
 *    drives there;
 *  • a trainee's training report (037): the session's booking. The trainee
 *    drives their own car to the session, so the Travel card records THEIR
 *    legs (client mockup v338: the trainee's shadow job records travel, and its
 *    payment reads "Training").
 */

export interface TravelPlace {
  label: string
  lat: number | null
  lng: number | null
}

export interface TravelContext {
  date: string
  /** This job, as a place. */
  job: TravelPlace & { area: string }
  home: TravelPlace
  /** The job before this one that day (same person), if any. */
  prevJob: (TravelPlace & { id: string; area: string }) | null
  /** The previous job's saved travel already goes "Next job → here" (that drive is counted there). */
  prevJobLeadsHere: boolean
  /** Where the day's last saved leg before this job ended. */
  lastStop: TravelPlace | null
  /** The next confirmed job that day, if any. */
  nextJob: (TravelPlace & { id: string; area: string }) | null
  /** 0-based position of this job in the day (legs are ordered by it). */
  index: number
  incoming: TravelLeg | null
  outgoing: TravelLeg | null
  /** Migration 034 is applied: travel can be recorded (before it, the card stays hidden and nothing is owed). */
  ready: boolean
}

export interface JobContext {
  bookingId: string
  /** Inspectors see the booking fields read-only; admins can still correct them. */
  locked: boolean
  /** The viewer is the person who drove to this job (its inspector, manager included — or the trainee on their training report). */
  ownJob: boolean
  /** Whose drive the Travel card records. */
  travellerId: string
  /** The viewer must save travel before completing: their own job, and 034 exists. */
  travelOwed: boolean
  /** A trainee's training report on this job (037); null for the customer report. */
  training: { mainName: string } | null
  customer: string
  phone: string | null
  /** Seller / showroom number (033), when the customer gave it. */
  sellerPhone: string | null
  vehicle: string
  packageLabel: string
  /** "Online / card · AED 399 · paid" — "Training" on a trainee's report. */
  payment: string
  when: string
  /** Who inspects on this report (the report's author, else the job's inspector) — under When (mockup v456). */
  inspector: string | null
  location: string
  mapsUrl: string
  /** Where the customer found us — null when unknown. */
  source: string | null
  /** v284: ask it once, for a new non-Alpha customer whose job has none. */
  needsSource: boolean
  /** A returning customer keeps their first source. */
  returningSource: string | null
  /**
   * When the source is still needed: the latest inquiry from the customer's
   * number (marketing inquiry log), as a SOURCE_OPTIONS key — the prompt
   * pre-selects it ("Matched automatically from inquiry log"); the inspector
   * can still change it and must still Save. Null when there's no match.
   */
  inquirySource: string | null
  travel: TravelContext
}

const place = (b: Pick<Booking, 'address' | 'emirate' | 'location_lat' | 'location_lng'>): TravelPlace => ({
  label: `${b.address}, ${b.emirate}`,
  lat: b.location_lat ?? null,
  lng: b.location_lng ?? null,
})

async function serverDb() {
  return isServiceConfigured() ? createServiceClient() : await createClient()
}

/** The booking whose own report this is (bookings.report_id). */
async function bookingByReport(reportId: string): Promise<Booking | null> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    return demoBookingsState().bookings.find((b) => b.report_id === reportId) ?? null
  }
  const { data } = await (await serverDb()).from('bookings').select('*').eq('report_id', reportId).maybeSingle()
  return (data as Booking | null) ?? null
}

async function bookingById(id: string): Promise<Booking | null> {
  if (IS_DEMO) {
    const [{ demoBookingsState }, { demoSessionBookingSnapshot }] = await Promise.all([import('./bookings-demo'), import('./training-demo')])
    const live = demoBookingsState().bookings.find((b) => b.id === id)
    if (live) return live
    // A demo session on a booking that isn't in the bookings demo: its stand-in.
    const snap = demoSessionBookingSnapshot(id)
    return snap ? ({ location_lat: null, location_lng: null, created_at: '', ...snap } as unknown as Booking) : null
  }
  const { data } = await (await serverDb()).from('bookings').select('*').eq('id', id).maybeSingle()
  return (data as Booking | null) ?? null
}

interface LiveSession {
  id: string
  booking_id: string | null
  main_inspector_id: string
  trainee_id: string
}

/** A training session that isn't cancelled (037); null when missing, cancelled or before 037. */
async function liveSession(id: string): Promise<LiveSession | null> {
  if (IS_DEMO) {
    const { trainingSessionsDemo } = await import('./training-demo')
    return trainingSessionsDemo().sessions.find((s) => s.id === id && !s.cancelled_at) ?? null
  }
  const { data, error } = await (await serverDb())
    .from('training_sessions')
    .select('id, booking_id, main_inspector_id, trainee_id, cancelled_at')
    .eq('id', id)
    .maybeSingle()
  if (error || !data || (data as { cancelled_at: string | null }).cancelled_at) return null
  return data as LiveSession
}

/**
 * A trainee's own training report on `bookingId` (037): who the trainee is and
 * the report's status. Null for any other report (the booking's own report,
 * a cancelled session, another job's session, or before 037).
 */
export async function traineeOnJob(reportId: string, bookingId: string): Promise<{ traineeId: string; status: ReportStatus } | null> {
  let rep: Pick<InspectionReport, 'inspector_id' | 'status' | 'report_role' | 'training_session_id'> | null = null
  if (IS_DEMO) {
    const { demoGetReport } = await import('./demo')
    rep = demoGetReport(reportId)
  } else {
    const { data, error } = await (await serverDb())
      .from('inspection_reports')
      .select('inspector_id, status, report_role, training_session_id')
      .eq('id', reportId)
      .maybeSingle()
    if (error) return null
    rep = data as typeof rep
  }
  if (!rep || rep.report_role !== 'training' || !rep.training_session_id || !rep.inspector_id) return null
  const s = await liveSession(rep.training_session_id)
  if (!s || s.booking_id !== bookingId || s.trainee_id !== rep.inspector_id) return null
  return { traineeId: s.trainee_id, status: rep.status }
}

type DayJob = Pick<Booking, 'id' | 'slot_time' | 'address' | 'emirate' | 'location_lat' | 'location_lng'>

/**
 * One person's confirmed jobs on `date`, by start time: the bookings assigned
 * to them plus — for a trainee — the training inspections they attend (037
 * sessions; no shadow bookings). Travel legs are ordered by this day.
 */
export async function travellerDay(personId: string, date: string): Promise<DayJob[]> {
  if (!personId) return []
  const live = (b: Pick<Booking, 'booking_status' | 'inspection_date'>) => b.inspection_date === date && b.booking_status !== 'cancelled' && b.booking_status !== 'pending_payment'
  const out = new Map<string, DayJob>()
  if (IS_DEMO) {
    const [{ demoBookingsState }, { trainingSessionsDemo }] = await Promise.all([import('./bookings-demo'), import('./training-demo')])
    for (const b of demoBookingsState().bookings) if (b.assigned_inspector === personId && live(b)) out.set(b.id, b)
    for (const s of trainingSessionsDemo().sessions) {
      if (s.cancelled_at || s.trainee_id !== personId || !s.booking_id || out.has(s.booking_id)) continue
      const b = await bookingById(s.booking_id)
      if (b && live(b)) out.set(b.id, b)
    }
  } else {
    const db = await serverDb()
    const cols = 'id, slot_time, address, emirate, location_lat, location_lng, booking_status, inspection_date'
    const [own, sessions] = await Promise.all([
      db.from('bookings').select(cols).eq('inspection_date', date).eq('assigned_inspector', personId).not('booking_status', 'in', '(cancelled,pending_payment)'),
      // Before 037 there are no sessions: the error just means none.
      db.from('training_sessions').select('booking_id').eq('trainee_id', personId).is('cancelled_at', null).not('booking_id', 'is', null).limit(500),
    ])
    for (const b of (own.data as (DayJob & Pick<Booking, 'booking_status' | 'inspection_date'>)[] | null) ?? []) out.set(b.id, b)
    const ids = ((sessions.data as { booking_id: string }[] | null) ?? []).map((s) => s.booking_id).filter((id) => !out.has(id))
    // Every session, not just the first 200 (a long training period would drop today's).
    for (let i = 0; !sessions.error && i < ids.length; i += 200) {
      const { data } = await db.from('bookings').select(cols).in('id', ids.slice(i, i + 200)).eq('inspection_date', date)
      for (const b of (data as (DayJob & Pick<Booking, 'booking_status' | 'inspection_date'>)[] | null) ?? []) if (live(b)) out.set(b.id, b)
    }
  }
  return [...out.values()].sort((x, y) => x.slot_time.localeCompare(y.slot_time))
}

/** An earlier booking by the same customer that has a source (a returning customer keeps it). */
async function earlierSourced(b: Booking): Promise<Booking | null> {
  if (!b.customer_phone) return null
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    return demoBookingsState().bookings.find((x) => x.id !== b.id && x.customer_phone === b.customer_phone && x.created_at < b.created_at && x.customer_source) ?? null
  }
  const { data } = await (await serverDb())
    .from('bookings')
    .select('*')
    .eq('customer_phone', b.customer_phone)
    .neq('id', b.id)
    .lt('created_at', b.created_at)
    .not('customer_source', 'is', null)
    .order('created_at')
    .limit(1)
  return ((data as Booking[] | null) ?? [])[0] ?? null
}

interface ResolvedJob {
  booking: Booking
  /** Whose drive this report's travel is. */
  traveller: string
  /** The session's main inspector, on a trainee's training report. */
  trainingMain: string | null
}

async function resolveJob(report: InspectionReport): Promise<ResolvedJob | null> {
  const own = await bookingByReport(report.id)
  if (own) return { booking: own, traveller: own.assigned_inspector ?? report.inspector_id ?? '', trainingMain: null }
  // A trainee's training report: the job is the session's booking (037).
  if (report.report_role !== 'training' || !report.training_session_id || !report.inspector_id) return null
  const s = await liveSession(report.training_session_id)
  if (!s?.booking_id || s.trainee_id !== report.inspector_id) return null
  const b = await bookingById(s.booking_id)
  return b ? { booking: b, traveller: s.trainee_id, trainingMain: s.main_inspector_id } : null
}

export async function getJobContext(report: InspectionReport, session: SessionUser): Promise<JobContext | null> {
  const job = await resolveJob(report)
  if (!job) return null
  const { booking: b, traveller, trainingMain } = job
  const training = trainingMain !== null

  const inspectorId = report.inspector_id ?? b.assigned_inspector ?? null
  const [home, day, legs, ready, earlier, mainName, inspectorName] = await Promise.all([
    homeOf(traveller),
    travellerDay(traveller, b.inspection_date),
    traveller ? getTravelLegs({ from: b.inspection_date, to: b.inspection_date, inspectorId: traveller, service: true }) : Promise.resolve([] as TravelLeg[]),
    travelLegsReady(),
    training ? Promise.resolve(null) : earlierSourced(b),
    trainingMain ? nameOf(trainingMain) : Promise.resolve(''),
    inspectorId ? nameOf(inspectorId).catch(() => '') : Promise.resolve(''),
  ])
  // The job itself is always on the day (an unassigned booking falls back to the report's author).
  const sorted = [...day.filter((x) => x.id !== b.id), b].sort((x, y) => x.slot_time.localeCompare(y.slot_time))
  const index = Math.max(0, sorted.findIndex((x) => x.id === b.id))
  const prev = index > 0 ? sorted[index - 1] : null
  const next = sorted[index + 1] ?? null
  const incoming = legs.find((l) => l.booking_id === b.id && l.direction === 'incoming') ?? null
  const outgoing = legs.find((l) => l.booking_id === b.id && l.direction === 'outgoing') ?? null
  const before = legs.filter((l) => l.seq < index * 2 + 1).sort((x, y) => y.seq - x.seq)[0] ?? null

  const type = jobTypeOf(b)
  const paid = b.payment_method === 'cash' ? (b.cash_collected_at ? 'cash collected' : 'cash to collect') : b.payment_method === 'invoice' ? 'invoiced' : b.paid_at ? 'paid' : 'unpaid'
  const balance = balanceDue(b)
  const opt = sourceOptionOf(b)
  const earlierOpt = earlier ? sourceOptionOf(earlier) : null
  // B2B work (an Alpha job, or any Alpha / Cash & Cars report) has no lead source to ask for.
  const alpha = isB2B(type) || isB2B(report.report_brand)
  const ownJob = Boolean(traveller) && traveller === session.id
  const needsSource = !opt && !alpha && !training && report.report_role !== 'training' && !earlierOpt
  // Still unknown: try the inquiry log by the customer's number (only when there is one).
  const phone = b.customer_phone || report.customer_phone || null
  const inquiry = needsSource && phone ? await inquiryOption(phone) : null

  return {
    bookingId: b.id,
    // A walk-in job (D1) has no customer yet — the inspector types them into the report,
    // and completion copies them onto the job (lib/walk-in.ts).
    locked: session.profile.role !== 'admin' && !b.walk_in,
    ownJob,
    travellerId: traveller,
    travelOwed: ownJob && ready,
    training: training ? { mainName: mainName || 'the main inspector' } : null,
    customer: b.walk_in && b.customer_name === 'Walk-in customer' ? 'Walk-in — enter the customer below' : b.customer_name,
    phone: b.customer_phone || null,
    sellerPhone: b.seller_phone || null,
    vehicle: [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' '),
    packageLabel: JOB_TYPE_LABELS[type],
    // The trainee's job carries no money (mockup v338: payment "Training").
    payment: training
      ? 'Training'
      : `${PAYMENT_METHOD_LABELS[b.payment_method ?? 'online']} · AED ${Number(b.total_price ?? 0).toLocaleString('en-AE')} · ${paid}${balance ? ` · balance AED ${balance} due` : ''}`,
    when: `${new Date(`${b.inspection_date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })} · ${timeLabel(b.slot_time)}`,
    inspector: inspectorName || null,
    location: !b.emirate || (b.address ?? '').toLowerCase().includes(b.emirate.toLowerCase()) ? b.address : `${b.address}, ${b.emirate}`,
    mapsUrl: b.location_url || googleMapsUrl(b),
    source: training ? null : opt ? `${opt.label}${b.source_detail ? ` · ${b.source_detail}` : ''}` : null,
    needsSource,
    returningSource: !training && !opt && earlierOpt ? earlierOpt.label : null,
    inquirySource: inquiry,
    travel: {
      date: b.inspection_date,
      job: { ...place(b), area: areaOf(b) },
      home: { label: home.label || 'Home', lat: home.lat, lng: home.lng },
      prevJob: prev ? { ...place(prev), id: prev.id, area: areaOf(prev) } : null,
      prevJobLeadsHere: Boolean(prev && legs.some((l) => l.booking_id === prev.id && l.direction === 'outgoing' && l.leg_type === 'next_job' && l.next_booking_id === b.id)),
      lastStop: before ? { label: before.to_label, lat: before.to_lat, lng: before.to_lng } : null,
      nextJob: next ? { ...place(next), id: next.id, area: areaOf(next) } : null,
      index,
      incoming,
      outgoing,
      ready,
    },
  }
}

/**
 * What a job-linked report still needs before it can be completed (v456):
 * the one missing customer detail (where a new customer found us) and — when
 * the person who drove there completes it (the job's inspector, or the trainee
 * on their own training report) — that drive's travel. Null when nothing's
 * missing or the report has no job. Travel isn't required before migration
 * 034 exists.
 */
export async function jobCompletionError(report: InspectionReport, session: SessionUser): Promise<string | null> {
  const job = await getJobContext(report, session).catch(() => null)
  if (!job) return null
  const missing: string[] = []
  if (job.needsSource) missing.push('Record how the customer found us (top of the report).')
  if (job.travelOwed && !(job.travel.incoming && job.travel.outgoing)) missing.push('Save your travel (where you came from and where you’re going next).')
  return missing.length ? missing.join(' ') : null
}

/**
 * The traveller's home (031): its label AND its pin. Without the pin a home typed
 * as a street address can't be placed by the area model, so every "Home" leg
 * asked for km by hand (the dispatch engine already uses the pin).
 */
async function homeOf(inspectorId: string): Promise<TravelPlace> {
  const none: TravelPlace = { label: '', lat: null, lng: null }
  if (!inspectorId) return none
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    const i = demoBookingsState().inspectors.find((x) => x.id === inspectorId)
    return i ? { label: i.home_label ?? '', lat: i.home_lat ?? null, lng: i.home_lng ?? null } : none
  }
  const { data, error } = await (await serverDb()).from('inspector_profiles').select('home_label, home_lat, home_lng').eq('id', inspectorId).maybeSingle()
  if (error) return none
  const h = data as { home_label: string | null; home_lat: number | null; home_lng: number | null } | null
  if (!h) return none
  // Both or neither (admin_set_home refuses half a point).
  const pinned = h.home_lat != null && h.home_lng != null
  return { label: h.home_label ?? '', lat: pinned ? Number(h.home_lat) : null, lng: pinned ? Number(h.home_lng) : null }
}

/**
 * The SOURCE_OPTIONS key for the latest inquiry from `phone` (marketing
 * inquiry log, via lib/bookings-data inquirySourceFor). Loaded on demand so the
 * completion check doesn't pull the scheduling module in. Null on no match or
 * any error — the inspector then just picks the source.
 */
async function inquiryOption(phone: string): Promise<string | null> {
  try {
    const { inquirySourceFor } = await import('./bookings-data')
    const hit = await inquirySourceFor(phone)
    return hit ? (sourceOptionOf({ customer_source: hit.source, source_attribution: hit.attribution })?.key ?? null) : null
  } catch {
    return null
  }
}

async function nameOf(id: string): Promise<string> {
  if (IS_DEMO) {
    const [{ demoBookingsState }, { DEMO_TEAM }] = await Promise.all([import('./bookings-demo'), import('./demo')])
    return demoBookingsState().inspectors.find((i) => i.id === id)?.full_name ?? DEMO_TEAM.find((m) => m.id === id)?.full_name ?? ''
  }
  const { data } = await (await serverDb()).from('inspector_profiles').select('full_name').eq('id', id).maybeSingle()
  return (data as { full_name: string } | null)?.full_name ?? ''
}
