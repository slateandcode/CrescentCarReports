import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import {
  JOB_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  balanceDue,
  googleMapsUrl,
  jobTypeOf,
  sourceOptionOf,
  timeLabel,
  type Booking,
} from './booking-types'
import type { InspectionReport } from './report-types'
import { isB2B } from './b2b-accounts'
import type { SessionUser } from './auth'

/**
 * The job behind a report (D1: money lives on the booking, the inspection on
 * the report). The editor shows it as read-only context for inspectors
 * ("never re-entered", v291) and asks the one missing customer detail (where
 * they found us, v284). Server only.
 *
 * Two ways a report has a job:
 *  • the booking's own report (bookings.report_id);
 *  • a trainee's training report (037): the session's booking (client mockup
 *    v338: its payment reads "Training").
 */

export interface JobContext {
  bookingId: string
  /** Inspectors see the booking fields read-only; admins can still correct them. */
  locked: boolean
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
}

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
  /** The session's main inspector, on a trainee's training report. */
  trainingMain: string | null
}

async function resolveJob(report: InspectionReport): Promise<ResolvedJob | null> {
  const own = await bookingByReport(report.id)
  if (own) return { booking: own, trainingMain: null }
  // A trainee's training report: the job is the session's booking (037).
  if (report.report_role !== 'training' || !report.training_session_id || !report.inspector_id) return null
  const s = await liveSession(report.training_session_id)
  if (!s?.booking_id || s.trainee_id !== report.inspector_id) return null
  const b = await bookingById(s.booking_id)
  return b ? { booking: b, trainingMain: s.main_inspector_id } : null
}

export async function getJobContext(report: InspectionReport, session: SessionUser): Promise<JobContext | null> {
  const job = await resolveJob(report)
  if (!job) return null
  const { booking: b, trainingMain } = job
  const training = trainingMain !== null

  const inspectorId = report.inspector_id ?? b.assigned_inspector ?? null
  const [earlier, mainName, inspectorName] = await Promise.all([
    training ? Promise.resolve(null) : earlierSourced(b),
    trainingMain ? nameOf(trainingMain) : Promise.resolve(''),
    inspectorId ? nameOf(inspectorId).catch(() => '') : Promise.resolve(''),
  ])
  const type = jobTypeOf(b)
  const paid = b.payment_method === 'cash' ? (b.cash_collected_at ? 'cash collected' : 'cash to collect') : b.payment_method === 'invoice' ? 'invoiced' : b.paid_at ? 'paid' : 'unpaid'
  const balance = balanceDue(b)
  const opt = sourceOptionOf(b)
  const earlierOpt = earlier ? sourceOptionOf(earlier) : null
  // B2B work (an Alpha job, or any Alpha / Cash & Cars report) has no lead source to ask for.
  const alpha = isB2B(type) || isB2B(report.report_brand)
  const needsSource = !opt && !alpha && !training && report.report_role !== 'training' && !earlierOpt
  // Still unknown: try the inquiry log by the customer's number (only when there is one).
  const phone = b.customer_phone || report.customer_phone || null
  const inquiry = needsSource && phone ? await inquiryOption(phone) : null

  return {
    bookingId: b.id,
    // A walk-in job (D1) has no customer yet — the inspector types them into the report,
    // and completion copies them onto the job (lib/walk-in.ts).
    locked: session.profile.role !== 'admin' && !b.walk_in,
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
  }
}

/**
 * What a job-linked report still needs before it can be completed (v456): the
 * one missing customer detail — where a new customer found us. Null when
 * nothing's missing or the report has no job.
 */
export async function jobCompletionError(report: InspectionReport, session: SessionUser): Promise<string | null> {
  const job = await getJobContext(report, session).catch(() => null)
  return job?.needsSource ? 'Record how the customer found us (in Details).' : null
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
