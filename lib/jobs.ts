import { assertRead, fetchAll } from '@/lib/supabase/fetch-all'
import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { getB2BPrices, getInvoicedAmounts } from './alpha'
import { B2B_ACCOUNTS, isB2B } from './b2b-accounts'
import { JOB_TYPE_LABELS, areaOf, hmToMinutes, isExpiredHold, jobTypeOf, type Booking } from './booking-types'
import { DEFAULT_AED_PER_KM, FALLBACK_KM_PER_JOB, type FuelDay } from './fuel'
import { jobSourceOf, type JobRow, type JobStatus } from './jobs-types'
import { getLedCars, type LedCar } from './payroll'
import { getFirstActivityMonth } from './overview'
import { dayChain } from './travel-legs'

/**
 * Business → Jobs: every job and what it earned. Nothing here is a second
 * source — it lists what other pages already count, one line per job:
 *
 *   done        = a car Payroll counts (completed report, one per car), joined to
 *                 its booking; or a booking marked complete with no report
 *   upcoming    = a confirmed booking not done yet (its km and fuel are estimates)
 *   cancelled   = a cancelled booking that had been a job (an unpaid hold that
 *                 lapsed never was one)
 *   price       = what the customer paid (after a promo code), else the booking
 *                 price; a B2B car its invoice line, else the account's rate
 *   commission  = the commission Payroll pays for that car
 *   km and fuel = the inspector's day (lib/fuel.ts, as Payroll and Operating
 *                 costs have it), shared equally between that day's jobs
 */

type BookingRow = Pick<
  Booking,
  | 'id' | 'customer_name' | 'emirate' | 'address' | 'car_make' | 'car_model' | 'car_year' | 'inspection_date' | 'slot_time' | 'package_id' | 'total_price'
  | 'amount_paid' | 'payment_status' | 'booking_status' | 'hold_expires_at' | 'paid_at' | 'assigned_inspector' | 'report_id' | 'payment_method'
  | 'cash_collected_at' | 'customer_source' | 'balance_paid_at'
>
const COLS =
  'id, customer_name, emirate, address, car_make, car_model, car_year, inspection_date, slot_time, package_id, total_price, amount_paid, payment_status, booking_status, hold_expires_at, paid_at, assigned_inspector, report_id, payment_method, cash_collected_at, customer_source, balance_paid_at'

/** A report can be dated some days off its booking: bookings are read this far either side. */
const SLACK_DAYS = 31

const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100
const shift = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const first = (name: string) => name.trim().split(/\s+/)[0]
const DUBAI_HM = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', hour12: false })

async function readBookings(from: string, to: string): Promise<BookingRow[]> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    return demoBookingsState().bookings.filter((b) => b.inspection_date >= from && b.inspection_date <= to)
  }
  const supabase = await createClient()
  const { data, error } = await fetchAll<BookingRow>(
    (a, b) =>
      supabase.from('bookings').select(COLS).gte('inspection_date', from).lte('inspection_date', to).order('id').range(a, b) as unknown as PromiseLike<{
        data: BookingRow[] | null
        error: { message: string } | null
      }>,
  )
  assertRead('Bookings', error)
  return data
}

function priceOf(b: BookingRow): number {
  // What the card was charged (fils), after a promo code. A deposit job is priced in full.
  if (b.payment_method !== 'deposit' && b.payment_status === 'paid' && Number(b.amount_paid) > 0) return Number(b.amount_paid) / 100
  return Number(b.total_price ?? 0)
}

function payOf(b: BookingRow): string {
  if (b.payment_status === 'refunded') return 'Refunded'
  if (b.payment_method === 'invoice') return 'Invoice'
  if (b.payment_method === 'cash') return b.cash_collected_at ? 'Cash collected' : 'Cash on the day'
  if (b.payment_method === 'bank_transfer') return b.paid_at || b.payment_status !== 'pending' ? 'Bank transfer' : 'Not paid yet'
  if (b.payment_method === 'deposit') return b.balance_paid_at ? 'Deposit and balance paid' : 'Deposit paid, balance due'
  if (b.payment_status === 'manual') return 'Paid offline'
  return b.paid_at || b.payment_status === 'paid' ? 'Paid by card' : 'Not paid yet'
}

const fromBooking = (b: BookingRow) => ({
  min: hmToMinutes(b.slot_time),
  customer: b.customer_name || 'Customer',
  car: [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' ') || 'Vehicle not entered',
  area: areaOf(b),
  source: jobSourceOf(b.customer_source),
  pkg: JOB_TYPE_LABELS[jobTypeOf(b)],
  pay: payOf(b),
})

