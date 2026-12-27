import { groupSameCar } from '@/lib/same-car'
import { createClient } from '@/lib/supabase/server'
import { assertRead, fetchAll, isMissingSchema } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { getFirstActivityMonth } from '@/lib/overview'
import { driverOf, fuelDays, fuelRate, priceFor, readTravelLegs, summariseFuel, type FuelDay, type FuelSummary, type JobDay } from '@/lib/fuel'
import { readFuelPrices } from '@/lib/fuel-prices'
import { getTraineeLookup } from '@/lib/payroll'
import { getCloseSnapshots, isFinalized, type CostsSnapshot } from '@/lib/month-close'
import {
  RECURRING_BILLS,
  billOf,
  isAlaanCost,
  categoryGroup,
  type CostCategory,
  FUEL_GRADES,
  normCar,
  type FuelCardSpend,
  type FuelGrade,
  type FuelPrice,
  type InspectorCar,
  type OperatingCost,
} from '@/components/operating-costs/categories'

/**
 * Business → Operating costs server data. The company view is the CEO's and
 * the manager's (RLS is_admin on every table); a person's own costs view reads
 * through lib/payroll.ts getStaffMonth. Spec: EXPANSION_PLAN.md → "Business →
 * Operating costs: designed in Figma" and v456 §3 / §5.
 *
 * Recurrence is expanded here, not stored: a one-off cost counts on its date; a
 * monthly cost counts once in every month from cost_date's month up to and
 * including ends_on's month (forever while ends_on is null). Each month's
 * occurrence lands on cost_date's day of the month (clamped to the month's
 * length), so arbitrary day ranges and month-aligned periods agree.
 *
 * Fuel = the route allowance (lib/fuel.ts): every inspector-day's travel-leg
 * km × their car's AED per km, or 90 km per job on a day with no legs
 * ("estimated"). It is the P&L's single fuel figure. Alaan card spend (and so
 * what's recovered in Payroll) is the CEO's: it's only read when asked for.
 *
 * A finalized month (lib/month-close.ts) is frozen: its inspector-days, Alaan
 * spend and totals come from the close's snapshot, not from today's legs,
 * reports and car rates — everywhere this module reports (P&L, Home, Costs).
 */

// ── Contract consumed by the P&L module ──────────────────────────────────────

export interface OperatingCostTotals {
  /** The route-based fuel allowance (always known now; kept nullable for callers). */
  fuel: number | null
  vehicle: number
  tools: number
  /** software + phone + insurance + admin + other */
  other: number
  /** vehicle + tools + other + fuel. */
  total: number
  /** Each category on its own (the client's categories) — the donut and per-inspection bars split by these. */
  byCategory?: Partial<Record<CostCategory, number>>
}

// ── Date helpers (Asia/Dubai, UTC+4, no DST) ─────────────────────────────────

export function dubaiToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
}

const monthOf = (day: string) => day.slice(0, 7)
const nextMonth = (ym: string) => {
  const y = Number(ym.slice(0, 4))
  const m = Number(ym.slice(5, 7))
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}
const daysIn = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()
const inRange = (d: string, start: string | null, end: string) => (start === null || d >= start) && d < end
const round2 = (n: number) => Math.round(n * 100) / 100
const shiftDay = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const dayBefore = (day: string) => shiftDay(day, -1)
/** Days read either side of a range so same-car groups never split at its edge (lib/payroll.ts loadContext). */
const GROUP_MARGIN_DAYS = 3

/**
 * Dates on which `cost` is charged within [start, end) (start null = all time).
 * A monthly cost is only counted once its day has come (`capDay`, Dubai today
 * by default): "This year" in October counts the charges made so far, and a
 * running month set against the same days of last month compares like with
 * like (rent on the 20th isn't counted on the 8th).
 */
export function occurrences(cost: OperatingCost, start: string | null, end: string, capDay: string = dubaiToday()): string[] {
  if (cost.recurrence === 'one_off') return inRange(cost.cost_date, start, end) ? [cost.cost_date] : []
  const capMonth = monthOf(capDay)
  const out: string[] = []
  const day = Number(cost.cost_date.slice(8, 10))
  const stop = cost.ends_on ? monthOf(cost.ends_on) : null
  const last = stop === null || stop > capMonth ? capMonth : stop
  // Skip straight to the range's first month rather than walking from cost_date.
  let ym = start && monthOf(start) > monthOf(cost.cost_date) ? monthOf(start) : monthOf(cost.cost_date)
  while (`${ym}-01` < end && ym <= last) {
    const d = `${ym}-${String(Math.min(day, daysIn(ym))).padStart(2, '0')}`
    if (inRange(d, start, end) && d <= capDay) out.push(d)
    ym = nextMonth(ym)
  }
  return out
}

