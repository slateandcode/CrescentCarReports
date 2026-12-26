import { cache } from 'react'
import { assertRead, fetchAll, isMissingSchema } from '@/lib/supabase/fetch-all'
import { groupSameCar } from '@/lib/same-car'
import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import type { PackageType, ReportBrand } from './report-types'
import { isB2B } from './b2b-accounts'

/**
 * Owner dashboard (Home) data.
 *
 * Only volume metrics are backed by data today. Money, customers, sources and
 * costs come back as `null` (rendered as "–") until bookings carry prices and
 * the cost modules exist — see EXPANSION_PLAN.md.
 *
 * "Cars inspected" counts inspections, not reports: training pairs are filed as
 * separate completed reports on the same VIN and day, so one car can have 2–3
 * reports. An inspection is a distinct (VIN, inspection date); a report without a
 * VIN counts on its own. Re-inspecting the same car on another day counts again.
 */

export type PeriodKind = 'month' | 'quarter' | 'year' | 'all'
/** 'alpha' / 'cashandcars' = a B2B account's car (lib/b2b-accounts.ts). */
export type HomePackage = 'standard' | 'premium' | 'supercar' | 'alpha' | 'cashandcars'

interface YM {
  y: number
  m: number // 1–12
}

export interface Period {
  kind: PeriodKind
  /** Anchor month, YYYY-MM — the month the period was chosen around. */
  anchor: string
  /** Inclusive start / exclusive end as YYYY-MM-DD; null start = all time. */
  start: string | null
  end: string
  label: string
  /** Short label of the comparison period ("August"), null for all time. */
  previousLabel: string | null
  previous: { start: string; end: string } | null
  /** Anchors for the ‹ › navigator; null when there is nowhere to go. */
  prevAnchor: string | null
  nextAnchor: string | null
  /** Selectable range for the picker, YYYY-MM: first month with data → now. */
  min: string
  max: string
}

export interface Metric {
  value: number | null
  previous: number | null
  /** Last 8 months ending with the period's final month. */
  spark: (number | null)[]
}

export interface MonthPoint {
  key: string
  label: string
  customerCars: number
  /** B2B cars — every account (Alpha, Cash & Cars); the name predates the second one. */
  alphaCars: number
  revenue: number | null
  netProfit: number | null
}

/**
 * One bar of the Home charts (Fahad 2026-10-13, client's reference): the chart
 * follows the period — a Month shows its days, a Quarter its 3 months, a Year
 * Jan–Dec, All time one bar per year.
 */
export interface ChartBucket {
  /** YYYY-MM-DD (day), YYYY-MM (month) or YYYY (year). */
  key: string
  /** Axis label: "12", "Oct", "2026". */
  label: string
  /** Full name for the hover: "Mon 12 Oct 2026", "October 2026", "2026". */
  title: string
  /** Inclusive start / exclusive end, YYYY-MM-DD. */
  start: string
  end: string
  /** Hasn't happened yet (no bar). */
  future: boolean
}

export type ChartUnit = 'day' | 'month' | 'year'

export interface ChartPoint extends ChartBucket {
  customerCars: number
  alphaCars: number
  revenue: number | null
  netProfit: number | null
  /** Money received, by payment date (lib/pnl.ts bookingReceipts); filled in by withHomeMoney. */
  received?: number | null
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10)
const plusDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return isoDay(d)
}
const dubaiTodayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

export function chartUnitOf(period: Period): ChartUnit {
  return period.kind === 'month' ? 'day' : period.kind === 'all' ? 'year' : 'month'
}

