import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { addDaysISO, dubaiNowMinutes, dubaiToday, getDayPlanFor } from '@/lib/bookings-data'
import {
  JOB_MINUTES,
  balanceDue,
  formatMinutes,
  googleMapsUrl,
  hmToMinutes,
  isCashDue,
  isPendingPayment,
  jobTypeOf,
  paymentLink,
  timeLabel,
  type Booking,
  type BookingStatus,
  type SlotTime,
} from '@/lib/booking-types'
import { loadWorld, runAutoDispatch } from '@/lib/schedule-data'
import { pendingStatuses } from '@/lib/scheduling'
import { getTraineeSessions, resolveViewer, sessionCardsFor, type TraineeSessionJob } from '@/lib/training'
import type { DayBlock } from '@/lib/scheduling'
import { groupSameCar } from '@/lib/same-car'
import { getCashData, sumAmount } from '@/lib/cash'
import { getSessionUser } from '@/lib/auth'
import { getMySalary } from '@/lib/payroll'
import { normalizePhoneForWa } from '@/lib/utils'
import type { ReportStatus } from '@/lib/report-types'
import { B2B_ACCOUNTS, isB2B } from '@/lib/b2b-accounts'

/**
 * The inspector's side of the app: their jobs (Today on Home, My Jobs), the
 * drafts they still owe, and this month's numbers. Everything is scoped to one
 * person — the signed-in inspector, or a demo inspector in preview.
 */

export interface MyJob {
  id: string
  date: string
  slot: SlotTime
  /** '9:30 AM' */
  time: string
  customer: string
  /** wa.me-ready digits; null when the number can't be used. */
  phone: string | null
  /** The buyer's number as given, for showing ("Not provided" when null). */
  phoneLabel: string | null
  car: string
  packageName: string
  area: string
  address: string
  mapsUrl: string
  notes: string | null
  status: BookingStatus
  reportId: string | null
  reportStatus: ReportStatus | null
  /** AED to collect on site (cash jobs not yet collected); null otherwise. */
  cashDue: number | null
  /** Cash job whose money is already in hand. */
  cashCollected: boolean
  /** A B2B job (Alpha, Cash & Cars); `b2bName` says whose. */
  alpha: boolean
  b2bName: string | null
  /** Seller / showroom number (wa.me-ready), given by the customer after paying (v306). */
  sellerPhone: string | null
  /** The seller's number as given, for showing. */
  sellerPhoneLabel: string | null
  /** Deposit job: the balance still to collect after the inspection (AED). */
  balanceDue: number | null
  /** Deposit job once the deposit is paid (v449): what was paid, and whether the balance is in too. */
  deposit: { paid: number; inFull: boolean } | null
  /** The booking link — doubles as the balance payment page for deposits. */
  payLink: string
  /** How to get there, from the day plan ("Leave Ajman at 9:05 · 53 min"). */
  getThere: string | null
  /** The day plan's leg into this job: when to set off (minute of the day, Dubai) and the planned drive (min). Null without a plan. */
  leg: { leaveMin: number; driveMin: number } | null
}

/** One confirmed job on a day's route, in route order (holds and the drive home aren't stops). */
export interface RouteStop {
  id: string
  area: string
  /** Minute of the day (Dubai) the job is planned to end. */
  endMin: number
  /** Google Maps place: "lat,lng" when the booking has a pin, else "address, emirate". */
  place: string
  /** The job's report is completed. */
  done: boolean
}

/**
 * A possible job (v591): a pending payment drawn on my time. Not confirmed —
 * it reserves nothing and I never travel for it; I confirm with the manager.
 */