/** The same lines for bookings picked by id, on any date (a payment whose inspection is in another month). */
export async function getBookedJobs(ids: string[]): Promise<(ReturnType<typeof fromBooking> & { id: string; date: string; inspector: string })[]> {
  if (!ids.length) return []
  const line = (b: BookingRow, name: string | null) => ({ id: b.id, date: b.inspection_date, inspector: name ? first(name) : 'Unassigned', ...fromBooking(b) })
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    return demoBookingsState().bookings.filter((b) => ids.includes(b.id)).map((b) => line(b, null))
  }
  const supabase = await createClient()
  const chunks = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, i * 100 + 100))
  const [rows, people] = await Promise.all([Promise.all(chunks.map((c) => supabase.from('bookings').select(COLS).in('id', c))), supabase.from('inspector_profiles').select('id, full_name')])
  const names = new Map(((people.data as { id: string; full_name: string }[] | null) ?? []).map((p) => [p.id, p.full_name]))
  return rows.flatMap((r) => {
    assertRead('Bookings', r.error)
    return ((r.data as BookingRow[] | null) ?? []).map((b) => line(b, b.assigned_inspector ? (names.get(b.assigned_inspector) ?? 'Former staff') : null))
  })
}

type Base = Omit<JobRow, 'km' | 'fuel' | 'dayKm' | 'dayFuel' | 'dayJobs' | 'rate' | 'estimated' | 'chain' | 'rider' | 'net' | 'commission'> & { commission: number }

/**
 * Every job dated in [start, end) (YYYY-MM-DD, end exclusive; start null = all
 * time from `floor`), newest day first, in time order within the day.
 * `commission: false` leaves commission and net profit out (the manager's view).
 */
