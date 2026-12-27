import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { addDaysISO, dubaiToday, getDayPlanFor } from '@/lib/bookings-data'
import { JOB_MINUTES, balanceDue, hmToMinutes, isCashDue, isPendingPayment, jobTypeOf, paymentLink, timeLabel, wazeUrl, type Booking, type BookingStatus } from '@/lib/booking-types'
import { loadWorld, runAutoDispatch } from '@/lib/schedule-data'
import { pendingStatuses } from '@/lib/scheduling'
import { getTraineeSessions } from '@/lib/training'
import { formatPhone } from './marketing-types'
import { normalizePhoneForWa } from '@/lib/utils'
import type { ReportStatus } from '@/lib/report-types'
import type { UnpaidJob } from '@/lib/journey-types'
import { B2B_ACCOUNTS, isB2B } from '@/lib/b2b-accounts'

/**
 * My Jobs (client design, Dec 2026): one person's day — their confirmed jobs,
 * the training inspections they shadow and the unpaid bookings drawn on their
 * time. Always the signed-in person, or a demo inspector in preview.
 */

export interface Contact {
  /** As given, for showing; null when it wasn't. */
  shown: string | null
  /** tel / wa.me digits; null when the number can't be used. */
  dial: string | null
}

interface OnMyDay {
  id: string
  date: string
  /** 'HH:mm' */
  slot: string
  /** '9:30 AM' */
  time: string
  /** How long it takes. */
  minutes: number
  car: string
  customer: string
  buyer: Contact
  seller: Contact
  packageName: string
  /** "Al Barsha 1" (the address without the emirate). */
  area: string
}

export interface MyJob extends OnMyDay {
  /** Whose B2B job it is ("Alpha"); null for a customer's own. */
  b2bName: string | null
  notes: string | null
  status: BookingStatus
  reportId: string | null
  reportStatus: ReportStatus | null
  /** Waze, or Google Maps for a pin only its link knows. */
  navigateUrl: string
  /** What the customer pays: `due` is still to collect in cash. */
  money: { kind: 'cash' | 'deposit' | 'online' | 'bank_transfer' | 'invoice'; price: number; deposit: number; due: number; cashIn: number }
  /** The booking link — doubles as the balance payment page for deposits. */
  payLink: string
  /** The day plan's leg into this job: when to set off (minute of the day, Dubai) and the drive (min). Null without a plan. */
  leg: { leaveMin: number; driveMin: number; tight: boolean } | null
  /** A training inspection: the trainee writes their own report on a colleague's job. */
  training: { sessionId: string; mainName: string } | null
}

/** An unpaid booking drawn on my time: it reserves nothing and nobody travels for it. */
export interface MyPossibleJob extends OnMyDay {
  /** AED the customer would pay. */
  price: number
  address: string
  /** 'fpw' = First Paid Wins (another customer is waiting to pay for the same time). */
  state: 'pending' | 'fpw'
  /** The manager follows up with the customer himself; everyone else waits for the manager (v413). */
  followUp: 'customer' | 'manager'
  lat: number | null
  lng: number | null
}

export interface MyDay {
  date: string
  today: string
  jobs: MyJob[]
  /** Unpaid bookings on my time, every date from today, soonest first. */
  possible: MyPossibleJob[]
  /** Confirmed jobs in the day's month. */
  monthJobs: number
  /** Where I come in the team (my colour on Bookings). */
  tone: number
}

const COLUMNS =
  'id, inspection_date, slot_time, customer_name, customer_phone, car_make, car_model, car_year, package_id, package_name, emirate, address, location_lat, location_lng, additional_notes, booking_status, report_id, payment_method, cash_collected_at, customer_source, total_price, deposit_aed, paid_at, balance_paid_at, balance_method, seller_phone, location_url, hold_inspector, hold_expires_at, created_at'

type Row = Pick<
  Booking,
  | 'id' | 'inspection_date' | 'slot_time' | 'customer_name' | 'customer_phone' | 'car_make' | 'car_model' | 'car_year' | 'package_id' | 'package_name' | 'emirate' | 'address'
  | 'location_lat' | 'location_lng' | 'additional_notes' | 'booking_status' | 'report_id' | 'payment_method' | 'cash_collected_at' | 'customer_source' | 'total_price' | 'deposit_aed'
  | 'paid_at' | 'balance_paid_at' | 'balance_method' | 'seller_phone' | 'location_url' | 'hold_inspector'
>

const contact = (v: string | null | undefined): Contact => {
  const dial = normalizePhoneForWa(v)
  // UAE mobiles spaced like the rest of the app; anything else as it was typed.
  return { shown: /^9715\d{8}$/.test(dial) ? formatPhone(dial) : v?.trim().replace(/\s+/g, ' ') || null, dial: dial || null }
}
const areaOf = (b: Pick<Booking, 'address' | 'emirate'>) => (b.address || '').split(',')[0].trim() || b.emirate
// Website addresses often already end in the emirate.
const fullAddress = (b: Pick<Booking, 'address' | 'emirate'>) =>
  !b.emirate || (b.address ?? '').toLowerCase().includes(b.emirate.toLowerCase()) ? b.address || b.emirate : `${b.address}, ${b.emirate}`