export interface MyPossibleJob {
  id: string
  date: string
  slot: string
  /** '2:00 PM' */
  time: string
  /** '3:30 PM' — when the job would end. */
  endTime: string
  car: string
  customer: string
  /** The customer's number as given, for showing. */
  phoneLabel: string | null
  /** tel / wa.me-ready digits; null when there's no usable number. */
  phone: string | null
  packageName: string
  /** AED the customer would pay. */
  price: number
  area: string
  address: string
  /** 'pending' = Pending payment · 'fpw' = First Paid Wins (another customer is waiting to pay for the same time). */
  state: 'pending' | 'fpw'
  /**
   * v413: the manager follows up with the customer himself; everyone else
   * confirms with the manager (the customer shown only as context).
   */
  followUp: 'customer' | 'manager'
}

/** One day's travel and break instructions (the same plan the admin timeline shows). */
export interface MyRoute {
  date: string
  steps: { at: string; text: string; detail?: string; warn?: boolean; kind: DayBlock['kind'] }[]
  km: number | null
  warnings: string[]
  /** The day's confirmed jobs in route order — for the whole-day Google Maps link. */
  stops: RouteStop[]
}

export interface MyDraft {
  id: string
  reference: string
  car: string
  updatedAt: string
  /** Hours since it was last touched. */
  ageHours: number
}

export interface MyMonth {
  /** 'October' */
  label: string
  cars: number
  /** null when no pay settings exist for this month. */
  commission: number | null
  rate: number | null
  cashHeld: number
  cashHeldJobs: number
  /**
   * A trainee's month (their Today shows training, not commission): paired
   * inspections dated this month up to today, the average agreement on the
   * feedback released so far (0-1; null before any), and released feedback
   * not yet read. Null for everyone else.
   */
  training: { paired: number; agreement: number | null; feedbackWaiting: number } | null
}

/** One chosen day on My Jobs (?date=): its confirmed jobs and its route. */
export interface MyDayView {
  date: string
  /** That day's confirmed jobs (not cancelled, not payment holds), by start time. */
  jobs: MyJob[]
  route: MyRoute | null
}

