import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import {
  JOB_MINUTES,
  JOB_TYPE_LABELS,
  areaOf,
  balanceDue,
  hmToMinutes,
  isCashDue,
  jobTypeOf,
  minutesToHm,
  timeLabel,
  type Booking,
  type BookingJobType,
  type BookingSource,
  type BookingStatus,
  type BookingWithInspector,
  type InspectorLite,
  type SourceAttribution,
} from './booking-types'
import {
  POLICY,
  endOf,
  evaluate,
  formatMin,
  isOff,
  moveBlockers,
  pendingStatuses,
  planDay,
  quickAvailability,
  rank,
  whyNot,
  type AvailabilityQuery,
  type Candidate,
  type DayPlan,
  type EngineCtx,
  type Option,
  type PendingStatus,
  type SchedItem,
  type Timing,
} from './scheduling'
import { ACTIVE_STATUSES, crewOf, getInspectorsLite, itemOf, loadWorld, runAutoDispatch, type ScheduleWorld } from './schedule-data'
import { noticeMessage, type NoticeKind } from './customer-notices'
import { logDispatchEvent, readDispatchEvents, type DispatchEvent } from './dispatch-events'
import { isB2B } from '@/lib/b2b-accounts'
import { laneOrder } from '@/components/bookings/v2/laneTones'

/**
 * Server-side booking queries. RLS already scopes rows — admins see every
 * booking, inspectors only the ones assigned to them — so none of these need
 * an explicit inspector filter. In preview mode (IS_DEMO) everything reads the
 * in-memory store in lib/bookings-demo.ts.
 */

/**
 * Embed the assigned inspector in the same round-trip. The `assigned_inspector`
 * hint disambiguates from the second FK to inspector_profiles (`created_by`).
 */
const WITH_INSPECTOR = '*, inspector:inspector_profiles!assigned_inspector(id, full_name)'

/** Today's date (yyyy-MM-dd) in Asia/Dubai — the slot model's timezone. */
export function dubaiToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
}

/** date (yyyy-MM-dd) + n days, without timezone drift. */
export function addDaysISO(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Minutes since midnight, Dubai, right now. */
export function dubaiNowMinutes(): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())
  return hmToMinutes(parts)
}

// ── Demo helpers ─────────────────────────────────────────────────────────────

async function demoAll(): Promise<BookingWithInspector[]> {
  const { demoBookingsState, withInspector } = await import('./bookings-demo')
  return demoBookingsState().bookings.map(withInspector)
}

const byDateSlot = (a: Booking, b: Booking) =>
  a.inspection_date.localeCompare(b.inspection_date) || a.slot_time.localeCompare(b.slot_time)

/** The list's order: upcoming first, soonest at the top; then past ones, most recent first — by day AND time. */
function upcomingThenPast<T extends Booking>(rows: T[]): T[] {
  const today = dubaiToday()
  const upcoming = rows.filter((b) => b.inspection_date >= today).sort(byDateSlot)
  const past = rows.filter((b) => b.inspection_date < today).sort((a, b) => byDateSlot(b, a))
  return [...upcoming, ...past]
}

// ── Existing reads (list / detail / schedule / member) ───────────────────────

export interface BookingListFilters {
  status?: BookingStatus | 'all'
  fromDate?: string
  toDate?: string
}

export async function getBookings(filters: BookingListFilters = {}): Promise<BookingWithInspector[]> {
  if (IS_DEMO) {
    return upcomingThenPast(
      (await demoAll())
        .filter((b) => (filters.status && filters.status !== 'all' ? b.booking_status === filters.status : b.booking_status !== 'pending_payment'))
        .filter((b) => (!filters.fromDate || b.inspection_date >= filters.fromDate) && (!filters.toDate || b.inspection_date <= filters.toDate)),
    )
  }
  const supabase = await createClient()
  let query = supabase.from('bookings').select(WITH_INSPECTOR)

  if (filters.status && filters.status !== 'all') {
    query = query.eq('booking_status', filters.status)
  } else {
    // Default/"All" view hides transient pre-payment holds — they last ≤30 min
    // and would otherwise clutter the list. They still occupy the slot on the
    // schedule view. (Inspectors never see holds anyway: a hold has no assigned
    // inspector, so RLS already excludes it.)
    query = query.neq('booking_status', 'pending_payment')
    // …and abandoned website checkouts (a hold that expired unpaid becomes
    // cancelled + failed) — dozens of these would bury the real bookings.
    query = query.or('booking_status.neq.cancelled,payment_status.neq.failed')
  }
  if (filters.fromDate) query = query.gte('inspection_date', filters.fromDate)
  if (filters.toDate) query = query.lte('inspection_date', filters.toDate)

  // The 300 most recent by inspection date (an ascending limit would keep the
  // OLDEST 300 and drop today's jobs), then shown upcoming-first: soonest
  // upcoming at the top, past ones after, most recent first.
  const { data } = await query.order('inspection_date', { ascending: false }).order('created_at', { ascending: false }).limit(300)
  // Same-day jobs used to follow their created order (11:00 above 10:00) — order by time.
  return upcomingThenPast((data as BookingWithInspector[]) || [])
}

export async function getBookingById(id: string): Promise<BookingWithInspector | null> {
  if (IS_DEMO) return (await demoAll()).find((b) => b.id === id) ?? null
  const supabase = await createClient()
  const { data } = await supabase.from('bookings').select(WITH_INSPECTOR).eq('id', id).maybeSingle()
  return (data as BookingWithInspector) || null
}

export interface BookingStats {
  /** Active inspections happening today. */
  today: number
  /** Active inspections in the next 7 days (today inclusive). */
  upcoming: number
  /** Paid bookings awaiting a confirmation call ('paid_new'). */
  newPaid: number
}