/** The bars a period's charts show (see ChartBucket). */
export function chartBuckets(period: Period, today = dubaiTodayIso()): ChartBucket[] {
  const curMonth = today.slice(0, 7)
  const monthBucket = (v: YM): ChartBucket => {
    const key = ymKey(v)
    return { key, label: MONTHS[v.m - 1].slice(0, 3), title: `${MONTHS[v.m - 1]} ${v.y}`, start: `${key}-01`, end: `${ymKey(addMonths(v, 1))}-01`, future: key > curMonth }
  }
  if (period.kind === 'month' && period.start) {
    const out: ChartBucket[] = []
    for (let d = period.start; d < period.end; d = plusDays(d, 1)) {
      const dt = new Date(`${d}T12:00:00Z`)
      out.push({
        key: d,
        label: String(dt.getUTCDate()),
        title: dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(',', ''),
        start: d,
        end: plusDays(d, 1),
        future: d > today,
      })
    }
    return out
  }
  if (period.kind === 'quarter' && period.start) return Array.from({ length: 3 }, (_, i) => monthBucket(addMonths(ym(period.start!), i)))
  if (period.kind === 'year' && period.start) return Array.from({ length: 12 }, (_, i) => monthBucket(addMonths(ym(period.start!), i)))
  // All time: one bar per year, from the first month with data.
  // Crescent's records start in the 2020s — anything earlier is a missing / epoch floor.
  const minYear = Number((period.min || '').slice(0, 4))
  const last = Number(today.slice(0, 4))
  const first = minYear >= 2020 && minYear <= last ? minYear : Math.max(2020, last - 4)
  return Array.from({ length: Math.max(1, last - first + 1) }, (_, i) => {
    const y = first + i
    return { key: String(y), label: String(y), title: String(y), start: `${y}-01-01`, end: `${y + 1}-01-01`, future: false }
  })
}

export interface HomeOverview {
  period: Period
  /** The period's chart bars (days / months / years) — see chartBuckets. */
  chart: ChartPoint[]
  chartUnit: ChartUnit
  /** Money received in the period, by payment date; filled in by withHomeMoney. */
  received?: number | null
  revenue: Metric
  netProfit: Metric
  margin: Metric
  carsInspected: Metric
  /** 12 months ending with the period's final month. */
  months: MonthPoint[]
  sources: { key: string; label: string; customers: number | null }[]
  packages: { key: HomePackage; label: string; cars: number }[]
  perCar: {
    averagePrice: number | null
    marketing: number | null
    payroll: number | null
    running: number | null
    profit: number | null
  }
  /** Jobs in the period with a recorded source (the sources bars' 100%); null until bookings carry a source. */
  customers: { total: number | null }
  /**
   * Distinct customers behind the period's cars inspected (same inspections as
   * carsInspected, so customers ≤ cars). A customer is their phone, else their
   * name; a report with neither stands alone; every Alpha car is one B2B customer.
   */
  distinctCustomers: Metric
  /**
   * All-time figures for the lifetime-value tiles — never follow the period.
   * Money is filled in by withLifetimeMoney (the P&L basis); null until then.
   */
  lifetime: {
    customers: number
    cars: number
    /** Per paid job, all time (P&L basis). */
    averagePrice: number | null
    profitPerJob: number | null
  }
}

/**
 * Lifetime value = what a customer is worth over all their visits:
 * average price per job × cars per customer (all time). Net-profit LTV uses
 * the profit per job instead. Null when either side is unknown.
 */
export function lifetimeValue(o: HomeOverview): { revenue: number | null; netProfit: number | null } {
  const { customers, cars, averagePrice, profitPerJob } = o.lifetime
  if (!customers) return { revenue: null, netProfit: null }
  const perCustomer = cars / customers
  const r2 = (v: number) => Math.round(v * 100) / 100
  return {
    revenue: averagePrice === null ? null : r2(averagePrice * perCustomer),
    netProfit: profitPerJob === null ? null : r2(profitPerJob * perCustomer),
  }
}

/**
 * Profit, margin, the cost per inspection and the profit lifetime value need a
 * half month's ad spend and Alaan spend: while either is missing from the
 * period, they stay blank rather than too good (client handover, Dec 2026).
 * `months`: the YYYY-MM with a half still missing.
 */
export function withMissingSpend(home: HomeOverview, months: string[]): HomeOverview {
  if (!months.length) return home
  const { period } = home
  const within = (start: string | null, end: string) => months.some((m) => (start === null || `${m}-01` >= start) && `${m}-01` < end)
  // The lifetime value is all time, so any missing half holds it back.
  const out = { ...home, lifetime: { ...home.lifetime, profitPerJob: null } }
  const blank: Metric = { value: null, previous: null, spark: home.netProfit.spark }
  if (within(period.start, period.end)) {
    return { ...out, netProfit: blank, margin: { ...blank, spark: home.margin.spark }, perCar: { ...home.perCar, marketing: null, payroll: null, running: null, profit: null }, chart: home.chart.map((p) => ({ ...p, netProfit: null })) }
  }
  // Nothing to compare with while the period before is incomplete.
  if (period.previous && within(period.previous.start, period.previous.end)) return { ...out, netProfit: { ...home.netProfit, previous: null }, margin: { ...home.margin, previous: null } }
  return out
}