export interface MyDay {
  today: string
  tomorrow: string
  /** Minutes since midnight, Dubai. */
  nowMinutes: number
  /** Upcoming and today's jobs (not cancelled), soonest first. */
  upcoming: MyJob[]
  /** The last 14 days, most recent first. */
  recent: MyJob[]
  drafts: MyDraft[]
  month: MyMonth
  /** Possible jobs (pending payments drawn on me), every date from today, soonest first. */
  possible: MyPossibleJob[]
  /** Today's and tomorrow's route plans. */
  routes: MyRoute[]
  /** Training inspections I'm shadowing (trainees; v338 — read from sessions, no shadow bookings). */
  training: TraineeSessionJob[]
  /** The person is a trainee (payroll pay role today): their Today has no New report and shows training. */
  trainee: boolean
  /**
   * The cash gate's handover line (v456): "You hand cash to Khalid every Monday
   * night; Khalid hands it to Ronit on the last day of the month."
   */
  handoverLine: string
  /**
   * Set when a day was picked (My Jobs ?date=): that day's jobs and route. Then
   * `upcoming` / `recent` are empty, `training` / `routes` cover that day only
   * (possible jobs still cover every date), and the month figures and drafts
   * aren't read.
   */
  day: MyDayView | null
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const JOB_COLUMNS =
  'id, inspection_date, slot_time, customer_name, customer_phone, car_make, car_model, car_year, package_id, package_name, emirate, address, location_lat, location_lng, additional_notes, booking_status, report_id, payment_method, cash_collected_at, customer_source, total_price'
// Columns from 032 / 033 — read separately so a database without them still works.
const JOB_COLUMNS_V456 = `${JOB_COLUMNS}, deposit_aed, paid_at, balance_paid_at, seller_phone, location_url, hold_inspector, hold_expires_at, created_at`

type JobRow = Pick<
  Booking,
  | 'id'
  | 'inspection_date'
  | 'slot_time'
  | 'customer_name'
  | 'customer_phone'
  | 'car_make'
  | 'car_model'
  | 'car_year'
  | 'package_id'
  | 'package_name'
  | 'emirate'
  | 'address'
  | 'location_lat'
  | 'location_lng'
  | 'additional_notes'
  | 'booking_status'
  | 'report_id'
  | 'payment_method'
  | 'cash_collected_at'
  | 'customer_source'
  | 'total_price'
> &
  Partial<Pick<Booking, 'deposit_aed' | 'paid_at' | 'balance_paid_at' | 'seller_phone' | 'location_url' | 'hold_inspector' | 'hold_expires_at' | 'created_at'>>

/** "Al Barsha 1, Dubai" → "Al Barsha 1" (the emirate shows separately). */
function areaOf(b: Pick<Booking, 'address' | 'emirate'>): string {
  const first = (b.address || '').split(',')[0].trim()
  return first || b.emirate
}

/** A number as the customer gave it, for showing (null when blank). */
const shownPhone = (v: string | null | undefined) => v?.trim().replace(/\s+/g, ' ') || null
/** tel / wa.me digits (null when the number can't be used). */
const dialPhone = (v: string | null | undefined) => (v ? normalizePhoneForWa(v) : '') || null
// Website addresses often already end in the emirate.
const fullAddress = (b: Pick<Booking, 'address' | 'emirate'>) =>
  !b.emirate || (b.address ?? '').toLowerCase().includes(b.emirate.toLowerCase()) ? b.address || b.emirate : `${b.address}, ${b.emirate}`

/** A Google Maps place for the job: the exact pin when there is one, else the written address. */
const mapsPlace = (b: Pick<Booking, 'location_lat' | 'location_lng' | 'address' | 'emirate'>) =>
  b.location_lat != null && b.location_lng != null ? `${b.location_lat},${b.location_lng}` : fullAddress(b)

/** The planned drive of a leave / drive block: its "N min" when it says one, else the block's length. */
function plannedDrive(b: DayBlock): number {
  const m = /(\d+) min/.exec(`${b.label} ${b.detail ?? ''}`)
  return m ? Number(m[1]) : Math.max(0, b.endMin - b.startMin)
}

// A linked report decides (a reopened report is back to work even if the booking says Completed) — as components/today isDone.
const jobDone = (j: MyJob) => (j.reportId ? j.reportStatus === 'completed' : j.status === 'report_sent')

function toJob(b: JobRow, reportStatus: Map<string, ReportStatus>, getThere: Map<string, string>, legs: Map<string, MyJob['leg']>): MyJob {
  const due = isCashDue(b)
  const money = { payment_method: b.payment_method, deposit_aed: b.deposit_aed ?? null, total_price: b.total_price, paid_at: b.paid_at ?? null, balance_paid_at: b.balance_paid_at ?? null }
  const balance = balanceDue(money)
  // v449: "Deposit paid · AED X" while the balance is due; "Deposit · paid in full" once it's in.
  const deposit = b.payment_method === 'deposit' && b.paid_at ? { paid: Number(b.deposit_aed ?? 0), inFull: Boolean(b.balance_paid_at) } : null
  return {
    id: b.id,
    date: b.inspection_date,
    slot: b.slot_time,
    time: timeLabel(b.slot_time),
    customer: b.customer_name || 'Customer',
    phone: dialPhone(b.customer_phone),
    phoneLabel: shownPhone(b.customer_phone),
    car: [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' ') || 'Vehicle to confirm',
    packageName: b.package_name,
    area: areaOf(b),
    address: fullAddress(b),
    mapsUrl: b.location_url || googleMapsUrl(b),
    notes: b.additional_notes,
    status: b.booking_status,
    reportId: b.report_id,
    reportStatus: b.report_id ? (reportStatus.get(b.report_id) ?? null) : null,
    cashDue: due ? Number(b.total_price ?? 0) : null,
    cashCollected: b.payment_method === 'cash' && Boolean(b.cash_collected_at),
    alpha: isB2B(b.customer_source),
    b2bName: isB2B(b.customer_source) ? B2B_ACCOUNTS[b.customer_source].name : null,
    sellerPhone: dialPhone(b.seller_phone),
    sellerPhoneLabel: shownPhone(b.seller_phone),
    balanceDue: balance > 0 ? balance : null,
    deposit,
    payLink: paymentLink(b.id),
    getThere: getThere.get(b.id) ?? null,
    leg: legs.get(b.id) ?? null,
  }
}

const bySlot = (a: MyJob, b: MyJob) => a.date.localeCompare(b.date) || hmToMinutes(a.slot) - hmToMinutes(b.slot)

async function readJobs(personId: string, from: string, to: string): Promise<{ rows: JobRow[]; reportStatus: Map<string, ReportStatus> }> {
  if (IS_DEMO) {
    const [{ demoBookingsState }, { demoGetReport }] = await Promise.all([import('./bookings-demo'), import('./demo')])
    const rows = demoBookingsState().bookings.filter((b) => b.inspection_date >= from && b.inspection_date <= to && b.assigned_inspector === personId)
    const reportStatus = new Map<string, ReportStatus>()
    for (const b of rows) {
      const r = b.report_id ? demoGetReport(b.report_id) : null
      if (r) reportStatus.set(r.id, r.status)
    }
    return { rows, reportStatus }
  }
  const supabase = await createClient()
  const read = (cols: string) =>
    supabase.from('bookings').select(cols).eq('assigned_inspector', personId).gte('inspection_date', from).lte('inspection_date', to).order('inspection_date').limit(300)
  const first = await read(JOB_COLUMNS_V456)
  const res = first.error ? await read(JOB_COLUMNS) : first
  const rows = (res.data as unknown as JobRow[]) ?? []
  const ids = rows.map((r) => r.report_id).filter((x): x is string => Boolean(x))
  const reportStatus = new Map<string, ReportStatus>()
  if (ids.length) {
    const { data: reps } = await supabase.from('inspection_reports').select('id, status').in('id', ids)
    for (const r of (reps as { id: string; status: ReportStatus }[]) ?? []) reportStatus.set(r.id, r.status)
  }
  return { rows, reportStatus }
}

/**
 * My possible jobs (v591): unpaid requests the engine draws on me now, every
 * date from today — the same picture as the manager calendar (a request moved
 * to a colleague, or whose time went to someone who paid first, isn't mine).
 * `fpw`: another customer is waiting to pay for the same capacity.
 */
async function readPossible(personId: string, today: string): Promise<{ row: JobRow; fpw: boolean }[]> {
  const to = addDaysISO(today, 60)
  let rows: JobRow[] = []
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    rows = demoBookingsState().bookings.filter((b) => b.inspection_date >= today && b.inspection_date <= to && b.booking_status === 'pending_payment')
  } else {
    // 032 lets an inspector read the unpaid requests drawn on their own time.
    const supabase = await createClient()
    const { data, error } = await supabase.from('bookings').select(JOB_COLUMNS_V456).eq('booking_status', 'pending_payment').gte('inspection_date', today).lte('inspection_date', to).limit(100)
    rows = error ? [] : ((data as unknown as JobRow[]) ?? [])
  }
  const now = Date.now()
  rows = rows.filter((b) => isPendingPayment({ booking_status: b.booking_status, paid_at: b.paid_at ?? null, inspection_date: b.inspection_date, slot_time: b.slot_time }, now))
  if (!rows.some((b) => b.hold_inspector === personId)) return []
  // Where each one sits now (re-delegated / First Paid Wins / taken), from the scheduling engine.
  const last = rows.reduce((m, b) => (b.inspection_date > m ? b.inspection_date : m), today)
  const world = await loadWorld(today, last).catch(() => null)
  const statuses = world ? pendingStatuses(world.ctx) : null
  return rows
    .map((row) => {
      const st = statuses?.get(row.id)
      if (st) return st.state !== 'taken' && st.inspector?.id === personId ? { row, fpw: st.state === 'fpw' } : null
      // The engine couldn't read the team (a narrow read): fall back to the stored tentative inspector.
      return row.hold_inspector === personId && world == null ? { row, fpw: false } : null
    })
    .filter((x): x is { row: JobRow; fpw: boolean } => Boolean(x))
}