const bySlot = (a: OnMyDay, b: OnMyDay) => a.date.localeCompare(b.date) || hmToMinutes(a.slot) - hmToMinutes(b.slot)

function base(b: Row): OnMyDay {
  return {
    id: b.id,
    date: b.inspection_date,
    slot: b.slot_time,
    time: timeLabel(b.slot_time),
    minutes: JOB_MINUTES[jobTypeOf(b)],
    car: [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' ') || 'Vehicle to confirm',
    customer: b.customer_name || 'Customer',
    buyer: contact(b.customer_phone),
    seller: contact(b.seller_phone),
    packageName: b.package_name,
    area: areaOf(b),
  }
}

function moneyOf(b: Row): MyJob['money'] {
  const price = Number(b.total_price ?? 0)
  if (isB2B(b.customer_source) || b.payment_method === 'invoice') return { kind: 'invoice', price, deposit: 0, due: 0, cashIn: 0 }
  if (b.payment_method === 'cash') return { kind: 'cash', price, deposit: 0, due: isCashDue(b) ? price : 0, cashIn: b.cash_collected_at ? price : 0 }
  if (b.payment_method === 'deposit') {
    const deposit = Number(b.deposit_aed ?? 0)
    return { kind: 'deposit', price, deposit, due: balanceDue({ ...b, total_price: price, deposit_aed: deposit }), cashIn: b.balance_paid_at && b.balance_method === 'cash' ? price - deposit : 0 }
  }
  return { kind: b.payment_method === 'bank_transfer' ? 'bank_transfer' : 'online', price, deposit: 0, due: 0, cashIn: 0 }
}

async function readJobs(personId: string, date: string): Promise<{ rows: Row[]; reports: Map<string, ReportStatus>; month: number }> {
  const reports = new Map<string, ReportStatus>()
  const first = `${date.slice(0, 7)}-01`
  const isConfirmed = (b: Pick<Row, 'booking_status'>) => b.booking_status !== 'cancelled' && b.booking_status !== 'pending_payment'
  if (IS_DEMO) {
    const [{ demoBookingsState }, { demoGetReport }] = await Promise.all([import('./bookings-demo'), import('./demo')])
    const mine = demoBookingsState().bookings.filter((b) => b.assigned_inspector === personId && isConfirmed(b))
    const rows = mine.filter((b) => b.inspection_date === date)
    for (const b of rows) {
      const r = b.report_id ? demoGetReport(b.report_id) : null
      if (r) reports.set(r.id, r.status)
    }
    return { rows, reports, month: mine.filter((b) => b.inspection_date.startsWith(date.slice(0, 7))).length }
  }
  const supabase = await createClient()
  const [day, month] = await Promise.all([
    supabase.from('bookings').select(COLUMNS).eq('assigned_inspector', personId).eq('inspection_date', date).not('booking_status', 'in', '(cancelled,pending_payment)'),
    supabase
      .from('bookings')
      .select('id', { count: 'exact', head: true })
      .eq('assigned_inspector', personId)
      .gte('inspection_date', first)
      .lt('inspection_date', addDaysISO(first, 32).slice(0, 7) + '-01')
      .not('booking_status', 'in', '(cancelled,pending_payment)'),
  ])
  // An empty day must mean no jobs, never a failed read.
  if (day.error) throw new Error(`Your jobs: ${day.error.message}`)
  const rows = day.data as unknown as Row[]
  const ids = rows.flatMap((r) => (r.report_id ? [r.report_id] : []))
  if (ids.length) {
    const { data } = await supabase.from('inspection_reports').select('id, status').in('id', ids)
    for (const r of (data as { id: string; status: ReportStatus }[]) ?? []) reports.set(r.id, r.status)
  }
  return { rows, reports, month: month.count ?? 0 }
}

/**
 * Unpaid requests the engine draws on this person now (v591) — the same picture
 * as the manager calendar: a request moved to a colleague, or whose time went to
 * someone who paid first, isn't theirs. Every date from today, or only `date`.
 */
async function readPossible(personId: string, date?: string): Promise<{ row: Row; fpw: boolean }[]> {
  const today = dubaiToday()
  if (date && date < today) return []
  const [from, to] = date ? [date, date] : [today, addDaysISO(today, 60)]
  let rows: Row[] = []
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    rows = demoBookingsState().bookings.filter((b) => b.inspection_date >= from && b.inspection_date <= to && b.booking_status === 'pending_payment')
  } else {
    // 032 lets an inspector read the unpaid requests drawn on their own time.
    const supabase = await createClient()
    const { data, error } = await supabase.from('bookings').select(COLUMNS).eq('booking_status', 'pending_payment').gte('inspection_date', from).lte('inspection_date', to).limit(100)
    if (error) throw new Error(`Pending payments: ${error.message}`)
    rows = data as unknown as Row[]
  }
  const now = Date.now()
  rows = rows.filter((b) => isPendingPayment(b, now))
  if (!rows.some((b) => b.hold_inspector === personId)) return []
  const last = rows.reduce((m, b) => (b.inspection_date > m ? b.inspection_date : m), from)
  const world = await loadWorld(from, last).catch(() => null)
  const statuses = world ? pendingStatuses(world.ctx) : null
  return rows.flatMap((row) => {
    const st = statuses?.get(row.id)
    if (st) return st.state !== 'taken' && st.inspector?.id === personId ? [{ row, fpw: st.state === 'fpw' }] : []
    // The engine couldn't read the team (a narrow read): fall back to the stored tentative inspector.
    return row.hold_inspector === personId && !world ? [{ row, fpw: false }] : []
  })
}