export async function getBookingStats(): Promise<BookingStats> {
  const today = dubaiToday()
  // today + the next 6 days = 7 calendar days inclusive (matches the "Next 7
  // days" card label and the BookingStats.upcoming doc comment).
  const weekAhead = addDaysISO(today, 6)
  if (IS_DEMO) {
    const all = await demoAll()
    const active = all.filter((b) => ACTIVE_STATUSES.includes(b.booking_status))
    return {
      today: active.filter((b) => b.inspection_date === today).length,
      upcoming: active.filter((b) => b.inspection_date >= today && b.inspection_date <= weekAhead).length,
      newPaid: all.filter((b) => b.booking_status === 'paid_new').length,
    }
  }
  const supabase = await createClient()

  const [todayRes, upcomingRes, newPaidRes] = await Promise.all([
    supabase
      .from('bookings')
      .select('id', { count: 'exact', head: true })
      .eq('inspection_date', today)
      .in('booking_status', ACTIVE_STATUSES),
    supabase
      .from('bookings')
      .select('id', { count: 'exact', head: true })
      .gte('inspection_date', today)
      .lte('inspection_date', weekAhead)
      .in('booking_status', ACTIVE_STATUSES),
    supabase
      .from('bookings')
      .select('id', { count: 'exact', head: true })
      .eq('booking_status', 'paid_new'),
  ])

  return {
    today: todayRes.count || 0,
    upcoming: upcomingRes.count || 0,
    newPaid: newPaidRes.count || 0,
  }
}

/** Next active inspections from today onwards (dashboard "next inspections" list). */
export async function getUpcomingBookings(limit = 5): Promise<BookingWithInspector[]> {
  if (IS_DEMO) {
    const today = dubaiToday()
    return (await demoAll())
      .filter((b) => b.inspection_date >= today && ACTIVE_STATUSES.includes(b.booking_status))
      .sort(byDateSlot)
      .slice(0, limit)
  }
  const supabase = await createClient()
  const { data } = await supabase
    .from('bookings')
    .select(WITH_INSPECTOR)
    .gte('inspection_date', dubaiToday())
    .in('booking_status', ACTIVE_STATUSES)
    .order('inspection_date', { ascending: true })
    .order('slot_time', { ascending: true })
    .limit(limit)
  return (data as BookingWithInspector[]) || []
}


/** All bookings assigned to one inspector — admin views a member's job history. */
export async function getInspectorBookings(inspectorId: string): Promise<BookingWithInspector[]> {
  if (IS_DEMO) {
    return (await demoAll())
      .filter((b) => b.assigned_inspector === inspectorId)
      .sort((a, b) => b.inspection_date.localeCompare(a.inspection_date))
      .slice(0, 50)
  }
  const supabase = await createClient()
  const { data } = await supabase
    .from('bookings')
    .select(WITH_INSPECTOR)
    .eq('assigned_inspector', inspectorId)
    .order('inspection_date', { ascending: false })
    .limit(50)
  return (data as BookingWithInspector[]) || []
}

/**
 * Today's booked jobs this person hasn't started a report for. "Choose a
 * package" asks about them first: a report started there instead of from the
 * booking made a second, walk-in job for the same car, so its price counted
 * twice (found on live, 2026-12-15). A failed read returns none — it must never
 * stop someone starting a report.
 */
export async function getUnstartedJobsToday(inspectorId: string): Promise<Booking[]> {
  const today = dubaiToday()
  const statuses = ['paid_new', 'time_confirmed', 'inspection_in_progress']
  if (IS_DEMO) {
    return (await demoAll())
      .filter((b) => b.assigned_inspector === inspectorId && b.inspection_date === today && !b.report_id && statuses.includes(b.booking_status))
      .sort((a, b) => a.slot_time.localeCompare(b.slot_time))
  }
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('bookings')
    .select('*')
    .eq('assigned_inspector', inspectorId)
    .eq('inspection_date', today)
    .is('report_id', null)
    .in('booking_status', statuses)
    .order('slot_time', { ascending: true })
  if (error) console.error('[unstarted jobs] read failed', error.message)
  return (data as Booking[]) ?? []
}

/**
 * Exact count of all bookings assigned to one inspector. getInspectorBookings
 * caps its list at 50 rows for rendering, so its length undercounts a busy
 * inspector — use this for the "Assigned jobs" stat instead.
 */
export async function getInspectorBookingCount(inspectorId: string): Promise<number> {
  if (IS_DEMO) return (await demoAll()).filter((b) => b.assigned_inspector === inspectorId).length
  const supabase = await createClient()
  const { count } = await supabase
    .from('bookings')
    .select('id', { count: 'exact', head: true })
    .eq('assigned_inspector', inspectorId)
  return count || 0
}

/** Active inspectors for assignment dropdowns (admin UI). */
export async function getActiveInspectors(): Promise<{ id: string; full_name: string }[]> {
  if (IS_DEMO) return (await getInspectorsLite()).map(({ id, full_name }) => ({ id, full_name }))
  const supabase = await createClient()
  const { data } = await supabase
    .from('inspector_profiles')
    .select('id, full_name')
    .eq('status', 'active')
    .neq('role', 'developer')
    .order('full_name', { ascending: true })
  return (data as { id: string; full_name: string }[]) || []
}

// ════════════════════════════════════════════════════════════════════════
// Bookings v2 — on the scheduling engine (lib/scheduling.ts, v456)
// ════════════════════════════════════════════════════════════════════════

export { getInspectorsLite } from './schedule-data'

/** One inspector's day off; undefined when migration 028 isn't applied. */
export async function getInspectorDayOff(id: string): Promise<number | null | undefined> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    return demoBookingsState().inspectors.find((i) => i.id === id)?.day_off ?? null
  }
  const supabase = await createClient()
  const { data, error } = await supabase.from('inspector_profiles').select('day_off').eq('id', id).maybeSingle()
  if (error) return undefined
  return (data as { day_off: number | null } | null)?.day_off ?? null
}

/**
 * The latest Marketing inquiry's channel for a phone (v456: a booking made for
 * a logged lead takes its source from that inquiry). Null when there's none or
 * the inquiry log can't be read — the booking then simply has no source.
 */
export async function inquirySourceFor(phone: string): Promise<{ source: BookingSource; attribution: SourceAttribution | null } | null> {
  const { normalizePhone } = await import('./marketing-types')
  const digits = normalizePhone(phone)
  if (!digits) return null
  type Row = { source: BookingSource; ad_attribution: SourceAttribution | null; received_at: string }
  let row: Row | null = null
  if (IS_DEMO) {
    const { demoState } = await import('./marketing-demo')
    row = (demoState().inquiries as unknown as (Row & { phone: string })[]).filter((i) => i.phone === digits).sort((a, b) => b.received_at.localeCompare(a.received_at))[0] ?? null
  } else {
    const supabase = await createClient()
    const { data, error } = await supabase.from('marketing_inquiries').select('source, ad_attribution, received_at').eq('phone', digits).order('received_at', { ascending: false }).limit(1).maybeSingle()
    if (error) return null
    row = (data as Row | null) ?? null
  }
  return row ? { source: row.source, attribution: row.ad_attribution ?? null } : null
}