type ReportLite = {
  id: string
  status: ReportStatus
  report_reference: string
  vehicle_make: string
  vehicle_model: string
  vehicle_year: string | null
  vin: string | null
  plate_number: string | null
  inspection_date: string | null
  updated_at: string
}

async function readMyReports(personId: string, monthStart: string): Promise<{ drafts: ReportLite[]; completed: ReportLite[] }> {
  if (IS_DEMO) {
    const { demoListReports } = await import('./demo')
    // Only this person's reports (the live query filters on inspector_id too).
    const all = (demoListReports() as unknown as (ReportLite & { inspector_id?: string | null })[]).filter((r) => r.inspector_id === personId)
    return {
      drafts: all.filter((r) => r.status === 'draft'),
      completed: all.filter((r) => r.status === 'completed' && (r.inspection_date ?? '') >= monthStart),
    }
  }
  const supabase = await createClient()
  const cols = 'id, status, report_reference, vehicle_make, vehicle_model, vehicle_year, vin, plate_number, inspection_date, updated_at'
  const [drafts, completed] = await Promise.all([
    supabase.from('inspection_reports').select(cols).eq('inspector_id', personId).eq('status', 'draft').order('updated_at').limit(30),
    supabase.from('inspection_reports').select(cols).eq('inspector_id', personId).eq('status', 'completed').gte('inspection_date', monthStart).limit(1000),
  ])
  return { drafts: (drafts.data as ReportLite[]) ?? [], completed: (completed.data as ReportLite[]) ?? [] }
}

