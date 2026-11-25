import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import {
  JOB_MINUTES,
  areaOf,
  hmToMinutes,
  isPendingPayment,
  jobTypeOf,
  type Booking,
  type BookingStatus,
  type BookingWithInspector,
  type InspectorLite,
} from './booking-types'
import { addDays, dispatchChoice, type Crew, type EngineCtx, type SchedItem } from './scheduling'
import { getTrainingBusy } from './training'
import { logDispatchEvent } from './dispatch-events'
import { isB2B } from '@/lib/b2b-accounts'

/**
 * Glue between the database and the scheduling engine (lib/scheduling.ts):
 * the team as Crew, bookings as schedule items, and automatic dispatch.
 * Server only.
 */

/** Statuses of a real, happening job (paid / confirmed → completed). */
export const ACTIVE_STATUSES: BookingStatus[] = ['paid_new', 'time_confirmed', 'inspection_in_progress', 'report_sent']

/** Embed the assigned inspector in the same round-trip (two FKs → hint). */
export const WITH_INSPECTOR = '*, inspector:inspector_profiles!assigned_inspector(id, full_name)'

export function dubaiToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
}

export function dubaiNowMinutes(): number {
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())
  return hmToMinutes(hm)
}

// ── Team ────────────────────────────────────────────────────────────────────

/**
 * Active team members with day off (028), home base + manager flag (031),
 * trainee flag and commission rate (payroll 029). A column that isn't there
 * yet (migration not applied) is simply treated as unset.
 */
type Db = Awaited<ReturnType<typeof createClient>> | ReturnType<typeof createServiceClient>

export async function getInspectorsLite(db?: Db): Promise<InspectorLite[]> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    return [...demoBookingsState().inspectors].sort((a, b) => a.full_name.localeCompare(b.full_name))
  }
  // Pay facts don't depend on the team read — start them together (one round trip saved per scheduling load).
  const payP = readPayFacts()
  const supabase = db ?? (await createClient())
  const tries = ['id, full_name, phone, role, day_off, home_label, home_lat, home_lng, is_manager', 'id, full_name, phone, role, day_off', 'id, full_name, phone, role']
  let rows: InspectorLite[] = []
  for (const cols of tries) {
    const { data, error } = await supabase.from('inspector_profiles').select(cols).eq('status', 'active').neq('role', 'developer').order('full_name', { ascending: true })
    if (!error) {
      rows = ((data as unknown as InspectorLite[]) ?? []).map((i) => ({ ...i, day_off: i.day_off ?? null }))
      break
    }
  }
  const pay = await payP
  return rows.map((i) => ({ ...i, trainee: pay.get(i.id)?.trainee ?? false }))
}

interface PayFact {
  trainee: boolean
  rate: number
}

/**
 * Latest payroll setting per person (trainee flag, commission rate). Payroll
 * is CEO-only under RLS (031), so the dispatch read uses the service client.
 */
async function readPayFacts(): Promise<Map<string, PayFact>> {
  const out = new Map<string, PayFact>()
  if (IS_DEMO) {
    const { payrollDemoState } = await import('./payroll-demo')
    for (const s of [...payrollDemoState().settings].sort((a, b) => a.effective_from.localeCompare(b.effective_from))) {
      out.set(s.inspector_id, { trainee: s.pay_role === 'trainee', rate: Number(s.commission_rate_aed) })
    }
    return out
  }
  if (!isServiceConfigured()) return out
  const today = dubaiToday()
  const { data, error } = await createServiceClient()
    .from('payroll_settings')
    .select('inspector_id, effective_from, commission_rate_aed, pay_role')
    .lte('effective_from', today)
    .order('effective_from', { ascending: true })
  if (error) return out
  for (const s of (data as { inspector_id: string; commission_rate_aed: number; pay_role: string }[]) ?? []) {
    out.set(s.inspector_id, { trainee: s.pay_role === 'trainee', rate: Number(s.commission_rate_aed) })
  }
  return out
}

/** The dispatch team: inspectors (and anyone holding work in the window). */
export function dispatchTeam(inspectors: InspectorLite[], bookings: Booking[]): InspectorLite[] {
  return inspectors.filter((i) => i.role === 'inspector' || bookings.some((b) => b.assigned_inspector === i.id))
}

export function crewOf(i: InspectorLite, rates?: Map<string, number>): Crew {
  return {
    id: i.id,
    name: i.full_name.split(' ')[0] || i.full_name,
    dayOff: i.day_off,
    home: { label: i.home_label ?? '', lat: i.home_lat ?? null, lng: i.home_lng ?? null },
    trainee: Boolean(i.trainee),
    // v456: B2B jobs (Alpha, Cash & Cars) go to Khalid — the manager.
    alpha: Boolean(i.is_manager),
    // The CEO only shows on the timeline when they hold work — never auto-picked.
    inspects: i.role === 'inspector',
    commissionRate: rates?.get(i.id),
  }
}

// ── Schedule items ──────────────────────────────────────────────────────────