const first = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] || ''

/** "Khalid 2 of 4 left" / "Abdullah Day off" for one day. */
export interface CapacityInfo {
  inspector: InspectorLite
  dayOff: boolean
  jobs: number
  left: number
}

/**
 * The team's schedule for whoever is looking. `viewer` null = CEO / Admin: their
 * own client already reads everything. An inspector's id = a coordinator (the
 * caller has checked bookingsRole): under RLS their client reads only their own
 * profile and jobs, so the "team" was them alone and every colleague's time
 * looked free. They get the whole team's day through the service client, with
 * colleagues' customers by first name only.
 */
async function teamWorld(from: string, to: string, viewer: string | null): Promise<ScheduleWorld> {
  if (!viewer) return loadWorld(from, to)
  const world = await loadWorld(from, to, !IS_DEMO && isServiceConfigured() ? createServiceClient() : undefined)
  return { ...world, ctx: { ...world.ctx, items: world.ctx.items.map((i) => (i.inspectorId === viewer ? i : { ...i, customer: shortCustomer(i.customer) })) } }
}

/** "Sara Ahmed" → "Sara"; "Training · Sara Ahmed" → "Training · Sara". */
const shortCustomer = (name: string) => {
  const training = name.startsWith('Training · ')
  return `${training ? 'Training · ' : ''}${first(training ? name.slice('Training · '.length) : name)}`
}

function capacityOf(world: ScheduleWorld, date: string): CapacityInfo[] {
  return world.team.map((inspector) => {
    const crew = world.ctx.team.find((c) => c.id === inspector.id)!
    const jobs = world.ctx.items.filter((i) => i.date === date && i.inspectorId === inspector.id && i.kind === 'job').length
    return { inspector, dayOff: isOff(crew, date), jobs, left: Math.max(0, POLICY.dailyTarget - jobs) }
  })
}

// ── Customer notices (032 customer_notices) ─────────────────────────────────

export interface NoticeView {
  id: string
  bookingId: string
  kind: NoticeKind
  message: string
  createdAt: string
  customer: string
  phone: string
}

async function readOpenNotices(): Promise<NoticeView[]> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    const s = demoBookingsState()
    return s.notices
      .filter((n) => !n.handled_at)
      .map((n) => {
        const b = s.bookings.find((x) => x.id === n.booking_id)
        return { id: n.id, bookingId: n.booking_id, kind: n.kind, message: n.message, createdAt: n.created_at, customer: b?.customer_name ?? '', phone: b?.customer_phone ?? '' }
      })
  }
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('customer_notices')
    .select('id, booking_id, kind, message, created_at, booking:bookings(customer_name, customer_phone)')
    .is('handled_at', null)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) return []
  type Row = { id: string; booking_id: string; kind: NoticeKind; message: string; created_at: string; booking: { customer_name: string; customer_phone: string } | null }
  return ((data as unknown as Row[]) ?? []).map((n) => ({
    id: n.id,
    bookingId: n.booking_id,
    kind: n.kind,
    message: n.message,
    createdAt: n.created_at,
    customer: n.booking?.customer_name ?? '',
    phone: n.booking?.customer_phone ?? '',
  }))
}

/**
 * Queue a notice once (an open notice of the same kind isn't duplicated).
 * `since` (ISO): also skip it when one of that kind was already queued for the
 * booking at or after that moment — even if staff have since marked it handled
 * (the board re-derives "displaced" on every load; without this a handled
 * message came straight back). Resolves to the new notice's id, or null when
 * nothing was queued.
 */
export async function queueNotice(bookingId: string, kind: NoticeKind, message: string, since?: string | null): Promise<string | null> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    const s = demoBookingsState()
    if (s.notices.some((n) => n.booking_id === bookingId && n.kind === kind && (!n.handled_at || (since != null && n.created_at >= since)))) return null
    const id = `demo-n-${s.notices.length + 1}`
    s.notices.push({ id, booking_id: bookingId, kind, message, created_at: new Date().toISOString(), handled_at: null })
    return id
  }
  const supabase = await createClient()
  if (since != null) {
    const { data: prior, error: priorErr } = await supabase
      .from('customer_notices')
      .select('id')
      .eq('booking_id', bookingId)
      .eq('kind', kind)
      .gte('created_at', since)
      .limit(1)
    if (priorErr || (prior?.length ?? 0) > 0) return null
  }
  // The partial unique index (032) refuses a second open notice; that's fine.
  const { data, error } = await supabase.from('customer_notices').insert({ booking_id: bookingId, kind, message }).select('id').maybeSingle()
  return error ? null : ((data as { id: string } | null)?.id ?? null)
}

/**
 * Re-point a pending payment at the inspector the engine now draws it on (v591
 * "re-delegated": the customer keeps their time; nothing was ever reserved).
 * Only while it's still unpaid and waiting.
 */
async function movePending(bookingId: string, inspectorId: string): Promise<boolean> {
  if (IS_DEMO) {
    const { demoBookingsState, demoUpdateBooking } = await import('./bookings-demo')
    const b = demoBookingsState().bookings.find((x) => x.id === bookingId)
    if (!b || b.paid_at || b.booking_status !== 'pending_payment') return false
    return Boolean(demoUpdateBooking(bookingId, { hold_inspector: inspectorId }))
  }
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('bookings')
    .update({ hold_inspector: inspectorId })
    .eq('id', bookingId)
    .eq('booking_status', 'pending_payment')
    .is('paid_at', null)
    .select('id')
  return !error && (data?.length ?? 0) > 0
}

// ── Board (Awaiting payment, Dispatch review, customer updates) ─────────────

/**
 * A payment link waiting for its customer (v591 — nothing is ever reserved):
 *  - pending  Pending payment: the time is still sellable
 *  - fpw      First Paid Wins: competing with another unpaid request for the same capacity
 *  - taken    the time went to confirmed work (the other customer paid first) — offer another time
 */
export type AwaitingState = 'pending' | 'fpw' | 'taken'

export interface AwaitingView {
  booking: BookingWithInspector
  state: AwaitingState
  /** First name of the inspector it's drawn on (tentative — reserves nothing). */
  holdName: string | null
  /** First Paid Wins: the group it's in (same key on every member) and the rival customers. */
  group: { key: string; startMin: number; area: string } | null
  rivals: string[]
  /** Taken: who has the time now. */
  takenBy: string[]
  /** Khalid (manager) follows up with customers on his own; others go through the manager. */
  callsCustomer: boolean
  /** Taken: up to 3 times that work right now (the engine's nearest), empty otherwise. */
  alternatives: { date: string; slot: string; inspector: string }[]
  /** Taken: what the customer has been told, or still needs to be told. */
  told: { tone: 'todo' | 'done'; text: string } | null
}