function totalsOf(costs: OperatingCost[], start: string | null, end: string, fuel: number): OperatingCostTotals {
  const t = { vehicle: 0, tools: 0, other: 0 }
  const byCategory: Partial<Record<CostCategory, number>> = {}
  const cap = dubaiToday()
  for (const c of costs) {
    const n = occurrences(c, start, end, cap).length
    if (!n) continue
    t[categoryGroup(c.category)] += n * c.amount_aed
    byCategory[c.category] = round2((byCategory[c.category] ?? 0) + n * c.amount_aed)
  }
  const vehicle = round2(t.vehicle)
  const tools = round2(t.tools)
  const other = round2(t.other)
  const f = round2(fuel)
  return { fuel: f, vehicle, tools, other, total: round2(vehicle + tools + other + f), byCategory }
}

// ── Finalized months (lib/month-close.ts) ────────────────────────────────────

type Frozen = Map<string, CostsSnapshot>

/** YYYY-MM-DD bounds of a month. */
const monthBounds = (ym: string) => ({ s: `${ym}-01`, e: `${nextMonth(ym)}-01` })

/**
 * Swap each finalized month's inspector-days for the snapshot's: the fuel line
 * — and every per-inspector km / allowance built on it — stops following later
 * leg edits, reports and car-rate changes. Oldest first, like fuelDays.
 */
function freezeDays(days: FuelDay[], frozen: Frozen, start: string | null, end: string): FuelDay[] {
  if (!frozen.size) return days
  const kept = days.filter((d) => !frozen.has(monthOf(d.date)))
  const snap = [...frozen.values()].flatMap((f) => f.days.filter((d) => inRange(d.date, start, end)))
  return [...kept, ...snap].sort((a, b) => a.date.localeCompare(b.date) || a.inspectorId.localeCompare(b.inspectorId))
}

/**
 * totalsOf with every finalized month the range covers in full taken from its
 * snapshot (range − live month + frozen month). The days are frozen already,
 * and the cost lines are locked, so this normally changes nothing — it makes
 * the totals frozen even if something unlocked moved underneath.
 */
function frozenTotals(costs: OperatingCost[], days: FuelDay[], frozen: Frozen, start: string | null, end: string): OperatingCostTotals {
  const t = totalsOf(costs, start, end, fuelIn(days, start, end))
  for (const [ym, f] of frozen) {
    const { s, e } = monthBounds(ym)
    if ((start !== null && s < start) || e > end) continue
    const live = totalsOf(costs, s, e, fuelIn(days, s, e))
    const snap = f.totals
    t.fuel = round2((t.fuel ?? 0) - (live.fuel ?? 0) + (snap.fuel ?? 0))
    t.vehicle = round2(t.vehicle - live.vehicle + snap.vehicle)
    t.tools = round2(t.tools - live.tools + snap.tools)
    t.other = round2(t.other - live.other + snap.other)
    t.total = round2(t.total - live.total + snap.total)
    const by = { ...t.byCategory }
    for (const k of new Set([...Object.keys(live.byCategory ?? {}), ...Object.keys(snap.byCategory ?? {})]) as Set<CostCategory>) {
      by[k] = round2((by[k] ?? 0) - (live.byCategory?.[k] ?? 0) + (snap.byCategory?.[k] ?? 0))
    }
    t.byCategory = by
  }
  return t
}

// ── Raw reads ────────────────────────────────────────────────────────────────

async function demo() {
  const { demoState } = await import('./operating-costs-demo')
  return demoState()
}

/**
 * A failed read must not render as AED 0 (the P&L would show a fake profit):
 * assertRead throws so the error boundary offers a retry. A missing table only
 * means its migration (025) isn't applied yet — that reads as "nothing recorded".
 */
const check = assertRead

/** Every cost dated before `end` — a monthly cost from long ago can still be live. */
async function readCosts(end: string): Promise<OperatingCost[]> {
  if (IS_DEMO) {
    const s = await demo()
    const name = (id: string | null) => s.inspectors.find((i) => i.id === id)?.full_name ?? (id ? 'Admin' : null)
    return s.costs.filter((c) => c.cost_date < end).map((c) => ({ ...c, created_by_name: name(c.created_by) }))
  }
  const supabase = await createClient()
  type Row = OperatingCost & { creator: { full_name: string } | null }
  const { data, error } = await fetchAll<Row>(
    (from, to) =>
      supabase
        .from('operating_costs')
        .select('*, creator:inspector_profiles!created_by(full_name)')
        .lt('cost_date', end)
        .order('cost_date', { ascending: false })
        .order('id')
        .range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>,
  )
  check('Operating costs', error)
  return data.map(({ creator, ...c }) => ({ ...c, amount_aed: Number(c.amount_aed), created_by_name: creator?.full_name.trim().split(/\s+/)[0] ?? null }))
}