/** "9:05 AM" style label for a minute of the day. */
const at = (min: number) => timeLabel(`${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.round(min % 60)).padStart(2, '0')}`)

/** A real YYYY-MM-DD (My Jobs ?date=), else null. */
export function parseDay(v: string | null | undefined): string | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  const d = new Date(`${v}T12:00:00Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v
}

/** Is this person a trainee today (payroll pay role)? Uses the signed-in session when it's them. */
async function isTrainee(personId: string): Promise<boolean> {
  const session = await getSessionUser()
  const who = session && session.id === personId ? session : { id: personId, profile: { role: 'inspector', full_name: '' } }
  return Boolean((await resolveViewer(who)).trainee)
}

/** A trainee's month on Today: paired inspections, agreement on released feedback, feedback waiting. */
async function trainingMonth(personId: string, monthStart: string, today: string): Promise<MyMonth['training']> {
  const jobs = (await getTraineeSessions(personId, monthStart, today).catch(() => [] as TraineeSessionJob[])).filter((j) => j.date <= today)
  // The trainee's own view of each session: numbers only once feedback is released.
  const cards = jobs.length ? await sessionCardsFor({ id: personId, admin: false, trainee: true }, jobs.map((j) => j.sessionId)).catch(() => null) : null
  const released = [...(cards?.values() ?? [])].filter((c) => c.release)
  const scored = released.map((c) => c.similarity).filter((x): x is number => x != null)
  return {
    paired: jobs.length,
    agreement: scored.length ? scored.reduce((a, x) => a + x, 0) / scored.length : null,
    feedbackWaiting: released.filter((c) => c.feedback === 'new' || c.feedback === 'reading').length,
  }
}

/** v591: everyone (the admin included) hands cash straight to the CEO — no weekly chain. */
function handoverText(cash: Awaited<ReturnType<typeof getCashData>> | null, _isManager: boolean): string {
  return `Hand the cash you collect to ${cash?.ceo?.name ?? 'the CEO'}.`
}

export async function getMyDay(personId: string, opts: { isManager?: boolean; date?: string | null } = {}): Promise<MyDay> {
  const today = dubaiToday()
  const tomorrow = addDaysISO(today, 1)
  const month = today.slice(0, 7)
  const monthStart = `${month}-01`
  // A picked day (My Jobs ?date=) reads just that day; otherwise the last 14 days and the next 60.
  const picked = parseDay(opts.date)
  const from = picked ?? addDaysISO(today, -14)
  const to = picked ?? addDaysISO(today, 60)

  // Paid jobs waiting for an inspector are placed first, so a job just paid shows up here.
  await runAutoDispatch().catch(() => null)

  const [jobs, possibleRows, reports, cash, salary, planA, planB, training, trainee] = await Promise.all([
    readJobs(personId, from, to),
    readPossible(personId, today).catch(() => []),
    picked ? Promise.resolve({ drafts: [] as ReportLite[], completed: [] as ReportLite[] }) : readMyReports(personId, monthStart),
    getCashData({ inspectorId: personId }).catch(() => null),
    picked ? Promise.resolve(null) : getMySalary(personId, month).catch(() => null),
    getDayPlanFor(personId, picked ?? today).catch(() => null),
    picked ? Promise.resolve(null) : getDayPlanFor(personId, tomorrow).catch(() => null),
    getTraineeSessions(personId, from, to).catch(() => []),
    isTrainee(personId).catch(() => false),
  ])
  const traineeMonth = trainee && !picked ? await trainingMonth(personId, monthStart, today) : null

  // How to reach each job, and the day's instructions (the engine's day plan).
  const getThere = new Map<string, string>()
  const legs = new Map<string, MyJob['leg']>()
  const routes: MyRoute[] = []
  // Each day's confirmed jobs in route order; turned into stops once the jobs are read below.
  const routeJobs = new Map<string, { id: string; endMin: number }[]>()
  for (const plan of [planA, planB]) {
    if (!plan || !plan.jobs) continue
    const steps: MyRoute['steps'] = []
    routeJobs.set(
      plan.date,
      plan.blocks.flatMap((b) => (b.kind === 'job' && b.item ? [{ id: b.item.id, endMin: b.endMin }] : [])),
    )
    plan.blocks.forEach((b, i) => {
      const next = plan.blocks.slice(i + 1).find((x) => x.kind === 'job')
      // The last leave / drive before a job is the leg into it (after a home break: the drive out from home).
      if ((b.kind === 'leave' || b.kind === 'drive') && next?.item) legs.set(next.item.id, { leaveMin: b.startMin, driveMin: plannedDrive(b) })
      if (b.kind === 'leave') {
        steps.push({ at: at(b.startMin), text: b.label, detail: b.detail, warn: b.warn, kind: b.kind })
        if (next?.item) getThere.set(next.item.id, `${b.label} · ${b.detail ?? ''}`.replace(/ · $/, ''))
      } else if (b.kind === 'drive' || b.kind === 'wait' || b.kind === 'home' || b.kind === 'drive_home') {
        // A drive followed by a wait: the wait is its own step below, so the drive just says how long it is.
        const waitNext = b.kind === 'drive' && plan.blocks[i + 1]?.kind === 'wait'
        steps.push(
          waitNext
            ? { at: at(b.startMin), text: b.label.replace(/, then wait nearby$/, ''), detail: `${b.endMin - b.startMin} min drive`, warn: b.warn, kind: b.kind }
            : { at: at(b.startMin), text: b.label, detail: b.detail, warn: b.warn, kind: b.kind },
        )
        if (b.kind === 'drive' && next?.item && !getThere.has(next.item.id)) getThere.set(next.item.id, `${b.label}${b.detail ? ` · ${b.detail}` : ''}`)
        if (b.kind === 'home' && next?.item) getThere.set(next.item.id, `${b.label} · ${b.detail ?? ''}`.replace(/ · $/, ''))
      } else if (b.kind === 'job' && b.item) {
        steps.push({ at: at(b.startMin), text: `${b.item.customer} · ${b.item.area}`, kind: b.kind })
      }
    })
    routes.push({ date: plan.date, steps, km: plan.km, warnings: plan.warnings, stops: [] })
  }

  const confirmed = jobs.rows.filter((b) => b.booking_status !== 'cancelled' && b.booking_status !== 'pending_payment')
  const all = confirmed.map((b) => toJob(b, jobs.reportStatus, getThere, legs))
  // Route stops: only my confirmed jobs (a plan item without a confirmed booking here isn't a stop).
  const rowById = new Map(confirmed.map((b) => [b.id, b]))
  const jobById = new Map(all.map((j) => [j.id, j]))
  for (const r of routes) {
    r.stops = (routeJobs.get(r.date) ?? []).flatMap((s) => {
      const row = rowById.get(s.id)
      const job = jobById.get(s.id)
      return row && job ? [{ id: s.id, area: job.area, endMin: s.endMin, place: mapsPlace(row), done: jobDone(job) }] : []
    })
  }
  const now = Date.now()
  const possible: MyPossibleJob[] = possibleRows
    .map(({ row: b, fpw }) => ({
      id: b.id,
      date: b.inspection_date,
      slot: b.slot_time,
      time: timeLabel(b.slot_time),
      endTime: formatMinutes(hmToMinutes(b.slot_time) + JOB_MINUTES[jobTypeOf({ package_id: b.package_id ?? 'standard', customer_source: b.customer_source ?? null })]),
      car: [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' ') || 'Vehicle to confirm',
      customer: b.customer_name || 'Customer',
      phoneLabel: shownPhone(b.customer_phone),
      phone: dialPhone(b.customer_phone),
      packageName: b.package_name,
      price: Number(b.total_price ?? 0),
      area: areaOf(b),
      address: fullAddress(b),
      state: fpw ? ('fpw' as const) : ('pending' as const),
      followUp: opts.isManager ? ('customer' as const) : ('manager' as const),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot))
  const upcoming = picked ? [] : all.filter((j) => j.date >= today).sort(bySlot)
  const recent = picked
    ? []
    : all
        .filter((j) => j.date < today)
        .sort(bySlot)
        .reverse()

  const drafts = reports.drafts.map((r) => ({
    id: r.id,
    reference: r.report_reference,
    car: [r.vehicle_year, r.vehicle_make, r.vehicle_model].filter(Boolean).join(' ') || 'Untitled vehicle',
    updatedAt: r.updated_at,
    ageHours: Math.max(0, Math.floor((now - Date.parse(r.updated_at)) / 3_600_000)),
  }))

  // One car is one inspection, however many reports describe it (lib/same-car.ts).
  const cars = groupSameCar(reports.completed, (r) => ({ vin: r.vin, plate: r.plate_number, date: r.inspection_date ?? r.updated_at.slice(0, 10) })).length
  const line = salary?.slip?.line ?? null

  return {
    today,
    tomorrow,
    nowMinutes: dubaiNowMinutes(),
    upcoming,
    recent,
    drafts,
    month: {
      label: MONTHS[Number(month.slice(5, 7)) - 1],
      cars,
      commission: line?.configured ? line.commission : null,
      rate: line?.configured ? line.rate : null,
      cashHeld: cash ? sumAmount(cash.held) : 0,
      cashHeldJobs: cash?.held.length ?? 0,
      training: traineeMonth,
    },
    possible,
    routes,

    training: [...training].sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot)),
    trainee,
    handoverLine: handoverText(cash, Boolean(opts.isManager)),
    day: picked ? { date: picked, jobs: all.filter((j) => j.date === picked).sort(bySlot), route: routes.find((r) => r.date === picked) ?? null } : null,
  }
}