export interface ReviewView {
  booking: BookingWithInspector
  reason: string
}

export interface BoardData {
  today: string
  serverNow: number
  team: InspectorLite[]
  capacity: CapacityInfo[]
  awaiting: AwaitingView[]
  review: ReviewView[]
  notices: NoticeView[]
  /** Jobs automatic dispatch assigned while loading this page. */
  autoAssigned: number
  /** v414: what dispatch and the payment engine did on their own, newest first. */
  events: DispatchEvent[]
  /**
   * Event id → the booking an "auto-assigned" event placed, while it's still
   * upcoming and with that inspector — so the row can hand the job to them on
   * WhatsApp (automatic dispatch doesn't message anyone).
   */
  eventJobs: Record<string, BookingWithInspector>
  /** First Paid Wins requests right now (each customer counted once). */
  fpwActive: number
}

/** "First Paid Wins" groups: members that share capacity, keyed by their smallest id. */
function fpwGroups(statuses: Map<string, PendingStatus>): Map<string, string> {
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    const p = parent.get(x) ?? x
    if (p === x) return x
    const r = find(p)
    parent.set(x, r)
    return r
  }
  for (const [id, st] of statuses) {
    if (st.state !== 'fpw') continue
    for (const r of st.rivals) {
      const a = find(id)
      const b = find(r.id)
      if (a !== b) parent.set(a > b ? a : b, a > b ? b : a)
    }
  }
  const out = new Map<string, string>()
  for (const [id, st] of statuses) if (st.state === 'fpw') out.set(id, find(id))
  return out
}

/**
 * Everything the Bookings page's action lanes render (runs automatic dispatch first).
 * `viewer`: an inspector's id (see teamWorld) — they get the payment links they made
 * or that are drawn on them; moving requests and customer notices stay the manager's.
 */
export async function getBookingsBoard(viewer: string | null = null): Promise<BoardData> {
  const today = dubaiToday()
  const dispatched = await runAutoDispatch().catch(() => ({ assigned: [], review: [] }))
  // Awaiting payment lists EVERY open payment link — one for a date more than a
  // month out (a bank transfer especially, which is only confirmed from this
  // board) would otherwise never show up. Load far enough to cover the latest.
  const horizon = await pendingHorizon(today)
  const [world, notices] = await Promise.all([teamWorld(today, horizon, viewer), readOpenNotices()])
  const managers = new Set(world.team.filter((i) => i.is_manager).map((i) => i.id))
  const nameOf = (id: string | null | undefined) => first(world.team.find((i) => i.id === id)?.full_name)
  const statuses = pendingStatuses(world.ctx)
  const groups = fpwGroups(statuses)
  const byId = new Map(world.ctx.items.map((i) => [i.id, i]))
  const awaiting: AwaitingView[] = []

  for (const b of world.bookings) {
    if (b.booking_status !== 'pending_payment') continue
    if (viewer && b.hold_inspector !== viewer && b.created_by !== viewer) continue
    const item = itemOf(b)
    const st = item ? statuses.get(b.id) : undefined
    if (!item || !st) continue
    // Re-delegated: the engine now draws it on a colleague at the customer's same time.
    if (!viewer && st.state !== 'taken' && st.inspector && b.hold_inspector && st.inspector.id !== b.hold_inspector) {
      const from = nameOf(b.hold_inspector)
      // Who pushed it off the old inspector, worked out now — the log keeps only its message.
      const cause = pendingMoveCause(world, item, b.hold_inspector)
      if (await movePending(b.id, st.inspector.id)) {
        await logDispatchEvent(null, {
          bookingId: b.id,
          kind: 'soft_hold_moved',
          message: `${first(b.customer_name)}’s pending payment moved ${from || 'inspector'} → ${st.inspector.name}${cause ? ` (${cause} took ${from ? `${from}’s` : 'the'} time)` : ''} · customer time kept (${timeLabel(b.slot_time)})`,
        }).catch(() => null)
      }
    }
    // Only a customer who lost their time needs other times — one engine pass per such request, shared with the notice below.
    const alts = st.state === 'taken' ? alternativesFor(world, b, 3) : []
    const groupKey = groups.get(b.id) ?? null
    const members = groupKey ? [...groups].filter(([, k]) => k === groupKey).map(([id]) => byId.get(id)).filter((x): x is SchedItem => Boolean(x)) : []
    const view: AwaitingView = {
      booking: b,
      state: st.state,
      holdName: st.inspector?.name ?? nameOf(b.hold_inspector),
      group: groupKey ? { key: groupKey, startMin: Math.min(...members.map((m) => m.startMin)), area: item.area } : null,
      rivals: members.filter((m) => m.id !== b.id).map((m) => m.customer),
      takenBy: st.takenBy.map((t) => t.customer).filter(Boolean),
      callsCustomer: managers.has(st.inspector?.id ?? b.hold_inspector ?? ''),
      alternatives: alts.map((o) => ({ date: o.date, slot: minutesToHm(o.startMin), inspector: o.best.crew.name })),
      told: null,
    }
    awaiting.push(view)
    // The time went to confirmed work (the other customer paid first): the
    // customer needs a ready message with alternatives — once per placement (a
    // move restarts hold_created_at), not again on every load after it's handled.
    if (!viewer && st.state === 'taken' && !notices.some((n) => n.bookingId === b.id && n.kind === 'original_time_lost')) {
      const message = noticeMessage('original_time_lost', b.customer_name, timeLabel(b.slot_time), alts.map((o) => whenLabel(o.date, o.startMin, today)))
      const noticeId = await queueNotice(b.id, 'original_time_lost', message, b.hold_created_at ?? b.created_at)
      if (noticeId) {
        await logDispatchEvent(null, { bookingId: b.id, kind: 'soft_hold_displaced', message: `${first(b.customer_name)}’s time was taken by ${view.takenBy.join(', ') || 'a paid booking'} · “offer another time” message queued` }).catch(() => null)
        // Shown in this render too, under its real id so "Mark handled" works straight away.
        notices.unshift({ id: noticeId, bookingId: b.id, kind: 'original_time_lost', message, createdAt: new Date().toISOString(), customer: b.customer_name, phone: b.customer_phone })
      }
    }
    view.told = toldLine(view, notices)
  }
  // What needs a person first: lost times, then First Paid Wins races, then the rest — each soonest first.
  const order: Record<AwaitingState, number> = { taken: 0, fpw: 1, pending: 2 }
  awaiting.sort(
    (a, b) =>
      order[a.state] - order[b.state] ||
      (a.group?.key ?? '').localeCompare(b.group?.key ?? '') ||
      a.booking.inspection_date.localeCompare(b.booking.inspection_date) ||
      a.booking.slot_time.localeCompare(b.booking.slot_time),
  )

  const review = (viewer ? [] : world.bookings)
    .filter((b) => ACTIVE_STATUSES.includes(b.booking_status) && !b.assigned_inspector && b.booking_status !== 'report_sent')
    .sort((a, b) => (a.paid_at ?? a.created_at).localeCompare(b.paid_at ?? b.created_at))
    .map((b) => ({ booking: b, reason: b.dispatch_review_reason ?? dispatched.review.find((r) => r.id === b.id)?.reason ?? 'Waiting for dispatch' }))

  const events = viewer ? [] : await readDispatchEvents(8).catch(() => [])
  const eventJobs: Record<string, BookingWithInspector> = {}
  for (const e of events) {
    if (e.kind !== 'auto_assigned' || !e.bookingId) continue
    const b = world.bookings.find((x) => x.id === e.bookingId)
    if (b?.assigned_inspector && b.inspection_date >= today && (b.booking_status === 'paid_new' || b.booking_status === 'time_confirmed')) eventJobs[e.id] = b
  }

  return {
    today,
    serverNow: Date.now(),
    team: world.team,
    capacity: capacityOf(world, today),
    awaiting,
    review,
    notices,
    autoAssigned: dispatched.assigned.length,
    events,
    eventJobs,
    fpwActive: awaiting.filter((a) => a.state === 'fpw').length,
  }
}