export async function readCars(): Promise<InspectorCar[]> {
  if (IS_DEMO) return (await demo()).cars
  const supabase = await createClient()
  const { data, error } = await supabase.from('inspector_cars').select('*')
  check('Inspector cars', error)
  return ((data as InspectorCar[]) ?? []).map(normCar)
}

/** Alaan petrol per month (CEO-only since 031). */
async function readFuelSpend(start: string | null, end: string): Promise<FuelCardSpend[]> {
  const from = start ? `${monthOf(start)}-01` : null
  if (IS_DEMO) return (await demo()).spend.filter((s) => inRange(s.month, from, end))
  const supabase = await createClient()
  let q = supabase.from('fuel_card_spend').select('id, inspector_id, month, amount_aed').lt('month', end)
  if (from) q = q.gte('month', from)
  const { data, error } = await q
  check('Alaan spend', error)
  return ((data as FuelCardSpend[]) ?? []).map((s) => ({ ...s, amount_aed: Number(s.amount_aed) }))
}

export interface Profile {
  id: string
  full_name: string
  role: string
  status: string
  /** When they joined (ISO); absent in preview mode. */
  created_at?: string
  /** The admin (Khalid, 031) — listed first. */
  is_manager?: boolean | null
}

export async function readProfiles(): Promise<Profile[]> {
  if (IS_DEMO) return (await demo()).inspectors.map((i) => ({ ...i, role: 'inspector', status: 'active', is_manager: i.id === 'demo-k' }))
  const supabase = await createClient()
  const first = await supabase.from('inspector_profiles').select('id, full_name, role, status, created_at, is_manager')
  // Before migration 031 there's no is_manager column — read without it.
  const { data, error } = first.error ? await supabase.from('inspector_profiles').select('id, full_name, role, status, created_at') : first
  check('Team', error)
  return (data as Profile[]) ?? []
}

export interface InspectionRow {
  key: string
  inspector_id: string | null
  date: string
  /**
   * The day this row's car counts as inspected: the earliest customer report of
   * its group (Home's rule, lib/overview.ts) — null when the group is only a
   * trainee's own reports (report_role 'training', 037), never a car on its own.
   */
  carDate: string | null
}

interface Inspections {
  /** One row per report; duplicate reports of the same car share a key. */
  rows: InspectionRow[]
  /** One per car: who drove there and when (lib/fuel.ts driverOf). */
  drives: JobDay[]
}

/**
 * Completed inspections in [start, end), one row per real inspection: duplicate
 * reports of the same car (lib/same-car.ts — the rule Home uses) share a key.
 * Developers' test reports never drive anywhere.
 */
export async function readInspections(start: string | null, end: string, developers: Set<string>): Promise<Inspections> {
  type Raw = { id: string; inspector_id: string | null; vin: string | null; plate_number?: string | null; inspection_date: string; completed_at?: string | null; report_role?: string | null }
  const isTrainee = await getTraineeLookup()
  const toRows = (raw: Raw[]): Inspections => {
    const groups = groupSameCar(raw, (r) => ({ vin: r.vin, plate: r.plate_number, date: r.inspection_date }))
    return {
      rows: groups.flatMap((group) => {
        // Groups come oldest first.
        const carDate = group.find((r) => r.report_role !== 'training')?.inspection_date ?? null
        return group.map((r) => ({ key: group[0].id, inspector_id: r.inspector_id, date: r.inspection_date, carDate }))
      }),
      drives: groups.flatMap((group) => {
        const d = driverOf(
          group.filter((r) => !r.inspector_id || !developers.has(r.inspector_id)),
          isTrainee,
        )
        return d?.inspector_id ? [{ inspectorId: d.inspector_id, date: d.inspection_date }] : []
      }),
    }
  }
  if (IS_DEMO) {
    // The history's reports (with Abdullah's ride-alongs), plus any other completed demo
    // report (the fixture jobs on the board) — the same cars P&L and Payroll count.
    const [s, { demoListReports }] = await Promise.all([demo(), import('./demo')])
    const seen = new Set(s.inspections.map((i) => `${i.inspector_id}|${i.vin}|${i.inspection_date}`))
    const extra = demoListReports()
      .filter((r) => r.status === 'completed' && r.inspection_date && r.inspector_id && !seen.has(`${r.inspector_id}|${r.vin}|${r.inspection_date}`))
      .map((r) => ({ inspector_id: r.inspector_id, vin: r.vin ?? r.id, inspection_date: r.inspection_date! }))
    return toRows(
      [...s.inspections, ...extra]
        .filter((i) => inRange(i.inspection_date, start, end))
        .map((i, n) => ({ id: `demo-${n}`, inspector_id: i.inspector_id, vin: i.vin, inspection_date: i.inspection_date })),
    )
  }
  const supabase = await createClient()
  const read = (cols: string) =>
    fetchAll<Raw>((from, to) => {
      let q = supabase
        .from('inspection_reports')
        .select(cols)
        .eq('status', 'completed')
        .not('inspection_date', 'is', null)
        .lt('inspection_date', end)
        .order('id')
      if (start) q = q.gte('inspection_date', start)
      return q.range(from, to) as unknown as PromiseLike<{ data: Raw[] | null; error: { message: string } | null }>
    })
  const base = 'id, inspector_id, vin, plate_number, inspection_date, completed_at'
  let res = await read(`${base}, report_role`)
  // report_role arrives with migration 037; before it every report is a customer's.
  if (res.error && isMissingSchema(res.error)) res = await read(base)
  check('Inspections', res.error)
  return toRows(res.data)
}