/** The day's unpaid bookings, as the journey needs them (lib/journeys.ts). */
export const asUnpaid = (j: MyPossibleJob): UnpaidJob => ({ id: j.id, slot: j.slot, car: j.car, label: j.address, lat: j.lat, lng: j.lng })
const toPossible = (isManager: boolean) => ({ row: b, fpw }: { row: Row; fpw: boolean }): MyPossibleJob => ({
  ...base(b),
  price: Number(b.total_price ?? 0),
  address: fullAddress(b),
  state: fpw ? 'fpw' : 'pending',
  followUp: isManager ? 'customer' : 'manager',
  lat: b.location_lat == null ? null : Number(b.location_lat),
  lng: b.location_lng == null ? null : Number(b.location_lng),
})
export async function unpaidOn(personId: string, date: string): Promise<UnpaidJob[]> {
  return (await readPossible(personId, date)).map(toPossible(false)).map(asUnpaid)
}

/** A real YYYY-MM-DD (My Jobs ?date=), else null. */
export function parseDay(v: unknown): string | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  const d = new Date(`${v}T12:00:00Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v
}

/** The planned drive of a leave / drive block: its "N min" when it says one, else the block's length. */
const plannedDrive = (b: { label: string; detail?: string; startMin: number; endMin: number }) => {
  const m = /(\d+) min/.exec(`${b.label} ${b.detail ?? ''}`)
  return m ? Number(m[1]) : Math.max(0, b.endMin - b.startMin)
}

export async function getMyDay(personId: string, opts: { isManager: boolean; date: string }): Promise<MyDay> {
  const { date } = opts
  // Paid jobs waiting for an inspector are placed first, so a job just paid shows up here.
  await runAutoDispatch().catch(() => null)
  const [jobs, possible, plan, training] = await Promise.all([
    readJobs(personId, date),
    readPossible(personId).catch((e) => (console.error('[my day]', e), [])),
    getDayPlanFor(personId, date).catch(() => null),
    getTraineeSessions(personId, date, date).catch(() => []),
  ])

  // The last leave / drive before a job is the leg into it (after a home break: the drive out from home).
  const legs = new Map<string, MyJob['leg']>()
  plan?.blocks.forEach((b, i) => {
    const next = plan.blocks.slice(i + 1).find((x) => x.kind === 'job')
    if ((b.kind === 'leave' || b.kind === 'drive') && next?.item) legs.set(next.item.id.split('#')[0], { leaveMin: b.startMin, driveMin: plannedDrive(b), tight: Boolean(b.warn) })
  })

  const own = jobs.rows.map((b): MyJob => ({
    ...base(b),
    b2bName: isB2B(b.customer_source) ? B2B_ACCOUNTS[b.customer_source].name : null,
    notes: b.additional_notes,
    status: b.booking_status,
    reportId: b.report_id,
    reportStatus: b.report_id ? (jobs.reports.get(b.report_id) ?? null) : null,
    navigateUrl: b.location_lat == null && b.location_url ? b.location_url : wazeUrl(b),
    money: moneyOf(b),
    payLink: paymentLink(b.id),
    leg: legs.get(b.id) ?? null,
    training: null,
  }))
  const shadowed = training.map((t): MyJob => ({
    id: t.bookingId,
    date: t.date,
    slot: t.slot,
    time: t.time,
    minutes: t.minutes,
    car: t.car,
    customer: t.customer,
    buyer: t.buyer,
    seller: t.seller,
    packageName: t.packageName,
    area: t.area || t.address,
    b2bName: null,
    notes: null,
    status: 'time_confirmed',
    reportId: t.reportId,
    reportStatus: t.reportStatus,
    navigateUrl: t.navigateUrl,
    money: { kind: 'invoice', price: 0, deposit: 0, due: 0, cashIn: 0 },
    payLink: '',
    leg: legs.get(t.bookingId) ?? null,
    training: { sessionId: t.sessionId, mainName: t.mainName },
  }))

  return {
    date,
    today: dubaiToday(),
    jobs: [...own, ...shadowed.filter((t) => !own.some((j) => j.id === t.id))].sort(bySlot),
    possible: possible.map(toPossible(opts.isManager)).sort(bySlot),
    monthJobs: jobs.month,
    tone: plan?.tone ?? 0,
  }
}