/**
 * Why a pending payment had to leave its inspector: the customers whose work
 * now overlaps it there, or sits too close before / after to drive between.
 * "Omar’s booking" / "Sara’s pending payment"; null when nothing explains it.
 */
function pendingMoveCause(world: ScheduleWorld, p: SchedItem, inspectorId: string): string | null {
  const crew = world.ctx.team.find((c) => c.id === inspectorId)
  if (!crew) return null
  const c = evaluate(world.ctx, crew, { id: p.id, date: p.date, startMin: p.startMin, durationMin: p.durationMin, place: p.place, area: p.area, alpha: p.alpha })
  const around = world.ctx.items.filter((i) => i.date === p.date && i.inspectorId === inspectorId && i.id !== p.id)
  const clash = around.filter((i) => i.startMin < endOf(p) && p.startMin < endOf(i))
  const tight = [c.prev && c.before.kind === 'direct' && c.before.tooTight ? c.prev : null, c.next && c.after?.kind === 'direct' && c.after.tooTight ? c.next : null]
  const by = [...clash, ...tight].filter((i): i is SchedItem => Boolean(i?.customer))
  const names = [...new Set(by.map((i) => first(i.customer)).filter(Boolean))]
  if (!names.length) return null
  const what = by.every((i) => i.kind === 'pending') ? 'pending payment' : 'booking'
  return `${names.slice(0, 2).join(' & ')}’s ${what}`
}

/** One line for a "time taken" card: has the customer been told, or is it still to do? */
function toldLine(a: AwaitingView, notices: NoticeView[]): AwaitingView['told'] {
  if (a.state !== 'taken') return null
  const who = first(a.booking.customer_name) || 'The customer'
  const open = notices.find((n) => n.bookingId === a.booking.id && (n.kind === 'original_time_lost' || n.kind === 'recheck_no_capacity' || n.kind === 'payment_prevented_no_capacity'))
  if (open) return { tone: 'todo', text: `${who} hasn’t been told yet — the ready message is waiting in Customer updates.` }
  return { tone: 'done', text: `${who} was sent the “time taken” message (marked handled) — offer these times if they reply.` }
}

/** Last date the board must load: 30 days ahead, or the latest pending payment (capped at a year). */
async function pendingHorizon(today: string): Promise<string> {
  const base = addDaysISO(today, 30)
  let latest: string | null = null
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    latest = demoBookingsState()
      .bookings.filter((b) => b.booking_status === 'pending_payment' && b.inspection_date >= today)
      .reduce<string | null>((m, b) => (m && m > b.inspection_date ? m : b.inspection_date), null)
  } else {
    const supabase = await createClient()
    const { data } = await supabase
      .from('bookings')
      .select('inspection_date')
      .eq('booking_status', 'pending_payment')
      .gte('inspection_date', today)
      .order('inspection_date', { ascending: false })
      .limit(1)
      .maybeSingle()
    latest = (data as { inspection_date: string } | null)?.inspection_date ?? null
  }
  const cap = addDaysISO(today, 365)
  if (!latest || latest <= base) return base
  return latest > cap ? cap : latest
}

const whenLabel = (date: string, startMin: number, today: string) => {
  const diff = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000)
  const day = diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  return `${day} ${formatMin(startMin)}`
}

/** The nearest workable times for a booking (itself excluded), up to `n`. */
function alternativesFor(world: ScheduleWorld, b: Booking, n: number): Option[] {
  const q = queryOf(b, { mode: 'exact', time: hmToMinutes(b.slot_time) })
  const ans = quickAvailability(world.ctx, { ...q, date: b.inspection_date < world.ctx.today ? world.ctx.today : b.inspection_date })
  return (ans.recommended ? [ans.recommended] : []).concat(ans.alternatives).slice(0, n)
}

function queryOf(b: Booking, timing: Timing): AvailabilityQuery {
  const job = jobTypeOf(b)
  return {
    date: b.inspection_date,
    place: { label: `${b.address}, ${b.emirate}`, lat: b.location_lat, lng: b.location_lng },
    area: areaOf(b),
    durationMin: JOB_MINUTES[job],
    alpha: isB2B(job),
    timing,
    excludeId: b.id,
  }
}

// ── Team schedule (the proportional day timeline) ───────────────────────────