/**
 * Cars inspected in [start, end), on Home's rule (lib/overview.ts): one per
 * same-car group, dated by its first customer report — so a car whose reports
 * straddle a month end counts in one month only, and a trainee's own report
 * never adds a car.
 */
export const carsIn = (rows: InspectionRow[], start: string | null, end: string) =>
  new Set(rows.filter((r) => r.carDate !== null && inRange(r.carDate, start, end)).map((r) => r.key)).size
/** The cars one person filed a report on (a trainee's own training reports included). */
const distinctFiled = (rows: InspectionRow[]) => new Set(rows.map((r) => r.key)).size

// ── Fuel ─────────────────────────────────────────────────────────────────────

interface FuelWorld {
  costs: OperatingCost[]
  cars: InspectorCar[]
  /** Monthly pump prices (051); empty before it. */
  prices: FuelPrice[]
  profiles: Profile[]
  inspections: Inspections
  days: FuelDay[]
  /** Finalized months' snapshots (their days are already in `days`). */
  frozen: Frozen
}

/**
 * Costs, cars, the team, inspections and every inspector-day of fuel in
 * [start, end). Legs are read once the inspections are known when the range is
 * open-ended (all time starts at the first inspection). A finalized month's
 * days are its snapshot's.
 */
async function loadWorld(start: string | null, end: string, opts: { live?: boolean } = {}): Promise<FuelWorld> {
  const profilesP = readProfiles()
  const developersP = profilesP.then((ps) => new Set(ps.filter((p) => p.role === 'developer').map((p) => p.id)))
  // A car's reports can straddle the range's edge (same car = within 2 days). Read a
  // few days either side so the group — and the one drive it makes — is the same
  // whatever range is asked for (Payroll reads the same margin): otherwise the
  // P&L's month and this page's year could each count a 90 km estimate for it.
  const inspectionsP = developersP.then((dev) => readInspections(start === null ? null : shiftDay(start, -GROUP_MARGIN_DAYS), shiftDay(end, GROUP_MARGIN_DAYS), dev))
  const legsFrom = start ?? inspectionsP.then((i) => i.drives.map((d) => d.date).sort()[0] ?? end)
  const [costs, cars, profiles, inspections, legs, frozen, prices] = await Promise.all([
    readCosts(end),
    readCars(),
    profilesP,
    inspectionsP,
    Promise.resolve(legsFrom).then((from) => readTravelLegs({ from, to: dayBefore(end) })),
    opts.live ? Promise.resolve<Frozen>(new Map()) : getCloseSnapshots('costs'),
    readFuelPrices(),
  ])
  // Each day at its own month's rate: the car's average × that month's pump price (lib/fuel.ts).
  const carOf = new Map(cars.map((c) => [c.inspector_id, c]))
  const rates = new Map<string, number>()
  const perKm = (id: string, date: string) => {
    const k = `${id}|${date.slice(0, 7)}`
    let r = rates.get(k)
    if (r === undefined) rates.set(k, (r = fuelRate(carOf.get(id), { ym: date.slice(0, 7), prices }).perKm))
    return r
  }
  const days = fuelDays(
    legs.filter((l) => inRange(l.work_date, start, end)),
    inspections.drives.filter((d) => inRange(d.date, start, end)),
    perKm,
  )
  return { costs, cars, prices, profiles, inspections, days: freezeDays(days, frozen, start, end), frozen }
}

/** Every inspector's business km by day, [from, end). */
export const readBusinessKm = async (from: string, end: string): Promise<FuelDay[]> => (await loadWorld(from, end)).days