/** A booking as the engine sees it, or null when it takes no place on the schedule. */
export function itemOf(b: Booking, now = Date.now()): SchedItem | null {
  let kind: SchedItem['kind'] | null = null
  let inspectorId: string | null = null
  if (ACTIVE_STATUSES.includes(b.booking_status)) {
    if (b.assigned_inspector) {
      kind = 'job'
      inspectorId = b.assigned_inspector
    } else {
      kind = 'paid_waiting'
      inspectorId = b.hold_inspector ?? null
    }
  } else if (isPendingPayment(b, now)) {
    // v591: unpaid reserves nothing — drawn on its tentative inspector, never blocking.
    kind = 'pending'
    inspectorId = b.hold_inspector ?? null
  }
  if (!kind) return null
  const job = jobTypeOf(b)
  return {
    id: b.id,
    date: b.inspection_date,
    startMin: hmToMinutes(b.slot_time),
    durationMin: JOB_MINUTES[job],
    place: { label: `${b.address}, ${b.emirate}`, lat: b.location_lat, lng: b.location_lng },
    area: areaOf(b),
    kind,
    inspectorId,
    customer: b.customer_name,
    alpha: isB2B(job),
    onSite: Boolean(b.walk_in),
    since: b.created_at,
  }
}

/** Bookings that can take a place on the schedule, dated within [from, to]. */
export async function readScheduleBookings(from: string, to: string, db?: Db): Promise<BookingWithInspector[]> {
  if (IS_DEMO) {
    const { demoBookingsState, withInspector } = await import('./bookings-demo')
    return demoBookingsState()
      .bookings.filter((b) => b.inspection_date >= from && b.inspection_date <= to && (ACTIVE_STATUSES.includes(b.booking_status) || b.booking_status === 'pending_payment'))
      .map(withInspector)
  }
  const supabase = db ?? (await createClient())
  // PostgREST caps a response at 1000 rows (Supabase max_rows) whatever .limit()
  // asks for, and a dispatch window (a week back + 45 days ahead) can pass that.
  // A silently truncated read would make busy inspectors look free, so page
  // through it in a stable order.
  const PAGE = 1000
  const out: BookingWithInspector[] = []
  for (let page = 0; page < 10; page++) {
    const { data, error } = await supabase
      .from('bookings')
      .select(WITH_INSPECTOR)
      .gte('inspection_date', from)
      .lte('inspection_date', to)
      .in('booking_status', [...ACTIVE_STATUSES, 'pending_payment'])
      .order('inspection_date', { ascending: true })
      .order('id', { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1)
    if (error) {
      console.error('[schedule] bookings read failed', { from, to, error: error.message })
      break
    }
    const rows = (data as BookingWithInspector[]) ?? []
    out.push(...rows)
    if (rows.length < PAGE) break
  }
  return out
}

export interface ScheduleWorld {
  ctx: EngineCtx
  team: InspectorLite[]
  bookings: BookingWithInspector[]
}

/**
 * Everything the engine needs around [from, to]: the team, and every booking
 * from a week before (fairness looks back 7 days) to `to`.
 */
export async function loadWorld(from: string, to: string, db?: Db): Promise<ScheduleWorld> {
  const [inspectors, bookings, pay, training] = await Promise.all([
    getInspectorsLite(db),
    readScheduleBookings(addDays(from, -7), to, db),
    readPayFacts(),
    getTrainingBusy(addDays(from, -7), to).catch(() => []),
  ])
  const team = dispatchTeam(inspectors, bookings)
  const rates = new Map([...pay].map(([id, f]) => [id, f.rate]))
  const now = Date.now()
  const items = bookings.map((b) => itemOf(b, now)).filter((x): x is SchedItem => Boolean(x))
  // A trainee shadowing a training session (037) is busy for that job — and
  // travels to it — so dispatch never books them over it.
  for (const t of training) {
    const main = items.find((i) => i.id === t.bookingId)
    if (!main) continue
    items.push({ ...main, id: `${t.bookingId}#training`, kind: 'job', inspectorId: t.traineeId, customer: `Training · ${main.customer}`, durationMin: t.minutes })
  }
  return {
    ctx: { team: team.map((i) => crewOf(i, rates)), items, today: dubaiToday(), nowMin: dubaiNowMinutes() },
    team,
    bookings,
  }
}

// ── Automatic dispatch ──────────────────────────────────────────────────────

export interface DispatchRun {
  assigned: { id: string; inspector: string }[]
  review: { id: string; reason: string }[]
}

/**
 * v456 automatic dispatch: every paid / confirmed job without an inspector is
 * placed by the engine — the protected (provisional) inspector while they're
 * still feasible, else the best feasible one — through the atomic
 * commit_booking_assignment RPC (never a double booking). Jobs nobody can take
 * go to Dispatch review with the reason. Runs when the Bookings page, Home or
 * My Jobs load, after a payment / bank transfer / cash or invoice booking, and
 * from /api/dispatch (the website's payment webhook).
 *
 * It must see the WHOLE team's day, so it runs as the service role when that's
 * configured (an inspector's own client only sees their jobs); otherwise as the
 * signed-in admin.
 */
export async function runAutoDispatch(): Promise<DispatchRun> {
  const today = dubaiToday()
  const run: DispatchRun = { assigned: [], review: [] }
  const db: Db | null = IS_DEMO ? null : isServiceConfigured() ? createServiceClient() : await createClient()
  // Home and My Jobs call this on every load: a one-row check first, so the whole
  // 45-day world is only loaded when a paid job is actually waiting for someone.
  if (db) {
    const waitingNow = await db
      .from('bookings')
      .select('id')
      .is('assigned_inspector', null)
      .in('booking_status', ACTIVE_STATUSES.filter((s) => s !== 'report_sent'))
      .gte('inspection_date', today)
      .limit(1)
    if (!waitingNow.error && !waitingNow.data?.length) return run
  }
  const world = await loadWorld(today, addDays(today, 45), db ?? undefined)
  const waiting = world.bookings
    .filter((b) => ACTIVE_STATUSES.includes(b.booking_status) && !b.assigned_inspector && b.inspection_date >= today && b.booking_status !== 'report_sent')
    .sort((a, b) => (a.paid_at ?? a.created_at).localeCompare(b.paid_at ?? b.created_at))
  if (!waiting.length) return run

  for (const b of waiting) {
    const item = itemOf(b)
    if (!item) continue
    const { pick, reason } = dispatchChoice(world.ctx, item)
    if (pick) {
      const res = await commitAssignment(db, b.id, pick.crew.id)
      // Another dispatch run (a second page load, the payment webhook) or an
      // admin placed it meanwhile — theirs stands; don't reassign or flag it.
      if (res === 'skip') continue
      if (res === 'ok') {
        run.assigned.push({ id: b.id, inspector: pick.crew.id })
        await logDispatchEvent(db, { bookingId: b.id, kind: 'auto_assigned', message: `${firstOf(b.customer_name)} · ${b.slot_time} → assigned to ${pick.crew.name} automatically` })
        // The engine's view of the world changes: this job now occupies them.
        const idx = world.ctx.items.findIndex((i) => i.id === b.id)
        const placed: SchedItem = { ...item, kind: 'job', inspectorId: pick.crew.id }
        if (idx >= 0) world.ctx.items[idx] = placed
        else world.ctx.items.push(placed)
        continue
      }
    }
    const why = reason ?? 'The recommended inspector was taken a moment ago — check again.'
    if (b.dispatch_review_reason !== why) {
      await flagReview(db, b.id, why)
      await logDispatchEvent(db, { bookingId: b.id, kind: 'review', message: `${firstOf(b.customer_name)} · ${b.slot_time} → Dispatch review: ${why}` })
    }
    run.review.push({ id: b.id, reason: why })
  }
  return run
}

const firstOf = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] || 'A customer'