export async function getJobs(range: { start: string | null; end: string; floor?: string }, opts: { commission?: boolean } = {}): Promise<JobRow[]> {
  const start = range.start ?? `${range.floor ?? '2020-01'}-01`
  const last = shift(range.end, -1)
  const fromYm = start.slice(0, 7)
  const [world, bookings, invoiced, b2b] = await Promise.all([
    getLedCars(fromYm, last.slice(0, 7) < fromYm ? fromYm : last.slice(0, 7)),
    readBookings(shift(start, -SLACK_DAYS), shift(last, SLACK_DAYS)),
    getInvoicedAmounts(),
    getB2BPrices(),
  ])
  const nameOf = (id: string | null) => (id ? first(world.names.get(id) ?? 'Former staff') : 'Unassigned')

  const byReport = new Map(bookings.filter((b) => b.report_id && b.booking_status !== 'cancelled').map((b) => [b.report_id!, b]))
  const used = new Set<string>()
  const jobs: Base[] = []

  const fromCar = (c: LedCar): Base => {
    const linked = c.reportIds.map((id) => byReport.get(id)).filter((b): b is BookingRow => !!b)
    for (const b of linked) used.add(b.id)
    const b = linked[0]
    const billed = c.reportIds.map((id) => invoiced.get(id)).find((x) => x !== undefined)
    const account = isB2B(c.brand) ? c.brand : null
    const own = b ? fromBooking(b) : null
    const [h, m] = c.completedAt ? DUBAI_HM.format(new Date(c.completedAt)).split(':').map(Number) : []
    return {
      id: c.reportId,
      bookingId: b?.id ?? null,
      reportIds: c.reportIds,
      date: c.date,
      // No booking: the time the report was completed.
      min: own?.min ?? (h === undefined ? null : h * 60 + m),
      customer: own?.customer ?? (c.customer || (account ? B2B_ACCOUNTS[account].customerName : 'Customer')),
      car: own?.car ?? c.car,
      area: own?.area || c.area?.split(',')[0].trim() || 'Area not entered',
      inspectorId: c.inspectorId,
      inspector: nameOf(c.inspectorId),
      source: account ?? own?.source ?? 'other',
      pkg: account ? B2B_ACCOUNTS[account].name : (own?.pkg ?? c.pkg),
      status: 'done',
      price: account ? (billed ?? b2b.byReport.get(c.reportId) ?? B2B_ACCOUNTS[account].rate) : b ? priceOf(b) : (billed ?? null),
      pay: account ? 'Invoice' : (own?.pay ?? (billed !== undefined ? 'Invoice' : 'No price recorded')),
      commission: c.commission,
      riderIds: c.riderIds,
      reported: true,
    }
  }
  for (const c of world.cars) jobs.push(fromCar(c))

  for (const b of bookings) {
    if (used.has(b.id) || b.booking_status === 'pending_payment') continue
    const cancelled = b.booking_status === 'cancelled'
    // Never a job: an unpaid hold that lapsed or was dropped.
    if (cancelled && (isExpiredHold(b) || (b.payment_status === 'failed' && !b.paid_at))) continue
    const status: JobStatus = cancelled ? 'cancelled' : b.booking_status === 'report_sent' ? 'done' : 'upcoming'
    const id = b.assigned_inspector
    jobs.push({
      id: b.id,
      bookingId: b.id,
      reportIds: b.report_id ? [b.report_id] : [],
      date: b.inspection_date,
      ...fromBooking(b),
      inspectorId: id,
      inspector: nameOf(id),
      status,
      price: priceOf(b) || (isB2B(b.customer_source) ? b2b.bookingPrice(b.customer_source, b.emirate || b.address) : 0),
      // Payroll pays for completed reports: a job marked complete without one earned nothing.
      commission: status === 'upcoming' && id ? world.rateOf(id, b.inspection_date.slice(0, 7)) : 0,
      riderIds: [],
      reported: false,
    })
  }

  // Each inspector-day shared equally between that day's done jobs.
  const dayOf = new Map<string, FuelDay>(world.days.map((d) => [`${d.inspectorId}|${d.date}`, d]))
  const shares = new Map<string, number>()
  const add = (id: string | null, date: string) => id && shares.set(`${id}|${date}`, (shares.get(`${id}|${date}`) ?? 0) + 1)
  for (const j of jobs) {
    if (j.status !== 'done') continue
    add(j.inspectorId, j.date)
    for (const r of j.riderIds) add(r, j.date)
  }
  const share = (id: string | null, date: string) => {
    const k = `${id}|${date}`
    const d = id ? dayOf.get(k) : undefined
    const n = shares.get(k) ?? 1
    return d ? { d, n, km: d.km / n, fuel: d.allowance / n } : null
  }
  /** An upcoming job: 90 km at the inspector's rate until the day is driven. */
  const planned = new Map<string, number>()
  for (const j of jobs) if (j.status === 'upcoming') planned.set(`${j.inspectorId}|${j.date}`, (planned.get(`${j.inspectorId}|${j.date}`) ?? 0) + 1)

  const showPay = opts.commission !== false
  return jobs
    .filter((j) => j.date >= start && j.date < range.end)
    .map((j): JobRow => {
      const none = { km: 0, fuel: 0, dayKm: 0, dayFuel: 0, dayJobs: 0, rate: 0, estimated: false, chain: null, rider: null }
      const net = (commission: number, fuel: number) => (showPay ? round2((j.price ?? 0) - commission - fuel) : null)
      if (j.status === 'cancelled') return { ...j, ...none, commission: showPay ? 0 : null, net: showPay ? 0 : null }
      const commission = round2(j.commission)
      if (j.status === 'upcoming') {
        const n = planned.get(`${j.inspectorId}|${j.date}`) ?? 1
        const rate = j.inspectorId ? world.perKmOf(j.inspectorId, j.date.slice(0, 7)) : DEFAULT_AED_PER_KM
        const fuel = round2(FALLBACK_KM_PER_JOB * rate)
        const dayKm = n * FALLBACK_KM_PER_JOB
        return { ...j, ...none, km: FALLBACK_KM_PER_JOB, fuel, dayKm, dayFuel: round2(dayKm * rate), dayJobs: n, rate, estimated: true, commission: showPay ? commission : null, net: net(commission, fuel) }
      }
      const mine = share(j.inspectorId, j.date)
      const rides = j.riderIds.flatMap((id) => {
        const s = share(id, j.date)
        return s && s.km > 0 ? [{ name: nameOf(id), km: s.km, fuel: s.fuel }] : []
      })
      const rideKm = rides.reduce((a, r) => a + r.km, 0)
      const rideFuel = rides.reduce((a, r) => a + r.fuel, 0)
      const fuel = round2((mine?.fuel ?? 0) + rideFuel)
      return {
        ...j,
        km: round1((mine?.km ?? 0) + rideKm),
        fuel,
        dayKm: mine?.d.km ?? 0,
        dayFuel: round2(mine?.d.allowance ?? 0),
        dayJobs: mine?.n ?? 0,
        rate: mine && mine.d.km > 0 ? mine.d.allowance / mine.d.km : 0,
        estimated: mine?.d.estimated ?? false,
        chain: mine && !mine.d.estimated ? dayChain(mine.d.legs) : null,
        rider: rides.length ? { name: rides.map((r) => r.name).join(', '), km: round1(rideKm), fuel: round2(rideFuel) } : null,
        commission: showPay ? commission : null,
        net: net(commission, fuel),
      }
    })
    .sort((a, b) => b.date.localeCompare(a.date) || (a.min ?? 1440) - (b.min ?? 1440))
}

/** YYYY-MM of the first job: the earliest booking or completed inspection. */
export async function getFirstJobMonth(): Promise<string | null> {
  const reports = getFirstActivityMonth()
  if (IS_DEMO) return reports
  const supabase = await createClient()
  const [a, b] = await Promise.all([
    reports,
    supabase.from('bookings').select('inspection_date').not('booking_status', 'in', '(cancelled,pending_payment)').order('inspection_date').limit(1).maybeSingle(),
  ])
  return [a, (b.data?.inspection_date as string | undefined)?.slice(0, 7)].filter((x): x is string => !!x).sort()[0] ?? null
}