const fuelIn = (days: FuelDay[], start: string | null, end: string) => days.reduce((a, d) => (inRange(d.date, start, end) ? a + d.allowance : a), 0)

/** Migration 051 is in (the prices panel can save), even while no price has been typed yet. */
async function fuelPricesTableExists(): Promise<boolean> {
  if (IS_DEMO) return true
  const supabase = await createClient()
  const { error } = await supabase.from('fuel_prices').select('month').limit(1)
  return !error
}

// ── Public reads ─────────────────────────────────────────────────────────────

/** start inclusive YYYY-MM-DD (null = all time), end exclusive. */
export async function getOperatingCostTotals(start: string | null, end: string): Promise<OperatingCostTotals> {
  const w = await loadWorld(start, end)
  return frozenTotals(w.costs, w.days, w.frozen, start, end)
}

/**
 * 12 entries, Jan–Dec of `year`. Monthly costs stop at the current Dubai
 * month (see occurrences), so future months only carry one-offs dated ahead.
 */
export async function getOperatingCostsByMonth(year: number): Promise<{ month: string; totals: OperatingCostTotals }[]> {
  const yearEnd = `${year + 1}-01-01`
  const w = await loadWorld(`${year}-01-01`, yearEnd)
  return Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`
    const { s, e } = monthBounds(month)
    return { month, totals: frozenTotals(w.costs, w.days, w.frozen, s, e) }
  })
}

/** One running cost of a month: the P&L forecast's "Fixed costs". */
export interface FixedCostLine {
  key: string
  label: string
  amount: number
  /** Paid every month (a monthly cost, or one of the regular bills), not a one-off. */
  recurring: boolean
}

/**
 * The costs charged in [start, end), line by line, regular ones first. Salik and
 * parking are left out: they belong to the cost of an inspection.
 */
export async function getFixedCostLines(start: string, end: string): Promise<FixedCostLine[]> {
  const lines = new Map<string, FixedCostLine>()
  for (const c of await readCosts(end)) {
    if (isAlaanCost(c)) continue
    const times = occurrences(c, start, end).length
    if (!times) continue
    const label = c.description.trim() || 'Other'
    const recurring = c.recurrence === 'monthly' || billOf(c) !== null
    const key = `${recurring ? 'r' : 'o'}:${c.category}:${label.toLowerCase()}`
    const line = lines.get(key) ?? { key, label, amount: 0, recurring }
    line.amount = Math.round((line.amount + times * c.amount_aed) * 100) / 100
    lines.set(key, line)
  }
  return [...lines.values()].filter((l) => l.amount !== 0).sort((a, b) => Number(b.recurring) - Number(a.recurring) || b.amount - a.amount)
}

/** YYYY-MM of the first inspection, cost or Alaan entry — the period picker's floor. */
export async function getFirstOperatingMonth(): Promise<string | null> {
  let firstCost: string | undefined
  let firstSpend: string | undefined
  if (IS_DEMO) {
    const s = await demo()
    firstCost = s.costs.map((c) => c.cost_date).sort()[0]
    firstSpend = s.spend.map((x) => x.month).sort()[0]
    const firstInspection = s.inspections.map((i) => i.inspection_date).sort()[0]
    return [firstCost, firstSpend, firstInspection].filter((x): x is string => !!x).sort()[0]?.slice(0, 7) ?? null
  }
  const supabase = await createClient()
  const [{ data: c }, { data: f }, activity] = await Promise.all([
    supabase.from('operating_costs').select('cost_date').order('cost_date').limit(1).maybeSingle(),
    // CEO-only (031): the manager simply gets no row here.
    supabase.from('fuel_card_spend').select('month').order('month').limit(1).maybeSingle(),
    getFirstActivityMonth(),
  ])
  firstCost = (c as { cost_date: string } | null)?.cost_date
  firstSpend = (f as { month: string } | null)?.month
  return [firstCost?.slice(0, 7), firstSpend?.slice(0, 7), activity ?? undefined].filter((x): x is string => !!x).sort()[0] ?? null
}

export interface FuelRow {
  id: string
  name: string
  car: InspectorCar | null
  /** AED per km (the car's, or the default). */
  costPerKm: number
  rateIsDefault: boolean
  inspections: number
  /** Company travel and allowance for the period. */
  fuel: FuelSummary
  /** = fuel.km */
  distanceKm: number
  /** = fuel.allowance */
  fuelCredit: number
  /** Alaan petrol for the period; null when not entered — or not readable (non-CEO). */
  alaan: number | null
  /** max(0, Alaan − allowance); null when there's no Alaan figure to judge. */
  toRecover: number | null
}

export interface LedgerRow {
  cost: OperatingCost
  /** Date shown in the ledger: the latest charge inside the period. */
  date: string
  /** How many times it is charged in the period (monthly costs can be >1). */
  times: number
  amount: number
}

/** One recurring bill (categories.ts RECURRING_BILLS) over the period. */
export interface BillRow {
  name: string
  category: CostCategory
  /** The period's one-off lines for this bill — on the Month view normally one. */
  entries: { id: string; date: string; amount: number }[]
  /** Σ entries; null when nothing was entered. */
  amount: number | null
  /** A monthly recurring cost of the same name already charges it: shown, not typed again. */
  fixed: number | null
  /** The latest figure entered before the period — the input's hint. */
  last: number | null
}

/** One inspector's Alaan Salik & parking over the period (v591); null = nothing entered. */
export interface AlaanExtraRow {
  id: string
  name: string
  salik: number | null
  parking: number | null
}

export interface MonthBar {
  month: string
  totals: OperatingCostTotals
  cars: number
}

/** The inspectors' fuel over a stretch of days, and the cars inspected in it. */
export interface FuelView {
  cars: number
  /** The day each of those cars was inspected. */
  carDates: string[]
  fuel: {
    rows: FuelRow[]
    /** Σ allowance — the P&L's fuel line. */
    credit: number
    km: number
    estimatedKm: number
    /** null when Alaan wasn't read (non-CEO). */
    alaan: number | null
    recover: number | null
    /** Every inspector-day behind it. */
    days: Pick<FuelDay, 'inspectorId' | 'date' | 'km' | 'allowance' | 'estimated'>[]
  }
}

export interface OperatingCostsPage extends FuelView {
  totals: OperatingCostTotals
  perInspection: number | null
  fuelPerInspection: number | null
  /** Asked for with `halves` (a month): 1–15 and 16–month end. Alaan isn't in them — lib/alaan.ts has it per half. */
  halves: { mid: FuelView; h2: FuelView } | null
  ledger: LedgerRow[]
  bills: BillRow[]
  /** Salik & parking per inspector — same people and order as fuel.rows. */
  alaanExtras: AlaanExtraRow[]
  /** The pump prices in force for `month` (the period's last month, never past this one). */
  fuelPrices: FuelPricesView
  months: MonthBar[]
  year: number
}

/** One month's pump prices on the Costs page; `fromMonth` before `month` = carried from an earlier month. */
export interface FuelPricesView {
  /** YYYY-MM */
  month: string
  /** False before migration 051 (no table): the panel isn't shown. */
  available: boolean
  grades: { grade: FuelGrade; label: string; aed: number | null; fromMonth: string | null }[]
}

/** The inspectors' fuel and the cars inspected in [start, end), out of what's loaded. `spend`: the Alaan card spend, when the viewer may see it. */
function fuelView(w: FuelWorld, spend: FuelCardSpend[] | null, start: string | null, end: string, rateMonth: string): FuelView {
  const { cars, profiles, inspections } = w
  const inPeriod = inspections.rows.filter((i) => inRange(i.date, start, end))
  const periodDays = w.days.filter((d) => inRange(d.date, start, end))
  const carBy = new Map(cars.map((c) => [c.inspector_id, c]))
  const rows: FuelRow[] = profiles
    .map((p) => {
      const mine = inPeriod.filter((i) => i.inspector_id === p.id)
      const car = carBy.get(p.id) ?? null
      const rate = fuelRate(car, { ym: rateMonth, prices: w.prices })
      const myDays = periodDays.filter((d) => d.inspectorId === p.id)
      const fuel = summariseFuel(myDays, rate)
      const paid = spend?.filter((s) => s.inspector_id === p.id) ?? []
      const alaan = paid.length ? round2(paid.reduce((a, s) => a + s.amount_aed, 0)) : null
      // Payroll recovers month by month (lib/payroll.ts): each month's Alaan over that month's
      // allowance, and nothing for a month with no Alaan entered. Over a quarter or a year an
      // over-spent month must not be cancelled out by an under-spent one.
      const paidByMonth = new Map<string, number>()
      for (const x of paid) paidByMonth.set(x.month.slice(0, 7), (paidByMonth.get(x.month.slice(0, 7)) ?? 0) + x.amount_aed)
      const toRecover =
        alaan === null
          ? null
          : round2(
              [...paidByMonth].reduce((a, [ym, spent]) => {
                const earned = myDays.filter((d) => d.date.slice(0, 7) === ym).reduce((x, d) => x + d.allowance, 0)
                return a + Math.max(0, spent - earned)
              }, 0),
            )
      return {
        profile: p,
        row: {
          id: p.id,
          name: p.full_name,
          car,
          costPerKm: rate.perKm,
          rateIsDefault: rate.isDefault,
          inspections: distinctFiled(mine),
          fuel,
          distanceKm: fuel.km,
          fuelCredit: fuel.allowance,
          alaan,
          toRecover,
        },
      }
    })
    // Active inspectors, plus anyone (e.g. an admin who inspects) with a car, travel, inspections or card spend.
    .filter(({ profile: p, row: r }) => p.role !== 'developer' && ((p.status === 'active' && p.role === 'inspector') || r.car !== null || r.inspections > 0 || r.distanceKm > 0 || r.alaan !== null))
    // The admin (Khalid) first, then by inspections — the fuel cards and the Daily staff cost tabs follow this order.
    .sort((a, b) => Number(Boolean(b.profile.is_manager)) - Number(Boolean(a.profile.is_manager)) || b.row.inspections - a.row.inspections || a.row.name.localeCompare(b.row.name))
    .map(({ row }) => row)

  // Same rule as the P&L contract: every inspector-day in the period, whoever drove.
  const credit = round2(fuelIn(w.days, start, end))
  const km = Math.round(periodDays.reduce((a, d) => a + d.km, 0) * 10) / 10
  const estimatedKm = Math.round(periodDays.reduce((a, d) => a + (d.estimated ? d.km : 0), 0) * 10) / 10
  const alaan = spend ? round2(rows.reduce((a, r) => a + (r.alaan ?? 0), 0)) : null
  const recover = spend ? round2(rows.reduce((a, r) => a + (r.toRecover ?? 0), 0)) : null
  const carDates = new Map(inspections.rows.filter((r) => r.carDate !== null && inRange(r.carDate, start, end)).map((r) => [r.key, r.carDate!]))
  return {
    cars: carDates.size,
    carDates: [...carDates.values()],
    fuel: { rows, credit, km, estimatedKm, alaan, recover, days: periodDays.map(({ inspectorId, date, km, allowance, estimated }) => ({ inspectorId, date, km, allowance, estimated })) },
  }
}

/**
 * The company view. `alaan`: read the Alaan card spend and the recovery — the
 * CEO only (the table is CEO-only in the database too).
 */
export async function getOperatingCostsPage(range: { start: string | null; end: string; year: number }, opts: { alaan: boolean; halves?: boolean }): Promise<OperatingCostsPage> {
  const { start, end, year } = range
  const yearStart = `${year}-01-01`
  const yearEnd = `${year + 1}-01-01`
  const loadFrom = start === null ? null : [start, yearStart].sort()[0]
  const loadTo = [end, yearEnd].sort()[1]
  const [w, liveSpend] = await Promise.all([loadWorld(loadFrom, loadTo), opts.alaan ? readFuelSpend(start, end) : Promise.resolve(null)])
  const { costs, inspections } = w
  // The month whose rate the cards show: the period's last, never past the current month.
  const rateMonth = [monthOf(dayBefore(end)), dubaiToday().slice(0, 7)].sort()[0]
  // A finalized month's Alaan spend is its snapshot's (locked anyway; frozen like the rest).
  const spend =
    liveSpend && w.frozen.size
      ? [
          ...liveSpend.filter((s) => !w.frozen.has(monthOf(s.month))),
          ...[...w.frozen].flatMap(([ym, f]) => (inRange(`${ym}-01`, start === null ? null : `${monthOf(start)}-01`, end) ? f.fuelSpend : [])),
        ]
      : liveSpend

  const view = fuelView(w, spend, start, end, rateMonth)
  const { rows, credit } = view.fuel

  const totals = frozenTotals(costs, w.days, w.frozen, start, end)
  const carsInspected = view.cars

  // ── Ledger: each cost charged in the period, latest first ──
  const ledger: LedgerRow[] = costs
    .map((c) => {
      const dates = occurrences(c, start, end)
      return { cost: c, date: dates[dates.length - 1] ?? '', times: dates.length, amount: round2(dates.length * c.amount_aed) }
    })
    .filter((l) => l.times > 0)
    .sort((a, b) => b.date.localeCompare(a.date) || b.cost.created_at.localeCompare(a.cost.created_at))

  // ── Recurring bills: their lines are ledger rows above, grouped by bill ──
  const bills: BillRow[] = RECURRING_BILLS.map((b) => {
    const mine = ledger.filter((l) => billOf(l.cost) === b)
    const entries = mine.filter((l) => l.cost.recurrence === 'one_off').map((l) => ({ id: l.cost.id, date: l.date, amount: l.amount }))
    const fixed = mine.filter((l) => l.cost.recurrence === 'monthly')
    const before = costs
      .filter((c) => c.recurrence === 'one_off' && billOf(c) === b && (start === null || c.cost_date < start))
      .sort((x, y) => y.cost_date.localeCompare(x.cost_date))[0]
    return {
      name: b.name,
      category: b.category,
      entries,
      amount: entries.length ? round2(entries.reduce((a, e) => a + e.amount, 0)) : null,
      fixed: fixed.length ? round2(fixed.reduce((a, l) => a + l.amount, 0)) : null,
      last: before?.amount_aed ?? null,
    }
  })

  // ── Alaan Salik & parking: their lines are ledger rows too, one per inspector, kind and month ──
  const extra = (id: string, kind: 'salik' | 'parking') => {
    const mine = ledger.filter((l) => l.cost.category === kind && l.cost.inspector_id === id)
    return mine.length ? round2(mine.reduce((a, l) => a + l.amount, 0)) : null
  }
  const alaanExtras: AlaanExtraRow[] = rows.map((r) => ({ id: r.id, name: r.name, salik: extra(r.id, 'salik'), parking: extra(r.id, 'parking') }))

  // ── Jan–Dec of the chart year ──
  const months: MonthBar[] = Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`
    const { s, e } = monthBounds(month)
    return { month, totals: frozenTotals(costs, w.days, w.frozen, s, e), cars: carsIn(inspections.rows, s, e) }
  })

  const mid = start && `${monthOf(start)}-16`
  return {
    ...view,
    totals,
    halves: opts.halves && mid ? { mid: fuelView(w, null, start, mid, rateMonth), h2: fuelView(w, null, mid, end, rateMonth) } : null,
    perInspection: carsInspected > 0 && totals.total > 0 ? totals.total / carsInspected : null,
    fuelPerInspection: carsInspected > 0 ? credit / carsInspected : null,
    ledger,
    fuelPrices: {
      month: rateMonth,
      available: w.prices.length > 0 || (await fuelPricesTableExists()),
      grades: FUEL_GRADES.map((g) => {
        const p = priceFor(w.prices, rateMonth, g.key)
        return { grade: g.key, label: g.label, aed: p?.aed_per_litre ?? null, fromMonth: p?.month ?? null }
      }),
    },
    bills,
    alaanExtras,
    months,
    year,
  }
}