/** All-time money (getHomeMoney on the All time period) → the lifetime tiles. */
export function withLifetimeMoney(home: HomeOverview, life: { revenue: number | null; netProfit: number | null; pricedJobs: number }): HomeOverview {
  const per = (v: number | null) => (v === null || life.pricedJobs === 0 ? null : Math.round((v / life.pricedJobs) * 100) / 100)
  return { ...home, lifetime: { ...home.lifetime, averagePrice: per(life.revenue), profitPerJob: per(life.netProfit) } }
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const ym = (s: string): YM => ({ y: Number(s.slice(0, 4)), m: Number(s.slice(5, 7)) })
const ymKey = ({ y, m }: YM) => `${y}-${String(m).padStart(2, '0')}`
const addMonths = ({ y, m }: YM, n: number): YM => {
  const i = y * 12 + (m - 1) + n
  return { y: Math.floor(i / 12), m: (i % 12) + 1 }
}
const firstDay = (v: YM) => `${ymKey(v)}-01`

function dubaiMonth(): YM {
  return ym(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()))
}

/** Start month and length (in months) of the period containing `anchor`. */
function span(kind: Exclude<PeriodKind, 'all'>, a: YM): { from: YM; len: number } {
  if (kind === 'month') return { from: a, len: 1 }
  if (kind === 'quarter') return { from: { y: a.y, m: Math.floor((a.m - 1) / 3) * 3 + 1 }, len: 3 }
  return { from: { y: a.y, m: 1 }, len: 12 }
}

function spanLabel(kind: Exclude<PeriodKind, 'all'>, from: YM): string {
  if (kind === 'month') return `${MONTHS[from.m - 1]} ${from.y}`
  if (kind === 'quarter') return `Q${Math.floor((from.m - 1) / 3) + 1} ${from.y}`
  return String(from.y)
}

function shortLabel(kind: Exclude<PeriodKind, 'all'>, from: YM): string {
  if (kind === 'month') return MONTHS[from.m - 1]
  return spanLabel(kind, from)
}

const idx = ({ y, m }: YM) => y * 12 + m

/**
 * `min` (YYYY-MM) is the earliest selectable month — the first month with a
 * completed inspection — so the stepper and picker can't wander into empty
 * years before the business existed.
 */
/**
 * Parse the period AND load its data without waiting on the first-data-month
 * query first. The floor month only matters when the URL points before the
 * first data (the anchor gets clamped forward), so the data load starts on an
 * unclamped guess in parallel and is redone only in that rare case. Saves a
 * full database round-trip on every period switch.
 */
export async function loadPeriod<T>(
  sp: { period?: string; m?: string },
  firstMonth: Promise<string | null>,
  load: (period: Period) => Promise<T>,
): Promise<[Period, T]> {
  const guess = parsePeriod(sp, '1970-01')
  const [first, data] = await Promise.all([firstMonth, load(guess)])
  const period = parsePeriod(sp, first)
  return [period, period.start === guess.start && period.end === guess.end ? data : await load(period)]
}