export interface TeamScheduleData {
  date: string
  serverNow: number
  today: string
  team: { id: string; full_name: string }[]
  /** Same order as `team`. */
  plans: DayPlan[]
  /** Each inspector's saved home, for the Home locations popup: the CEO and Admin only, empty for an inspector. */
  homes: { id: string; name: string; label: string; lat: number | null; lng: number | null }[]
  /** Confirmed + assigned jobs this month, per inspector (v437). */
  monthJobs: Record<string, number>
  /** "October 2026". */
  monthLabel: string
  /** Jobs per day for the day strip (confirmed + paid waiting; pending payments reserve nothing). */
  loads: Record<string, number>
  /** Paid jobs still waiting for dispatch that day (not drawn — no separate lane). */
  waiting: number
  /** Card details per booking on the day (vehicle, job type, payment label, customer). */
  info: Record<string, ScheduleCardInfo>
  /** Per-inspector load on the chosen day (the capacity strip follows the schedule's date). */
  capacity: CapacityInfo[]
}

export interface ScheduleCardInfo {
  vehicle: string
  job: string
  payment: PaymentMark
  customer: string
  phone: string
  /** Unpaid (Pending payment / First Paid Wins): the manager menu offers the payment link. */
  unpaid: boolean
  /** Card / deposit: there is a payment page to open or copy. */
  link: boolean
  /** Completed: can't be cancelled or moved. */
  completed: boolean
  /** First Paid Wins: the other customers competing for this capacity. */
  rivals: string[]
}