/**
 * One person's own Salik & parking for a month (YYYY-MM), for their My costs
 * view. Live: the month's salik / parking rows (044 — the person reads their
 * own; before 044 there's no column, which reads as nothing entered).
 */
export async function getAlaanExtrasFor(inspectorId: string, month: string): Promise<{ salik: number | null; parking: number | null }> {
  if (!IS_DEMO) {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('operating_costs')
      .select('category, amount_aed')
      .eq('inspector_id', inspectorId)
      .in('category', ['salik', 'parking'])
      .eq('cost_date', `${month}-01`)
    if (error || !data) return { salik: null, parking: null }
    const sum = (kind: string) => {
      const v = (data as { category: string; amount_aed: number }[]).filter((r) => r.category === kind)
      return v.length ? round2(v.reduce((a, r) => a + Number(r.amount_aed), 0)) : null
    }
    return { salik: sum('salik'), parking: sum('parking') }
  }
  const s = await demo()
  const pick = (kind: 'salik' | 'parking') => {
    const v = s.costs.filter((c) => isAlaanCost(c) && c.category === kind && c.inspector_id === inspectorId && c.cost_date.slice(0, 7) === month)
    return v.length ? round2(v.reduce((a, c) => a + c.amount_aed, 0)) : null
  }
  return { salik: pick('salik'), parking: pick('parking') }
}

/**
 * A month's operating costs as they stand now (YYYY-MM), for Finalize to
 * freeze: the totals P&L shows, every inspector-day behind the fuel line and
 * the Alaan fuel-card spend. Always live — never an earlier snapshot.
 */
export async function captureCostsSnapshot(month: string): Promise<CostsSnapshot> {
  const { s, e } = monthBounds(month)
  const [w, fuelSpend] = await Promise.all([loadWorld(s, e, { live: true }), readFuelSpend(s, e)])
  // A copy: preview-mode rows are live objects an edit would change in place.
  return structuredClone({ totals: totalsOf(w.costs, s, e, fuelIn(w.days, s, e)), days: w.days, fuelSpend })
}

/** The finalized operating-cost months (YYYY-MM) from `from` to `to`, inclusive (lib/month-close.ts). */
export async function getFinalizedCostMonths(from: string, to: string): Promise<Set<string>> {
  const months: string[] = []
  for (let ym = from; ym <= to && months.length < 240; ym = nextMonth(ym)) months.push(ym)
  const flags = await Promise.all(months.map((ym) => isFinalized('costs', ym))) // live: one cached read (lib/month-close.ts)
  return new Set(months.filter((_, i) => flags[i]))
}