/** With no period in the URL: the current month. */
export function parsePeriod(sp: { period?: string; m?: string }, min?: string | null): Period {
  const now = dubaiMonth()
  const floor = min && idx(ym(min)) <= idx(now) ? ym(min) : now
  const kind: PeriodKind = ['month', 'quarter', 'year', 'all'].includes(sp.period ?? '')
    ? (sp.period as PeriodKind)
    : 'month'
  let anchor = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.m ?? '') ? ym(sp.m!) : now
  // No browsing into the future.
  if (idx(anchor) > idx(now)) anchor = now
  if (idx(anchor) < idx(floor)) anchor = floor
  const range = { min: ymKey(floor), max: ymKey(now) }

  if (kind === 'all') {
    return {
      kind,
      anchor: ymKey(now),
      start: null,
      end: firstDay(addMonths(now, 1)),
      label: 'All time',
      previousLabel: null,
      previous: null,
      prevAnchor: null,
      nextAnchor: null,
      ...range,
    }
  }

  const { from, len } = span(kind, anchor)
  const prevFrom = addMonths(from, -len)
  const nextFrom = addMonths(from, len)
  const nextIsFuture = idx(nextFrom) > idx(now)
  // The previous period is reachable while any of its months is on/after the floor.
  const prevIsBeforeData = idx(from) <= idx(floor)
  // A period still running (e.g. 1–7 Oct) is compared with the SAME number of
  // days of the previous one (1–7 Sep), not the whole of it — otherwise every
  // month-to-date figure looks like a collapse.
  const start = firstDay(from)
  const end = firstDay(nextFrom)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const prevStart = firstDay(prevFrom)
  let prevEnd = start
  let previousLabel = shortLabel(kind, prevFrom)
  if (today >= start && today < end) {
    const elapsed = Math.round((Date.parse(today) - Date.parse(start)) / 86_400_000) + 1
    const cut = new Date(Date.parse(`${prevStart}T00:00:00Z`) + elapsed * 86_400_000).toISOString().slice(0, 10)
    if (cut < prevEnd) {
      prevEnd = cut
      const last = new Date(Date.parse(`${cut}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
      const d = (iso: string) => Number(iso.slice(8, 10))
      const mon = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)
      previousLabel = prevStart.slice(0, 7) === last.slice(0, 7) ? `${d(prevStart)}–${d(last)} ${mon(last)}` : `${d(prevStart)} ${mon(prevStart)}–${d(last)} ${mon(last)}`
      // Quarter / year comparisons can sit in another year — say which ("1 Jan–7 Oct 2025").
      if (kind !== 'month' || prevStart.slice(0, 4) !== start.slice(0, 4)) previousLabel += ` ${last.slice(0, 4)}`
    }
  }
  return {
    kind,
    anchor: ymKey(anchor),
    start,
    end,
    label: spanLabel(kind, from),
    previousLabel,
    previous: { start: prevStart, end: prevEnd },
    prevAnchor: prevIsBeforeData ? null : ymKey(prevFrom),
    nextAnchor: nextIsFuture ? null : ymKey(nextFrom),
    ...range,
  }
}

interface ReportRow {
  id: string
  vin: string | null
  plate_number: string | null
  inspection_date: string | null
  package_type: PackageType
  report_brand: ReportBrand | null
  customer_phone: string | null
  customer_name: string | null
}

interface Inspection {
  date: string
  pkg: HomePackage
  /** Who the car belonged to (see HomeOverview.distinctCustomers). */
  customer: string
}

// cache(): Home, P&L and Operating costs all count cars — one read per request.
// A trainee's own report (report_role 'training', migration 037) is never a car
// inspected (EXPANSION_PLAN D7 / metric "Cars inspected … excludes trainee
// reports"): left out here so a VIN or plate typed differently on it can't
// count the customer's car twice.
const loadCompletedReports = cache(async (): Promise<ReportRow[]> => {
  if (IS_DEMO) {
    const { demoListReports } = await import('@/lib/demo')
    return demoListReports()
      .filter((r) => r.status === 'completed' && r.report_role !== 'training')
      .map((r) => ({
        id: r.id,
        vin: r.vin,
        plate_number: r.plate_number ?? null,
        inspection_date: r.inspection_date,
        package_type: r.package_type,
        report_brand: r.report_brand ?? null,
        customer_phone: r.customer_phone ?? null,
        customer_name: r.customer_name ?? null,
      }))
  }
  const supabase = await createClient()
  const read = (withRole: boolean) =>
    fetchAll<ReportRow>((from, to) => {
      let q = supabase
        .from('inspection_reports')
        .select('id, vin, plate_number, inspection_date, package_type, report_brand, customer_phone, customer_name')
        .eq('status', 'completed')
        .not('inspection_date', 'is', null)
      if (withRole) q = q.neq('report_role', 'training')
      return q.order('id').range(from, to)
    })
  let res = await read(true)
  // report_role arrives with migration 037; before it every report is a customer's.
  if (res.error && isMissingSchema(res.error)) res = await read(false)
  // A failed page would silently cut the car count (Home, P&L, What-if, costs per car).
  assertRead('Reports', res.error)
  return res.data
})

/**
 * Whose car it was: a B2B account (each one customer), else the phone's last 9 digits
 * ("+971 50…" and "050…" match), else the name; a report with neither is a
 * customer of its own — never merged on a guess.
 */
function customerOf(g: ReportRow[]): string {
  const b2b = g.find((r) => isB2B(r.report_brand))?.report_brand
  if (b2b) return b2b
  const phone = g.map((r) => (r.customer_phone ?? '').replace(/\D/g, '').slice(-9)).find((p) => p.length >= 7)
  if (phone) return `tel:${phone}`
  const name = g.map((r) => (r.customer_name ?? '').trim().toLowerCase().replace(/\s+/g, ' ')).find(Boolean)
  return name ? `name:${name}` : `report:${g[0].id}`
}

/**
 * Completed reports → real inspections: one car is one inspection however
 * many reports describe it (see lib/same-car.ts for the rule).
 */
function toInspections(rows: ReportRow[]): Inspection[] {
  const jobs = groupSameCar(
    rows.filter((r) => r.inspection_date),
    (r) => ({ vin: r.vin, plate: r.plate_number, date: r.inspection_date! }),
  )
  return jobs.map((g) => ({
    date: g[0].inspection_date!,
    customer: customerOf(g),
    // A B2B brand sits on top of Premium; any Alpha / Cash & Cars report makes it that account's job.
    // The legacy "comprehensive" tier (retired mid-June) folds into Premium.
    pkg: g.some((r) => r.report_brand === 'cashandcars')
      ? 'cashandcars'
      : g.some((r) => r.report_brand === 'alpha')
        ? 'alpha'
        : g.some((r) => r.package_type === 'supercar')
        ? 'supercar'
        : g.some((r) => r.package_type !== 'standard')
          ? 'premium'
          : 'standard',
  }))
}

/** YYYY-MM of the earliest completed inspection, or null when there are none. */
export async function getFirstActivityMonth(): Promise<string | null> {
  if (IS_DEMO) {
    const dates = (await loadCompletedReports()).map((r) => r.inspection_date).filter((d): d is string => !!d).sort()
    return dates[0]?.slice(0, 7) ?? null
  }
  const supabase = await createClient()
  const { data } = await supabase
    .from('inspection_reports')
    .select('inspection_date')
    .eq('status', 'completed')
    .not('inspection_date', 'is', null)
    .order('inspection_date', { ascending: true })
    .limit(1)
    .maybeSingle()
  return (data?.inspection_date as string | undefined)?.slice(0, 7) ?? null
}

const inRange = (d: string, start: string | null, end: string) => (start === null || d >= start) && d < end

/**
 * Cars inspected (deduped inspections, same rule as Home) with an inspection
 * date in [start, end); start null = all time. Used by the Business pages to
 * work out costs per inspection.
 */
export async function countCarsInspected(start: string | null, end: string): Promise<number> {
  return toInspections(await loadCompletedReports()).filter((i) => inRange(i.date, start, end)).length
}

const EMPTY: Metric ={ value: null, previous: null, spark: Array(8).fill(null) }

const SOURCE_KEYS = ['google', 'tiktok', 'alpha', 'cashandcars', 'meta', 'referral', 'other'] as const

/**
 * Jobs in [start, end) by where the customer came from: bookings by their
 * `customer_source` (migration 024; "direct" folds into Other) plus every B2B
 * job under its account (Alpha, Cash & Cars). Alpha-sourced bookings are skipped — the Alpha job already
 * counts them. Null when nothing carries a source yet (pre-024 / no data), so
 * the card shows "–" instead of zeros.
 */
async function sourceCounts(start: string | null, end: string): Promise<Record<(typeof SOURCE_KEYS)[number], number> | null> {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const inWindow = (d: string | null | undefined) => !!d && d <= today && (start === null || d >= start) && d < end
  type Row = { customer_source?: string | null; inspection_date: string | null; booking_status: string }
  const readBookings = async (): Promise<Row[] | null> => {
    if (IS_DEMO) {
      const { demoBookingsState } = await import('@/lib/bookings-demo')
      return demoBookingsState().bookings
    }
    const supabase = await createClient()
    const { data, error } = await fetchAll<Row>((from, to) => {
      let q = supabase.from('bookings').select('customer_source, inspection_date, booking_status').lte('inspection_date', today).lt('inspection_date', end).order('id')
      if (start) q = q.gte('inspection_date', start)
      return q.range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>
    })
    return error ? null : data // error = migration 024 not applied (no customer_source column)
  }
  const [bookings, alphaJobs] = await Promise.all([
    readBookings(),
    import('@/lib/alpha').then((m) => m.getB2BJobs()).catch(() => []),
  ])
  const counts = Object.fromEntries(SOURCE_KEYS.map((k) => [k, 0])) as Record<(typeof SOURCE_KEYS)[number], number>
  let any = false
  for (const b of bookings ?? []) {
    if (!inWindow(b.inspection_date) || b.booking_status === 'cancelled' || b.booking_status === 'pending_payment') continue
    const src = b.customer_source
    if (!src || isB2B(src)) continue
    counts[(SOURCE_KEYS as readonly string[]).includes(src) ? (src as (typeof SOURCE_KEYS)[number]) : 'other']++
    any = true
  }
  for (const j of alphaJobs) {
    if (!inWindow(j.date)) continue
    counts[j.account]++
    any = true
  }
  return any ? counts : null
}

export async function getHomeOverview(period: Period): Promise<HomeOverview> {
  const [reports, sources] = await Promise.all([loadCompletedReports(), sourceCounts(period.start, period.end)])
  const inspections = toInspections(reports)

  const lastMonth = addMonths(ym(period.end), -1)
  const months: MonthPoint[] = Array.from({ length: 12 }, (_, i) => {
    const v = addMonths(lastMonth, i - 11)
    return { key: ymKey(v), label: MONTHS[v.m - 1].slice(0, 3), customerCars: 0, alphaCars: 0, revenue: null, netProfit: null }
  })
  const byMonth = new Map(months.map((p) => [p.key, p]))
  for (const ins of inspections) {
    const p = byMonth.get(ins.date.slice(0, 7))
    if (!p) continue
    if (isB2B(ins.pkg)) p.alphaCars++
    else p.customerCars++
  }

  const current = inspections.filter((i) => inRange(i.date, period.start, period.end))
  const prev = period.previous
    ? inspections.filter((i) => inRange(i.date, period.previous!.start, period.previous!.end)).length
    : null

  const count = (k: HomePackage) => current.filter((i) => i.pkg === k).length
  const distinct = (list: Inspection[]) => new Set(list.map((i) => i.customer)).size

  const chart: ChartPoint[] = chartBuckets(period).map((b) => {
    const inB = inspections.filter((i) => inRange(i.date, b.start, b.end))
    return { ...b, customerCars: inB.filter((i) => !isB2B(i.pkg)).length, alphaCars: inB.filter((i) => isB2B(i.pkg)).length, revenue: null, netProfit: null }
  })

  return {
    period,
    chart,
    chartUnit: chartUnitOf(period),
    revenue: EMPTY,
    netProfit: EMPTY,
    margin: EMPTY,
    carsInspected: {
      value: current.length,
      previous: prev,
      // Months still to come are gaps, not zeros — Q4 or a whole year mustn't end in a fake drop.
      spark: months.slice(-8).map((p) => (p.key > dubaiTodayIso().slice(0, 7) ? null : p.customerCars + p.alphaCars)),
    },
    months,
    sources: [
      { key: 'google', label: 'Google', customers: sources?.google ?? null },
      { key: 'tiktok', label: 'TikTok', customers: sources?.tiktok ?? null },
      { key: 'alpha', label: 'Alpha / B2B', customers: sources?.alpha ?? null },
      { key: 'cashandcars', label: 'Cash & Cars / B2B', customers: sources?.cashandcars ?? null },
      { key: 'meta', label: 'Meta', customers: sources?.meta ?? null },
      { key: 'referral', label: 'Referral', customers: sources?.referral ?? null },
      { key: 'other', label: 'Other', customers: sources?.other ?? null },
    ],
    packages: [
      { key: 'premium', label: 'Premium', cars: count('premium') },
      // Listed once there is one: the other four are the everyday mix.
      ...(count('supercar') ? [{ key: 'supercar' as const, label: 'Supercar', cars: count('supercar') }] : []),
      { key: 'alpha', label: 'Alpha', cars: count('alpha') },
      { key: 'cashandcars', label: 'Cash & Cars', cars: count('cashandcars') },
      { key: 'standard', label: 'Standard', cars: count('standard') },
    ],
    perCar: { averagePrice: null, marketing: null, payroll: null, running: null, profit: null },
    customers: { total: sources ? Object.values(sources).reduce((a, b) => a + b, 0) : null },
    distinctCustomers: {
      value: distinct(current),
      previous: period.previous ? distinct(inspections.filter((i) => inRange(i.date, period.previous!.start, period.previous!.end))) : null,
      spark: EMPTY.spark,
    },
    lifetime: { customers: distinct(inspections), cars: inspections.length, averagePrice: null, profitPerJob: null },
  }
}