/** `viewer`: an inspector's id (see teamWorld) — the same schedule without colleagues' customer details. */
export async function getTeamSchedule(date: string, viewer: string | null = null): Promise<TeamScheduleData> {
  const monthStart = `${date.slice(0, 7)}-01`
  const monthEnd = addDaysISO(addDaysISO(monthStart, 32).slice(0, 7) + '-01', -1)
  const from = monthStart < addDaysISO(date, -4) ? monthStart : addDaysISO(date, -4)
  const to = monthEnd > addDaysISO(date, 4) ? monthEnd : addDaysISO(date, 4)
  const world = await teamWorld(from, to, viewer)
  // Pending payments are drawn where the engine places them now (a lost one isn't drawn — it's in Awaiting payment).
  const statuses = pendingStatuses(world.ctx)
  const ctx = {
    ...world.ctx,
    items: world.ctx.items.map((i) => (i.kind === 'pending' ? { ...i, inspectorId: statuses.get(i.id)?.inspector?.id ?? null } : i)),
  }
  const rivalsOf = (id: string) => (statuses.get(id)?.state === 'fpw' ? (statuses.get(id)?.rivals ?? []).map((r) => r.customer) : [])
  const loads: Record<string, number> = {}
  const monthJobs: Record<string, number> = {}
  for (const i of ctx.items) {
    if (i.kind !== 'pending') loads[i.date] = (loads[i.date] ?? 0) + 1
    if (i.kind === 'job' && !i.id.includes('#') && i.inspectorId && i.date >= monthStart && i.date <= monthEnd) monthJobs[i.inspectorId] = (monthJobs[i.inspectorId] ?? 0) + 1
  }
  return {
    date,
    serverNow: Date.now(),
    today: world.ctx.today,
    team: world.team.map((i) => ({ id: i.id, full_name: i.full_name })),
    plans: ctx.team.map((c) => cardsOnly(planDay(ctx, c, date), viewer === null || viewer === c.id)),
    homes: viewer ? [] : ctx.team.map((c) => ({ id: c.id, name: c.name, label: c.home.label, lat: c.home.lat ?? null, lng: c.home.lng ?? null })),
    monthJobs,
    monthLabel: new Date(`${monthStart}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    loads,
    waiting: world.ctx.items.filter((i) => i.date === date && i.kind === 'paid_waiting').length,
    info: Object.fromEntries(
      world.bookings
        .filter((b) => b.inspection_date === date)
        .map((b) => [
          b.id,
          {
            vehicle: [b.car_make, b.car_model].filter(Boolean).join(' '),
            job: JOB_TYPE_LABELS[jobTypeOf(b)],
            payment: paymentMark(b),
            customer: viewer && b.assigned_inspector !== viewer ? first(b.customer_name) : b.customer_name,
            phone: viewer && b.assigned_inspector !== viewer ? '' : b.customer_phone,
            unpaid: b.booking_status === 'pending_payment' && !b.paid_at,
            link: b.payment_method === 'online' || b.payment_method === 'deposit' || !b.payment_method,
            completed: b.booking_status === 'report_sent',
            rivals: rivalsOf(b.id),
          },
        ]),
    ),
    capacity: capacityOf(world, date),
  }
}


/**
 * A day plan as it goes to the browser: the cards draw names, areas and times,
 * so pay rates and home pins stay on the server.
 * `full` false (an inspector looking at a colleague): "Leave home at …", not the area they live in, and
 * the customer's area without the exact address its map link would open.
 */
function cardsOnly(p: DayPlan, full: boolean): DayPlan {
  const blank = { label: '', lat: null, lng: null }
  return {
    ...p,
    crew: { ...p.crew, home: blank, commissionRate: undefined },
    blocks: p.blocks.map((b) => {
      if (b.item) return full ? b : { ...b, item: { ...b.item, place: blank } }
      return b.kind === 'leave' && !full ? { ...b, label: `Leave home at ${formatMin(b.startMin)}` } : b
    }),
  }
}

/** Has the customer paid? Shown on every schedule card: `paid` nothing left to collect, `due` money still to come in. */
export interface PaymentMark {
  tone: 'paid' | 'due' | 'neutral'
  text: string
}

export function paymentMark(b: Booking): PaymentMark {
  if (b.payment_status === 'refunded') return { tone: 'neutral', text: 'Refunded' }
  if (b.payment_method === 'invoice') return { tone: 'neutral', text: 'Invoice' }
  if (b.payment_method === 'cash') return isCashDue(b) ? { tone: 'due', text: `Cash ${aedLabel(b.total_price)} to collect` } : { tone: 'paid', text: 'Paid · cash' }
  const bal = balanceDue(b)
  if (bal > 0) return { tone: 'due', text: `Deposit paid · ${aedLabel(bal)} due` }
  if (b.paid_at || b.payment_status === 'paid') return { tone: 'paid', text: 'Paid' }
  // 'manual' = added by the team, paid outside the link (cash / transfer before payment methods existed).
  if (b.payment_status === 'manual') return { tone: 'paid', text: 'Paid offline' }
  return { tone: 'due', text: 'Not paid yet' }
}

const aedLabel = (n: number) => `AED ${Math.round(n).toLocaleString('en-AE')}`

/** One inspector's day plan (My Jobs instructions, Home). */
/** One person's day plan, and their colour on the team schedule. */
export async function getDayPlanFor(inspectorId: string, date: string): Promise<(DayPlan & { tone: number }) | null> {
  const world = await loadWorld(date, date)
  const crew = world.ctx.team.find((c) => c.id === inspectorId)
  return crew ? { ...planDay(world.ctx, crew, date), tone: laneOrder(world.ctx.team)[inspectorId] ?? 0 } : null
}

// ── Assign panel ─────────────────────────────────────────────────────────────

export interface AssignContext {
  booking: BookingWithInspector
  candidates: Candidate[]
  item: SchedItem
  /** 1-based position among jobs waiting for dispatch (payment order); null if assigned. */
  queuePos: number | null
}

export async function getAssignContext(id: string): Promise<AssignContext | null> {
  const booking = await getBookingById(id)
  if (!booking || booking.booking_status === 'cancelled') return null
  const world = await loadWorld(booking.inspection_date, addDaysISO(booking.inspection_date, 1))
  const item = itemOf(booking) ?? itemOf({ ...booking, booking_status: 'time_confirmed', assigned_inspector: null })!
  // Rank as if this job weren't placed yet, so its own slot doesn't count against anyone.
  const ctx = { ...world.ctx, items: world.ctx.items.filter((i) => i.id !== id) }
  const candidates = rank(ctx, { id, date: item.date, startMin: item.startMin, durationMin: item.durationMin, place: item.place, area: item.area, alpha: item.alpha }, 'dispatch')
  // Keep the assigned person in the list even if they're not on the dispatch team.
  if (booking.assigned_inspector && !candidates.some((c) => c.crew.id === booking.assigned_inspector)) {
    const all = await getInspectorsLite()
    const cur = all.find((i) => i.id === booking.assigned_inspector)
    if (cur) candidates.push(evaluate({ ...ctx, team: [...ctx.team, crewOf(cur)] }, crewOf(cur), { id, date: item.date, startMin: item.startMin, durationMin: item.durationMin, place: item.place, area: item.area, alpha: item.alpha }))
  }
  let queuePos: number | null = null
  if (!booking.assigned_inspector && ACTIVE_STATUSES.includes(booking.booking_status)) {
    const waiting = world.bookings
      .filter((b) => ACTIVE_STATUSES.includes(b.booking_status) && !b.assigned_inspector)
      .sort((a, b) => (a.paid_at ?? a.created_at).localeCompare(b.paid_at ?? b.created_at))
    const idx = waiting.findIndex((b) => b.id === id)
    queuePos = idx >= 0 ? idx + 1 : null
  }
  return { booking, candidates, item, queuePos }
}

// ── Quick Availability ──────────────────────────────────────────────────────

/** One time to offer, flattened for the client (no engine internals). */
export interface OptionView {
  date: string
  slot: string
  inspectorId: string
  inspector: string
  why: string[]
  /**
   * Pending payments (v591) on the chosen inspector at this time: who, and the
   * colleague they'd move to — null = another customer is waiting to pay for
   * this capacity, so selling it makes the two First Paid Wins. (Named `soft`
   * for the inquiry assistant, lib/booking-ai.ts, which reads it.)
   */
  soft: { customer: string; movesTo: string | null }[]
  compare: CompareRow[]
}

export interface CompareRow {
  id: string
  name: string
  best: boolean
  feasible: boolean
  /** "24 min from Al Quoz · 18 km" or the reason it can't. */
  route: string
  /** "—" / "Moves Omar to Fahad" / "First Paid Wins with Omar". */
  soft: string
  /** Customers already waiting to pay for this inspector's time then (First Paid Wins if sold). */
  conflicts: string[]
  /** "2 jobs today · 9 this week". */
  load: string
  status: string
}

export interface AvailabilityView {
  note: string
  requested: { date: string; slot: string; available: boolean; whyNot: string[] } | null
  recommended: OptionView | null
  alternatives: OptionView[]
  laterChoice: { option: OptionView; note: string } | null
  betterFit: { option: OptionView; note: string } | null
}

function routeText(c: Candidate): string {
  if (!c.feasible) return c.blockers[0] ?? 'Not available'
  const from = c.prev ? c.prev.area : c.crew.home.label || 'home'
  const km = c.routeKm != null ? ` · ${c.routeKm} km` : ''
  if (c.before.kind === 'home') return `Home break first · ${c.before.outMin} min out${km}`
  return `${c.before.driveMin} min from ${from}${c.before.waitMin > 0 && c.prev ? ` · ${c.before.waitMin} min wait` : ''}${km}`
}

function compareRows(o: Option): CompareRow[] {
  return o.candidates.map((c) => ({
    id: c.crew.id,
    name: c.crew.name + (c.crew.trainee ? ' (trainee)' : ''),
    best: c === o.best,
    feasible: c.feasible,
    route: routeText(c),
    soft: c.pending.length ? c.pending.map((s) => (s.movesTo ? `Moves ${first(s.item.customer)} to ${s.movesTo.name}` : `First Paid Wins with ${first(s.item.customer)}`)).join(' · ') : '—',
    conflicts: c.pending.filter((s) => !s.movesTo).map((s) => s.item.customer),
    load: `${c.dayJobs} job${c.dayJobs === 1 ? '' : 's'} that day · ${c.history.week} this week`,
    status: c.dayOff ? 'Day off' : !c.feasible ? 'Can’t' : c === o.best ? 'Recommended' : c.similar ? 'Similar' : 'Possible',
  }))
}

export function optionView(o: Option): OptionView {
  return {
    date: o.date,
    slot: minutesToHm(o.startMin),
    inspectorId: o.best.crew.id,
    inspector: o.best.crew.name,
    why: o.best.why,
    soft: o.best.pending.map((s) => ({ customer: s.item.customer, movesTo: s.movesTo?.name ?? null })),
    compare: compareRows(o),
  }
}

export interface QuickQuery {
  date: string
  address: string
  emirate?: string
  lat?: number | null
  lng?: number | null
  jobType: BookingJobType
  timing: Timing
  /** A booking to ignore (re-checking its own time). */
  excludeId?: string
}

/**
 * The engine's context with every pending payment where it's drawn now (its
 * tentative inspector after re-delegation); one whose time is already taken
 * is left off — nobody competes with a request that has lost.
 */
function withPendingPlaced(ctx: EngineCtx): EngineCtx {
  const statuses = pendingStatuses(ctx)
  return {
    ...ctx,
    items: ctx.items
      .filter((i) => i.kind !== 'pending' || statuses.get(i.id)?.state !== 'taken')
      .map((i) => (i.kind === 'pending' ? { ...i, inspectorId: statuses.get(i.id)?.inspector?.id ?? i.inspectorId } : i)),
  }
}

/** Quick Availability / Finish booking re-check / a pending request's recheck — the engine's preview. */
export async function quickCheck(q: QuickQuery, viewer: string | null = null): Promise<AvailabilityView> {
  const world = await teamWorld(q.date, addDaysISO(q.date, 8), viewer)
  const label = q.emirate && !q.address.toLowerCase().includes(q.emirate.toLowerCase()) ? `${q.address}, ${q.emirate}` : q.address
  const placed = withPendingPlaced(world.ctx)
  const ctx = q.excludeId ? { ...placed, items: placed.items.filter((i) => i.id !== q.excludeId) } : placed
  const ans = quickAvailability(ctx, {
    date: q.date,
    place: { label: label || q.emirate || 'Dubai', lat: q.lat ?? null, lng: q.lng ?? null },
    area: areaOf({ address: q.address || q.emirate || 'Dubai', emirate: q.emirate ?? '' }),
    durationMin: JOB_MINUTES[q.jobType],
    alpha: isB2B(q.jobType),
    timing: q.timing,
    excludeId: q.excludeId,
  })
  return {
    note: ans.note,
    requested: ans.requested ? { date: ans.requested.date, slot: minutesToHm(ans.requested.startMin), available: ans.requested.available, whyNot: ans.requested.whyNot } : null,
    recommended: ans.recommended ? optionView(ans.recommended) : null,
    alternatives: ans.alternatives.map(optionView),
    laterChoice: ans.laterChoice ? { option: optionView(ans.laterChoice.option), note: ans.laterChoice.note } : null,
    betterFit: ans.betterFit ? { option: optionView(ans.betterFit.option), note: ans.betterFit.note } : null,
  }
}

/**
 * For server actions: who can do a booking at its own time — the final live
 * check before a request is created, moved or paid. Pending payments never
 * block. `pinned` (v591 inspector pinning): check ONLY that inspector and
 * never silently pick somebody else; otherwise its own tentative inspector
 * while they can, else the best one. `conflicts` = customers already waiting
 * to pay for that inspector's time (selling it makes them First Paid Wins).
 */
export async function bestInspectorFor(b: Booking, pinned?: string | null, viewer: string | null = null): Promise<{ inspectorId: string | null; whyNot: string[]; conflicts: string[] }> {
  const world = await teamWorld(b.inspection_date, b.inspection_date, viewer)
  const placed = withPendingPlaced(world.ctx)
  const ctx = { ...placed, items: placed.items.filter((i) => i.id !== b.id) }
  const item = itemOf({ ...b, booking_status: 'time_confirmed', assigned_inspector: null })!
  const cands = rank(ctx, { id: b.id, date: item.date, startMin: item.startMin, durationMin: item.durationMin, place: item.place, area: item.area, alpha: item.alpha }, 'exact')
  if (pinned) {
    const c = cands.find((x) => x.crew.id === pinned)
    if (!c) return { inspectorId: null, whyNot: ['That inspector isn’t on the inspection team'], conflicts: [] }
    return c.feasible
      ? { inspectorId: c.crew.id, whyNot: [], conflicts: c.pending.filter((s) => !s.movesTo).map((s) => s.item.customer) }
      : { inspectorId: null, whyNot: [`${c.crew.name} — ${c.blockers[0] ?? 'not available'}`], conflicts: [] }
  }
  const own = cands.find((c) => c.crew.id === b.hold_inspector && c.feasible)
  const pick = own ?? (cands[0]?.feasible ? cands[0] : null)
  return { inspectorId: pick?.crew.id ?? null, whyNot: pick ? [] : whyNot(cands), conflicts: pick ? pick.pending.filter((s) => !s.movesTo).map((s) => s.item.customer) : [] }
}

/**
 * Manager moves (v591): may this booking go to `inspectorId` at `date` `time`?
 * Validated BEFORE anything changes — working hours, day off, Alpha (Khalid
 * only), confirmed work in the way, travel from the job before and on to the
 * next, never a 7th job. Unpaid requests don't block: landing on one makes the
 * two First Paid Wins (`fpwWith`).
 */
export async function checkMove(
  b: Booking,
  inspectorId: string,
  date: string,
  time: string,
): Promise<{ ok: true; fpwWith: string[]; bumps: string[]; inspector: string } | { ok: false; reason: string }> {
  const world = await loadWorld(date, date)
  const placed = withPendingPlaced(world.ctx)
  const ctx = { ...placed, items: placed.items.filter((i) => i.id !== b.id) }
  const crew = ctx.team.find((c) => c.id === inspectorId)
  if (!crew) return { ok: false, reason: 'That person isn’t on the inspection team' }
  const moved = { ...b, inspection_date: date, slot_time: time }
  const item = itemOf({ ...moved, booking_status: 'time_confirmed', assigned_inspector: inspectorId })!
  const probe = { id: b.id, date, startMin: item.startMin, durationMin: item.durationMin, place: item.place, area: item.area, alpha: item.alpha }
  const blockers = moveBlockers(ctx, crew, probe)
  if (blockers.length) return { ok: false, reason: blockers[0] }
  // Landing an unpaid request on another unpaid one: the two compete (First Paid Wins).
  // Confirmed work landing on an unpaid request takes the capacity: that customer is moved or offered another time.
  const unpaid = b.booking_status === 'pending_payment' && !b.paid_at
  const under = ctx.items.filter((i) => i.kind === 'pending' && i.inspectorId === inspectorId && i.date === date && i.startMin < endOf(probe) && probe.startMin < endOf(i)).map((i) => i.customer)
  return { ok: true, fpwWith: unpaid ? under : [], bumps: unpaid ? [] : under, inspector: crew.name }
}


/** The nearest workable times for a booking, as notice text ("today 4:00 PM"). */
export async function alternativeTextFor(b: Booking, n = 3, viewer: string | null = null): Promise<string[]> {
  const world = await teamWorld(b.inspection_date < dubaiToday() ? dubaiToday() : b.inspection_date, addDaysISO(b.inspection_date, 8), viewer)
  return alternativesFor(world, b, n).map((o) => whenLabel(o.date, o.startMin, world.ctx.today))
}