async function commitAssignment(db: Db | null, id: string, inspectorId: string): Promise<'ok' | 'skip' | 'fail'> {
  if (!db) {
    const { demoUpdateBooking } = await import('./bookings-demo')
    return demoUpdateBooking(id, { assigned_inspector: inspectorId, hold_inspector: inspectorId, assigned_at: new Date().toISOString(), assigned_by: null, dispatch_review_reason: null, booking_status: 'time_confirmed' })
      ? 'ok'
      : 'fail'
  }
  // Dispatch runs on every Bookings / Home / My Jobs load and on the payment
  // webhook, so two runs can race on the same job. commit_booking_assignment
  // reassigns whatever it's given, so re-read right before committing and leave
  // a job someone already placed (or cancelled) alone.
  const { data: cur } = await db.from('bookings').select('assigned_inspector, booking_status').eq('id', id).maybeSingle()
  const row = cur as { assigned_inspector: string | null; booking_status: BookingStatus } | null
  if (!row || row.assigned_inspector || !ACTIVE_STATUSES.includes(row.booking_status) || row.booking_status === 'report_sent') return 'skip'
  const { error } = await db.rpc('commit_booking_assignment', { p_id: id, p_inspector: inspectorId })
  if (!error) return 'ok'
  // Before 032: fall back to a plain admin update (no capacity check in SQL).
  if (/commit_booking_assignment|schema cache/i.test(error.message)) {
    const { data, error: e2 } = await db.from('bookings').update({ assigned_inspector: inspectorId }).eq('id', id).is('assigned_inspector', null).select('id')
    return e2 ? 'fail' : data?.length ? 'ok' : 'skip'
  }
  if (!error.message.includes('CAPACITY_TAKEN')) console.error('[dispatch] commit failed', { id, error: error.message })
  return 'fail'
}

async function flagReview(db: Db | null, id: string, reason: string) {
  if (!db) {
    const { demoUpdateBooking } = await import('./bookings-demo')
    demoUpdateBooking(id, { dispatch_review_reason: reason })
    return
  }
  await db.from('bookings').update({ dispatch_review_reason: reason }).eq('id', id).is('assigned_inspector', null)
}
