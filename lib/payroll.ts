import type { SupabaseClient } from '@supabase/supabase-js'
import { groupSameCar } from '@/lib/same-car'
import { assertRead, fetchAll } from '@/lib/supabase/fetch-all'
import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { getFirstActivityMonth } from '@/lib/overview'
import { driverOf, fuelDays, fuelRate, readTravelLegs, summariseFuel, type FuelDay, type FuelSummary, type JobDay } from '@/lib/fuel'
import { LEG_TYPE_LABELS, dayChain, type TravelLeg } from '@/lib/travel-legs'
import { normCar, type FuelPrice, type InspectorCar } from '@/components/operating-costs/categories'
import { readFuelPrices } from '@/lib/fuel-prices'
import { readSentJourneys, type SentJourney } from '@/lib/journeys'

/**
 * Business → Payroll server data (/payroll CEO, /my-salary everyone who
 * inspects). Spec: EXPANSION_PLAN.md → "Business → Payroll: designed in Figma"
 * and v456 §5 (client mockup payrollRecordsForMonth, v314 / v325 / v343 / v456):
 *
 *   commission     = eligible cars × rate per car (trainees: 0)
 *   gross          = base salary + commission + bonus − deductions
 *   fuel credit    = the month's fuel allowance (lib/fuel.ts: Σ travel-leg km ×
 *                    the car's AED/km; 90 km per job on days without legs)
 *   fuel recovery  = Alaan entered ? max(0, Alaan petrol − fuel credit) : 0
 *                    (a blank Alaan figure is "Not entered" and recovers nothing;
 *                    a saved 0 is a real figure)
 *   net payable    = max(0, gross − fuel recovery)
 *   staff cost     = gross + fuel credit
 *   (No meal allowance: Ronit dropped meal credit on 2026-11-23.)
 *
 * Eligible cars: completed reports grouped into one inspection per car with
 * lib/same-car.ts. In each group the primary inspector is the author of the
 * earliest report whose pay role that month is not 'trainee' (people without
 * pay settings count as inspectors); everyone else on the car — trainees and
 * any second inspector — is shadowing and earns nothing for it. A group
 * belongs to the month of its primary report (else its first report).
 *
 * Settings carry history: the row for a month is the latest one effective on
 * or before it, so a change applies from its month on and past months keep
 * their rate. Every read fails soft on a missing table — before migrations
 * 029 / 034 are applied the pages render with no pay and estimated fuel.
 */

export type PayRole = 'inspector' | 'trainee'

export interface PaySettingRow {
  inspector_id: string
  /** YYYY-MM-01 */
  effective_from: string
  base_salary_aed: number
  commission_rate_aed: number
  pay_role: PayRole
  updated_at?: string
}

export interface PayAdjustmentRow {
  inspector_id: string
  /** YYYY-MM-01 */
  month: string
  bonus_aed: number
  deduction_aed: number
  reason: string | null
}

export interface PayPaymentRow {
  inspector_id: string
  /** YYYY-MM-01 */
  month: string
  /** Net payable when it was marked paid (audit only). */
  net_paid_aed: number | null
  paid_at: string
  paid_by: string | null
  /** The payslip as it stood when marked paid (migration 048); null for older payments. */
  snapshot?: PaySnapshot | null
}

/** Plain figures of a PayLine frozen at "Mark paid" (getPaySnapshot). */
export type PaySnapshot = Record<string, string | number | boolean | null>

export interface PayReportRow {
  id: string
  inspector_id: string | null
  vin: string | null
  plate_number: string | null
  inspection_date: string
  vehicle_year: number | null
  vehicle_make: string | null
  vehicle_model: string | null
  customer_name: string | null
  package_type: string | null
  report_brand: string | null
  inspection_location: string | null
  /** Tie-break for the primary inspector when two reports share a day. */
  completed_at?: string | null
}

interface Person {
  id: string
  full_name: string
  role: string
  status: string
  /** The admin (Khalid, 031) — shown as "Admin" on Payroll. */
  is_manager?: boolean | null
}

export type PackageLabel = 'Premium' | 'Supercar' | 'Standard' | 'Comprehensive' | 'Alpha' | 'Cash & Cars' | 'Other'

export interface PayCar {
  reportId: string
  date: string
  car: string
  customer: string | null
  pkg: PackageLabel
  area: string | null
  /** AED earned for this car; null for a shadow car. */
  commission: number | null
  /** Others who also filed on this car (trainee shadowing). */
  shadowedBy: string[]
  /** For a shadow car: the primary inspector who led it. */
  ledBy: string | null
}

export interface PayLine {
  id: string
  name: string
  payRole: PayRole
  /** The admin (Khalid) — an inspector who also runs the console; labelled "Admin". */
  admin?: boolean
  /** Has pay settings effective this month. */
  configured: boolean
  baseSalary: number
  /** Commission per eligible car (0 for trainees). */
  rate: number
  /** Eligible cars (primary inspector). */
  cars: number
  /** Cars filed as a trainee / second inspector — never paid. */
  shadowCars: number
  commission: number
  bonus: number
  deduction: number
  reason: string | null
  gross: number
  /** Alaan petrol for the month; null when nothing was entered ("Not entered"). */
  alaan: number | null
  /** The month's company travel and fuel allowance (lib/fuel.ts). */
  fuel: FuelSummary
  /** = fuel.allowance. */
  fuelCredit: number
  /** Alaan above the fuel credit; 0 while Alaan isn't entered. */
  fuelRecovery: number
  /**
   * Presentation only: the recovery actually taken off pay — net floors gross −
   * recovery at 0, so it's min(fuelRecovery, max(0, gross)). Show this as "deducted".
   */
  fuelRecovered: number
  net: number
  staffCost: number
  paidAt: string | null
  /** What was recorded when it was marked paid. */
  netPaid: number | null
  /**
   * Paid with a saved payslip (048): the figures above are the ones it was paid
   * on, not today's — a later report, Alaan entry or travel leg doesn't move them.
   */
  frozen: boolean
  /** Net as the month's figures stand now; differs from `net` only on a frozen line that changed since. */
  liveNet: number
}

export interface PayTotals {
  base: number
  commission: number
  /** bonus − deductions */
  adjustments: number
  bonus: number
  gross: number
  cars: number
  km: number
  fuelRecovery: number
  /** Σ line.fuelRecovered — what was actually deducted (each line capped at its gross). */
  fuelRecovered: number
  fuelCredit: number
  staffCost: number
  net: number
  paid: number
  outstanding: number
  people: number
  paidPeople: number
}

export interface PayHistoryRow {
  month: string
  label: string
  totals: PayTotals
}

export interface StaffTab {
  id: string
  name: string
  payRole: PayRole
  admin?: boolean
}

export interface MonthNav {
  /** YYYY-MM */
  month: string
  label: string
  short: string
  min: string
  max: string
  prev: string | null
  next: string | null
  isCurrentMonth: boolean
}

/** One leg of a day's route, ready to show. */
export interface PayDayLeg {
  from: string
  to: string
  type: string
  km: number
  source: TravelLeg['distance_source']
}

/** One day of the daily ledger: jobs, commission and company travel together. */
export interface PayDay {
  /** YYYY-MM-DD */
  date: string
  cars: PayCar[]
  commission: number
  km: number
  /** No travel recorded that day: 90 km per job. */
  estimated: boolean
  allowance: number
  /** Commission + fuel allowance (the day's direct staff cost). */
  variable: number
  /** "Ajman → Al Quoz → Fuel → JVC → Ajman" */
  chain: string
  legs: PayDayLeg[]
  /** The day's odometer entry (My Jobs → Today's journey), when there is one: the Maps distance, both readings, and the km fuel is paid on. */
  mapsKm?: number
  odoStart?: number | null
  odoEnd?: number | null
  paidKm?: number
}

export interface PayMonth {
  line: PayLine
  cars: PayCar[]
  ledger: PayDay[]
}

export interface PayrollPage extends MonthNav {
  staff: StaffTab[]
  lines: PayLine[]
  totals: PayTotals
  /** Payout history for the selected staff tab: everyone on All staff, else that one person (client v325). */
  history: PayHistoryRow[]
  selected: PayMonth | null
}

// ── Month helpers (Asia/Dubai) ───────────────────────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const YM = /^\d{4}-(0[1-9]|1[0-2])$/

export const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
/** The last calendar day of YYYY-MM, as YYYY-MM-DD. */
export const lastDayOf = (ym: string) => `${ym}-${String(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`
export const isYm = (s: unknown): s is string => typeof s === 'string' && YM.test(s)
export const addYm = (ym: string, n: number) => {
  const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
export const monthName = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1]
const shiftDay = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const round2 = (n: number) => Math.round(n * 100) / 100
const monthsBetween = (from: string, to: string) => {
  const out: string[] = []
  for (let m = from; m <= to; m = addYm(m, 1)) out.push(m)
  return out
}

// ── Raw reads ────────────────────────────────────────────────────────────────

type Db = SupabaseClient

/**
 * RLS client by default. A person's own pages ("My salary", their own costs
 * view) ask for the service client: whether they were the primary inspector
 * on a car depends on other people's reports and pay roles, and their car,
 * Alaan figure and paid months sit in admin / CEO-only tables. Only that
 * person's own line ever leaves this module in that mode.
 */
async function db(service = false): Promise<Db> {
  if (service && isServiceConfigured()) return createServiceClient()
  return (await createClient()) as unknown as Db
}

async function demo() {
  return import('./payroll-demo')
}

async function readSettings(c: Db | null): Promise<PaySettingRow[]> {
  if (IS_DEMO || !c) return (await demo()).payrollDemoState().settings
  const { data, error } = await c.from('payroll_settings').select('inspector_id, effective_from, base_salary_aed, commission_rate_aed, pay_role, updated_at')
  assertRead('Pay settings', error)
  return ((data as PaySettingRow[]) ?? []).map((s) => ({ ...s, base_salary_aed: Number(s.base_salary_aed), commission_rate_aed: Number(s.commission_rate_aed) }))
}

async function readAdjustments(c: Db | null, from: string, to: string): Promise<PayAdjustmentRow[]> {
  if (IS_DEMO || !c) return (await demo()).payrollDemoState().adjustments.filter((a) => a.month >= `${from}-01` && a.month <= `${to}-01`)
  const { data, error } = await c.from('payroll_adjustments').select('inspector_id, month, bonus_aed, deduction_aed, reason').gte('month', `${from}-01`).lte('month', `${to}-01`)
  assertRead('Pay adjustments', error)
  return ((data as PayAdjustmentRow[]) ?? []).map((a) => ({ ...a, bonus_aed: Number(a.bonus_aed), deduction_aed: Number(a.deduction_aed) }))
}

async function readPayments(c: Db | null, from: string, to: string): Promise<PayPaymentRow[]> {
  if (IS_DEMO || !c) return (await demo()).payrollDemoState().payments.filter((p) => p.month >= `${from}-01` && p.month <= `${to}-01`)
  const read = (cols: string) => c.from('payroll_payments').select(cols).gte('month', `${from}-01`).lte('month', `${to}-01`)
  const first = await read('inspector_id, month, net_paid_aed, paid_at, paid_by, snapshot')
  // Before migration 048 there's no snapshot column — read without it.
  const { data, error } = first.error && (first.error.code === '42703' || first.error.code === 'PGRST204') ? await read('inspector_id, month, net_paid_aed, paid_at, paid_by') : first
  assertRead('Payroll payments', error)
  return ((data as unknown as PayPaymentRow[] | null) ?? []).map((p) => ({ ...p, net_paid_aed: p.net_paid_aed === null ? null : Number(p.net_paid_aed) }))
}

async function readPeople(c: Db | null): Promise<Person[]> {
  if (IS_DEMO || !c) return (await demo()).payrollDemoPeople()
  const first = await c.from('inspector_profiles').select('id, full_name, role, status, is_manager')
  // Before migration 031 there's no is_manager column — read without it.
  const { data, error } = first.error ? await c.from('inspector_profiles').select('id, full_name, role, status') : first
  assertRead('Team', error)
  return (data as Person[]) ?? []
}

/** Alaan petrol per inspector per month (Operating costs' fuel_card_spend, 025 — CEO-only since 031). */
async function readFuel(c: Db | null, from: string, to: string): Promise<{ inspector_id: string; month: string; amount_aed: number }[]> {
  if (IS_DEMO || !c) return (await demo()).payrollDemoFuel(`${from}-01`, `${to}-01`)
  const { data, error } = await c.from('fuel_card_spend').select('inspector_id, month, amount_aed').gte('month', `${from}-01`).lte('month', `${to}-01`)
  assertRead('Alaan fuel', error)
  return ((data as { inspector_id: string; month: string; amount_aed: number }[]) ?? []).map((s) => ({ ...s, amount_aed: Number(s.amount_aed) }))
}

/** Each inspector's car (025; km per litre + grade since 051) — with the month's price it sets their AED per km. */
async function readCars(c: Db | null): Promise<InspectorCar[]> {
  if (IS_DEMO || !c) return (await demo()).payrollDemoCars()
  // '*': the 051 columns are read when they exist, without breaking before it.
  const { data, error } = await c.from('inspector_cars').select('*')
  assertRead('Inspector cars', error)
  return ((data as InspectorCar[]) ?? []).map(normCar)
}

/** Completed reports in [start, end), YYYY-MM-DD. */
async function readReports(c: Db | null, start: string, end: string): Promise<PayReportRow[]> {
  if (IS_DEMO || !c) return (await demo()).payrollDemoReports(start, end)
  // Paged: PostgREST caps a response at 1000 rows, which would silently drop cars (and commission).
  const { data, error } = await fetchAll<PayReportRow>(
    (from, to) =>
      c
        .from('inspection_reports')
        .select(
          'id, inspector_id, vin, plate_number, inspection_date, completed_at, vehicle_year, vehicle_make, vehicle_model, customer_name, package_type, report_brand, inspection_location',
        )
        .eq('status', 'completed')
        .not('inspection_date', 'is', null)
        .gte('inspection_date', start)
        .lt('inspection_date', end)
        .order('id')
        .range(from, to) as unknown as PromiseLike<{ data: PayReportRow[] | null; error: { message: string } | null }>,
  )
  // A failed page would otherwise undercount commission without a word.
  assertRead('Reports', error)
  return data
}

const firstSettingsMonth = (settings: PaySettingRow[]) => settings.map((s) => s.effective_from.slice(0, 7)).sort()[0] ?? null

/**
 * Is this person a trainee on this day (their pay role then)? Operating costs
 * needs it to know who drove to a car, but payroll_settings is CEO-only (031),
 * so the pay role alone is read with the service role — no salary leaves here.
 */
export async function getTraineeLookup(): Promise<(inspectorId: string, day: string) => boolean> {
  let settings: PaySettingRow[] = []
  if (IS_DEMO) settings = (await demo()).payrollDemoState().settings
  else {
    const c = await db(true)
    const { data, error } = await c.from('payroll_settings').select('inspector_id, effective_from, pay_role')
    // Unreadable (or 029 not applied): nobody is a trainee — every author drives.
    if (!error) settings = (data as PaySettingRow[]) ?? []
  }
  return (id, day) => settingFor(settings, id, day.slice(0, 7))?.pay_role === 'trainee'
}

// ── The rule ─────────────────────────────────────────────────────────────────

interface Context {
  people: Person[]
  settings: PaySettingRow[]
  adjustments: PayAdjustmentRow[]
  payments: PayPaymentRow[]
  fuel: { inspector_id: string; month: string; amount_aed: number }[]
  reports: PayReportRow[]
  cars: InspectorCar[]
  /** The monthly pump prices (051); empty before it. */
  prices: FuelPrice[]
  legs: TravelLeg[]
  /** Journeys sent from My Jobs (060): the odometer behind each day. */
  journeys: SentJourney[]
}

/** The setting in force for `ym`: the latest one effective on or before it. */
function settingFor(settings: PaySettingRow[], id: string, ym: string): PaySettingRow | null {
  let best: PaySettingRow | null = null
  for (const s of settings) {
    if (s.inspector_id !== id || s.effective_from > `${ym}-01`) continue
    if (!best || s.effective_from > best.effective_from) best = s
  }
  return best
}

const vehicle = (r: PayReportRow) => [r.vehicle_year, r.vehicle_make, r.vehicle_model].filter(Boolean).join(' ') || 'Vehicle not entered'
const pkgOf = (r: PayReportRow): PackageLabel =>
  r.report_brand === 'alpha'
    ? 'Alpha'
    : r.report_brand === 'cashandcars'
      ? 'Cash & Cars'
      : r.package_type === 'supercar'
      ? 'Supercar'
      : r.package_type === 'premium'
      ? 'Premium'
      : r.package_type === 'standard'
        ? 'Standard'
        : r.package_type === 'comprehensive'
          ? 'Comprehensive'
          : 'Other'

interface Job {
  ym: string
  primary: PayReportRow | null
  /** Who drove there: the primary, else a trainee who did the car alone. */
  driver: PayReportRow | null
  reports: PayReportRow[]
}

/** One inspection per car, with its primary inspector. */
function jobsOf(ctx: Context): Job[] {
  const isTrainee = (id: string, day: string) => settingFor(ctx.settings, id, day.slice(0, 7))?.pay_role === 'trainee'
  // A developer's test report on a real car must never become the primary.
  const developers = new Set(ctx.people.filter((p) => p.role === 'developer').map((p) => p.id))
  const reports = ctx.reports.filter((r) => !r.inspector_id || !developers.has(r.inspector_id))
  return groupSameCar(reports, (r) => ({ vin: r.vin, plate: r.plate_number, date: r.inspection_date })).map((reports) => {
    // Deterministic: earliest day, then earliest completed, then id — so a same-day tie
    // can't flip the commission between two people on refresh.
    const driver = driverOf(reports, isTrainee)
    const primary = driver && driver.inspector_id && !isTrainee(driver.inspector_id, driver.inspection_date) ? driver : null
    return { ym: (primary ?? reports[0]).inspection_date.slice(0, 7), primary, driver, reports }
  })
}

/** Every inspector-day of company travel in the context (legs, or 90 km per job). */
function fuelIndex(ctx: Context, jobs: Job[]): Map<string, FuelDay[]> {
  const jobDays: JobDay[] = jobs.flatMap((j) => (j.driver?.inspector_id ? [{ inspectorId: j.driver.inspector_id, date: j.driver.inspection_date }] : []))
  const carOf = new Map(ctx.cars.map((c) => [c.inspector_id, c]))
  // Each day at its own month's rate (the pump price changes monthly).
  const rates = new Map<string, number>()
  const perKm = (id: string, date: string) => {
    const k = `${id}|${date.slice(0, 7)}`
    let r = rates.get(k)
    if (r === undefined) rates.set(k, (r = fuelRate(carOf.get(id), { ym: date.slice(0, 7), prices: ctx.prices }).perKm))
    return r
  }
  const out = new Map<string, FuelDay[]>()
  for (const d of fuelDays(ctx.legs, jobDays, perKm)) {
    const k = `${d.inspectorId}|${d.date.slice(0, 7)}`
    out.set(k, [...(out.get(k) ?? []), d])
  }
  return out
}

const order = (a: PayLine, b: PayLine) =>
  Number(a.payRole === 'trainee') - Number(b.payRole === 'trainee') || Number(b.configured) - Number(a.configured) || b.baseSalary - a.baseSalary || a.name.localeCompare(b.name)

/** Everyone on payroll in `ym`, with their cars. */
function monthLines(ctx: Context, jobs: Job[], fuel: Map<string, FuelDay[]>, ym: string): { lines: PayLine[]; cars: Map<string, PayCar[]> } {
  const nameOf = new Map(ctx.people.map((p) => [p.id, p.full_name]))
  // On payroll: anyone with pay settings by this month, plus every active inspector.
  const ids = new Set<string>()
  for (const s of ctx.settings) if (s.effective_from <= `${ym}-01`) ids.add(s.inspector_id)
  for (const p of ctx.people) if (p.role === 'inspector' && p.status === 'active') ids.add(p.id)
  // A suspended member stops drawing pay. Suspension isn't dated, so they leave
  // the running month and later — past months (and any month already paid) stay.
  if (ym >= dubaiToday().slice(0, 7)) {
    for (const p of ctx.people) {
      if (p.status === 'suspended' && !ctx.payments.some((x) => x.inspector_id === p.id && x.month === `${ym}-01`)) ids.delete(p.id)
    }
  }

  const monthJobs = jobs.filter((j) => j.ym === ym)
  const carOf = new Map(ctx.cars.map((c) => [c.inspector_id, c]))
  const cars = new Map<string, PayCar[]>()
  const lines: PayLine[] = []

  for (const id of ids) {
    const setting = settingFor(ctx.settings, id, ym)
    const payRole: PayRole = setting?.pay_role ?? 'inspector'
    const rate = payRole === 'trainee' ? 0 : (setting?.commission_rate_aed ?? 0)
    const mine: PayCar[] = []
    let eligible = 0
    let shadow = 0
    for (const j of monthJobs) {
      const own = j.reports.find((r) => r.inspector_id === id)
      if (!own) continue
      const isPrimary = j.primary?.inspector_id === id
      const others = [...new Set(j.reports.map((r) => r.inspector_id).filter((x): x is string => !!x && x !== id && x !== j.primary?.inspector_id))]
      const r = isPrimary ? j.primary! : own
      if (isPrimary) eligible++
      else shadow++
      mine.push({
        reportId: r.id,
        date: r.inspection_date,
        car: vehicle(r),
        customer: r.customer_name,
        pkg: pkgOf(r),
        area: r.inspection_location,
        commission: isPrimary ? rate : null,
        shadowedBy: isPrimary ? others.map((o) => nameOf.get(o) ?? 'Someone') : [],
        ledBy: isPrimary ? null : j.primary?.inspector_id ? (nameOf.get(j.primary.inspector_id) ?? 'Someone') : null,
      })
    }
    mine.sort((a, b) => b.date.localeCompare(a.date))
    cars.set(id, mine)

    const adj = ctx.adjustments.find((a) => a.inspector_id === id && a.month === `${ym}-01`)
    const bonus = adj?.bonus_aed ?? 0
    const deduction = adj?.deduction_aed ?? 0
    const baseSalary = setting?.base_salary_aed ?? 0
    const commission = round2(eligible * rate)
    const gross = round2(baseSalary + commission + bonus - deduction)
    const spend = ctx.fuel.filter((f) => f.inspector_id === id && f.month === `${ym}-01`)
    const alaan = spend.length ? round2(spend.reduce((a, f) => a + f.amount_aed, 0)) : null
    const fuelSummary = summariseFuel(fuel.get(`${id}|${ym}`) ?? [], fuelRate(carOf.get(id), { ym, prices: ctx.prices }))
    const fuelCredit = fuelSummary.allowance
    // Blank Alaan = "Not entered": nothing to recover yet.
    const fuelRecovery = alaan === null ? 0 : round2(Math.max(0, alaan - fuelCredit))
    const pay = ctx.payments.find((p) => p.inspector_id === id && p.month === `${ym}-01`)
    const net = round2(Math.max(0, gross - fuelRecovery))

    const line: PayLine = {
      id,
      name: nameOf.get(id) ?? 'Former staff',
      payRole,
      admin: Boolean(ctx.people.find((p) => p.id === id)?.is_manager),
      configured: setting !== null,
      baseSalary,
      rate,
      cars: eligible,
      shadowCars: shadow,
      commission,
      bonus,
      deduction,
      reason: adj?.reason ?? null,
      gross,
      alaan,
      fuel: fuelSummary,
      fuelCredit,
      fuelRecovery,
      fuelRecovered: round2(Math.min(fuelRecovery, Math.max(0, gross))),
      net,
      staffCost: round2(gross + fuelCredit),
      paidAt: pay?.paid_at ?? null,
      netPaid: pay ? (pay.net_paid_aed ?? null) : null,
      frozen: false,
      liveNet: net,
    }
    if (pay?.snapshot) {
      freeze(line, pay.snapshot)
      // The cars it was paid on (a report filed later isn't on this payslip).
      const paidCars = typeof pay.snapshot.carIds === 'string' ? new Set(pay.snapshot.carIds.split(',').filter(Boolean)) : null
      if (paidCars) cars.set(id, mine.filter((c) => paidCars.has(c.reportId)))
    }
    lines.push(line)
  }
  return { lines: lines.sort(order), cars }
}

/** The PayLine figures a saved payslip overrides (everything else — name, payment, the fuel detail — stays live). */
const FROZEN_FIELDS = [
  'payRole', 'configured', 'baseSalary', 'rate', 'cars', 'shadowCars', 'commission', 'bonus', 'deduction', 'reason',
  'gross', 'alaan', 'fuelCredit', 'fuelRecovery', 'fuelRecovered', 'net', 'staffCost',
] as const
/** The FuelSummary figures a saved payslip overrides, stored as `fuel.<key>`. */
const FROZEN_FUEL = ['km', 'legKm', 'estimatedKm', 'legDays', 'estimatedDays', 'legs', 'perKm', 'allowance', 'pricePerLitre', 'kmPerLitre'] as const

/** Puts a paid month's saved figures on the line; a field the snapshot lacks (or holds as another type) keeps today's value. */
function freeze(line: PayLine, snap: PaySnapshot) {
  const target = line as unknown as Record<string, unknown>
  const nullable = new Set<string>(['alaan', 'reason'])
  for (const k of FROZEN_FIELDS) {
    const v = snap[k]
    if (v === undefined) continue
    const ok = v === null ? nullable.has(k) : nullable.has(k) ? typeof v === (k === 'alaan' ? 'number' : 'string') : typeof v === typeof target[k]
    if (ok) target[k] = v
  }
  const fuel = { ...line.fuel } as unknown as Record<string, unknown>
  for (const k of FROZEN_FUEL) if (typeof snap[`fuel.${k}`] === 'number') fuel[k] = snap[`fuel.${k}`]
  line.fuel = fuel as unknown as FuelSummary
  line.frozen = true
}

function totalsOf(lines: PayLine[]): PayTotals {
  const sum = (f: (l: PayLine) => number) => round2(lines.reduce((a, l) => a + f(l), 0))
  const net = sum((l) => l.net)
  // Unpaid lines owe their net; a paid line still owes any increase since it was paid.
  const outstanding = round2(lines.reduce((a, l) => a + (l.paidAt ? Math.max(0, l.liveNet - (l.netPaid ?? l.liveNet)) : l.net), 0))
  const paid = round2(lines.reduce((a, l) => a + (l.paidAt ? (l.netPaid ?? l.net) : 0), 0))
  return {
    base: sum((l) => l.baseSalary),
    commission: sum((l) => l.commission),
    adjustments: sum((l) => l.bonus - l.deduction),
    bonus: sum((l) => l.bonus),
    gross: sum((l) => l.gross),
    cars: sum((l) => l.cars),
    km: Math.round(lines.reduce((a, l) => a + l.fuel.km, 0) * 10) / 10,
    fuelRecovery: sum((l) => l.fuelRecovery),
    fuelRecovered: sum((l) => l.fuelRecovered),
    fuelCredit: sum((l) => l.fuelCredit),
    staffCost: sum((l) => l.staffCost),
    net,
    paid,
    outstanding,
    people: lines.filter((l) => l.configured).length,
    paidPeople: lines.filter((l) => l.paidAt).length,
  }
}

/** The daily ledger: every day with a car or travel, oldest first. */
function ledgerOf(cars: PayCar[], days: FuelDay[], journeys: SentJourney[]): PayDay[] {
  const dates = [...new Set([...cars.map((c) => c.date), ...days.map((d) => d.date)])].sort()
  return dates.map((date) => {
    const dayCars = cars.filter((c) => c.date === date)
    const f = days.find((d) => d.date === date)
    const commission = round2(dayCars.reduce((a, c) => a + (c.commission ?? 0), 0))
    const allowance = round2(f?.allowance ?? 0)
    const j = journeys.find((x) => x.date === date)
    return {
      date,
      cars: dayCars,
      commission,
      km: f?.km ?? 0,
      estimated: f?.estimated ?? false,
      allowance,
      variable: round2(commission + allowance),
      chain: f ? dayChain(f.legs) : '',
      legs: (f?.legs ?? []).map((l) => ({ from: l.from_label, to: l.to_label, type: LEG_TYPE_LABELS[l.leg_type] ?? 'Travel', km: l.distance_km, source: l.distance_source })),
      ...(j && { mapsKm: j.mapsKm, odoStart: j.startKm, odoEnd: j.endKm, paidKm: j.paidKm }),
    }
  })
}

/** Everything needed for months from…to (YYYY-MM, inclusive). */
async function loadContext(c: Db | null, from: string, to: string, opts: { settings?: PaySettingRow[]; service?: boolean; inspectorId?: string; travel?: boolean } = {}): Promise<Context> {
  // A car can span a month boundary (reports up to 2 days apart are one job),
  // so read a few days either side and let the grouping decide the month.
  const start = shiftDay(`${from}-01`, -3)
  const end = shiftDay(`${addYm(to, 1)}-01`, 3)
  const [people, settings, adjustments, payments, fuel, reports, cars, legs, prices, journeys] = await Promise.all([
    readPeople(c),
    opts.settings ? Promise.resolve(opts.settings) : readSettings(c),
    readAdjustments(c, from, to),
    readPayments(c, from, to),
    readFuel(c, from, to),
    readReports(c, start, end),
    readCars(c),
    opts.travel === false ? Promise.resolve([]) : readTravelLegs({ from: `${from}-01`, to: shiftDay(`${addYm(to, 1)}-01`, -1), inspectorId: opts.inspectorId, service: opts.service }),
    readFuelPrices(c),
    opts.travel === false ? Promise.resolve([]) : readSentJourneys({ from: `${from}-01`, to: shiftDay(`${addYm(to, 1)}-01`, -1), inspectorId: opts.inspectorId, service: opts.service }),
  ])
  return { people, settings, adjustments, payments, fuel, reports, cars, prices, legs, journeys }
}

/**
 * The same span the Payroll page reads (first pay settings → this month), so a
 * car whose reports chain across a month boundary gets the same primary
 * inspector on the page, the payslip and the amount "Mark paid" records.
 */
async function pageSpanContext(c: Db | null, month: string, opts: { service?: boolean; inspectorId?: string } = {}): Promise<Context> {
  const settings = await readSettings(c)
  const first = firstSettingsMonth(settings)
  return loadContext(c, first && first < month ? first : month, dubaiToday().slice(0, 7), { ...opts, settings })
}

function monthNav(month: string, min: string, max: string): MonthNav {
  return {
    month,
    label: monthLabel(month),
    short: monthName(month),
    min,
    max,
    prev: month > min ? addYm(month, -1) : null,
    next: month < max ? addYm(month, 1) : null,
    isCurrentMonth: month === max,
  }
}

/**
 * The month shown: ?m= when valid and in range, else last month — payroll for
 * a month is run once it has ended (else this month when last month is
 * before the first month with data).
 */
function pickMonth(raw: string | undefined, min: string, max: string): string {
  if (isYm(raw)) return raw < min ? min : raw > max ? max : raw
  const last = addYm(max, -1)
  return last >= min ? last : max
}

/** Floor of the month stepper: the first month with pay settings or an inspection. */
async function floorMonth(settings: PaySettingRow[], service: boolean): Promise<string | null> {
  const first = firstSettingsMonth(settings)
  let activity: string | null = null
  if (IS_DEMO) {
    const { payrollDemoReports } = await demo()
    activity = payrollDemoReports('1970-01-01', '9999-12-31').map((r) => r.inspection_date).sort()[0]?.slice(0, 7) ?? null
  } else if (!service) {
    activity = await getFirstActivityMonth().catch(() => null)
  }
  return [first, activity].filter((x): x is string => !!x).sort()[0] ?? null
}

// ── Public reads ─────────────────────────────────────────────────────────────

/** CEO: the whole Payroll page for ?m= and ?staff=. */
export async function getPayrollPage(sp: { m?: string; staff?: string }): Promise<PayrollPage> {
  const c = IS_DEMO ? null : await db()
  const max = dubaiToday().slice(0, 7)
  const settings = await readSettings(c)
  const min = (await floorMonth(settings, false)) ?? max
  const floor = min > max ? max : min
  const month = pickMonth(sp.m, floor, max)

  const first = firstSettingsMonth(settings)
  const from = first && first < month ? first : month
  const ctx = await loadContext(c, from, max, { settings })
  const jobs = jobsOf(ctx)
  const fuel = fuelIndex(ctx, jobs)
  const { lines, cars } = monthLines(ctx, jobs, fuel, month)
  const sel = sp.staff ? lines.find((l) => l.id === sp.staff) : undefined
  const selCars = sel ? (cars.get(sel.id) ?? []) : []

  // Payout history: every month since the first pay settings, newest first. It
  // follows the staff tab (client v325): one person's months are the ones they
  // were on payroll with something earned or paid.
  const history: PayHistoryRow[] = first
    ? monthsBetween(first, max)
        .reverse()
        .flatMap((m) => {
          const all = m === month ? lines : monthLines(ctx, jobs, fuel, m).lines
          const rows = sel ? all.filter((l) => l.id === sel.id && (l.net > 0 || l.gross !== 0 || l.paidAt)) : all
          return sel && !rows.length ? [] : [{ month: m, label: monthLabel(m), totals: totalsOf(rows) }]
        })
    : []
  return {
    ...monthNav(month, floor, max),
    staff: lines.map((l) => ({ id: l.id, name: l.name, payRole: l.payRole, admin: l.admin })),
    lines,
    totals: totalsOf(lines),
    history,
    selected: sel ? { line: sel, cars: selCars, ledger: ledgerOf(selCars, fuel.get(`${sel.id}|${month}`) ?? [], ctx.journeys.filter((j) => j.inspectorId === sel.id)) } : null,
  }
}

/** One person's month (YYYY-MM); null when they aren't on payroll. */
async function payslip(personId: string, month: string, service: boolean): Promise<(PayMonth & { car: InspectorCar | null }) | null> {
  const c = IS_DEMO ? null : await db(service)
  // A person's own view only needs their own legs (the rest of the team's only for their own lines).
  const ctx = await pageSpanContext(c, month, { service, inspectorId: service ? personId : undefined })
  const jobs = jobsOf(ctx)
  const fuel = fuelIndex(ctx, jobs)
  const { lines, cars } = monthLines(ctx, jobs, fuel, month)
  const line = lines.find((l) => l.id === personId)
  if (!line) return null
  const mine = cars.get(personId) ?? []
  return { line, cars: mine, ledger: ledgerOf(mine, fuel.get(`${personId}|${month}`) ?? [], ctx.journeys.filter((j) => j.inspectorId === personId)), car: ctx.cars.find((x) => x.inspector_id === personId) ?? null }
}

/**
 * Their own salary ("My salary"), read-only. `personId` must be the signed-in
 * user's id — the caller checks it. Shape kept for lib/my-day.ts:
 * `{ ...MonthNav, slip: { line, cars, ledger } | null }`.
 */
export async function getMySalary(personId: string, rawMonth: string | undefined) {
  const service = !IS_DEMO
  const c = IS_DEMO ? null : await db(true)
  const max = dubaiToday().slice(0, 7)
  const settings = (await readSettings(c)).filter((s) => s.inspector_id === personId)
  const min = firstSettingsMonth(settings) ?? max
  const month = pickMonth(rawMonth, min > max ? max : min, max)
  const slip = settings.length ? await payslip(personId, month, service) : null
  return { ...monthNav(month, min > max ? max : min, max), slip }
}

/**
 * One person's month for the Operating costs "own costs" view: their car,
 * fuel and daily ledger, whether or not their pay is set up. `service` for a
 * person reading their own (their RLS can't see the inputs); the CEO and the
 * manager read with their own client. Defaults to this month; goes back 12
 * months (or to their first pay settings).
 */
export async function getStaffMonth(personId: string, rawMonth: string | undefined, opts: { service: boolean }) {
  const service = opts.service && !IS_DEMO
  const c = IS_DEMO ? null : await db(service)
  const max = dubaiToday().slice(0, 7)
  const settings = (await readSettings(c)).filter((s) => s.inspector_id === personId)
  const first = firstSettingsMonth(settings)
  const min = first && first < addYm(max, -12) ? first : addYm(max, -12)
  const month = isYm(rawMonth) ? (rawMonth < min ? min : rawMonth > max ? max : rawMonth) : max
  const data = await payslip(personId, month, service)
  return { nav: monthNav(month, min, max), data }
}

/**
 * Operating costs → Daily staff cost for a quarter, a year or all time: the
 * person's daily ledger for each month in `months` (YYYY-MM, oldest first),
 * joined in date order. Months load in parallel; a month they weren't on the
 * team is skipped. `line` is the latest month's (its car and rate).
 */
export async function getStaffRange(personId: string, months: string[], opts: { service: boolean }) {
  if (!months.length) return null
  const service = opts.service && !IS_DEMO
  const c = IS_DEMO ? null : await db(service)
  // One context for the whole range (the payslip's span: first pay settings → now), its jobs and
  // fuel computed once, then each month read from it — not a full payroll load per month.
  const ctx = await pageSpanContext(c, months[0], { service, inspectorId: service ? personId : undefined })
  const jobs = jobsOf(ctx)
  const fuel = fuelIndex(ctx, jobs)
  const got = months.flatMap((m) => {
    const { lines, cars } = monthLines(ctx, jobs, fuel, m)
    const line = lines.find((l) => l.id === personId)
    return line ? [{ month: m, line, ledger: ledgerOf(cars.get(personId) ?? [], fuel.get(`${personId}|${m}`) ?? [], ctx.journeys.filter((j) => j.inspectorId === personId)) }] : []
  })
  if (!got.length) return null
  return {
    line: got[got.length - 1].line,
    ledger: got.flatMap((s) => s.ledger).sort((a, b) => a.date.localeCompare(b.date)),
    months: got.map((s) => s.month),
  }
}

/** Payslips for the printable page: one person, or everyone on payroll ('all'). */
export async function getPayslips(staff: string, rawMonth: string | undefined, opts: { service?: boolean } = {}) {
  const max = dubaiToday().slice(0, 7)
  const month = isYm(rawMonth) && rawMonth <= max ? rawMonth : addYm(max, -1)
  const c = IS_DEMO ? null : await db(opts.service)
  const ctx = await pageSpanContext(c, month, { service: opts.service, inspectorId: opts.service && staff !== 'all' ? staff : undefined })
  const jobs = jobsOf(ctx)
  const fuel = fuelIndex(ctx, jobs)
  const { lines, cars } = monthLines(ctx, jobs, fuel, month)
  const picked = staff === 'all' ? lines.filter((l) => l.configured) : lines.filter((l) => l.id === staff)
  return { month, label: monthLabel(month), slips: picked.map((line) => {
    const mine = cars.get(line.id) ?? []
    return { line, cars: mine, ledger: ledgerOf(mine, fuel.get(`${line.id}|${month}`) ?? [], ctx.journeys.filter((j) => j.inspectorId === line.id)) }
  }) }
}

/** Net payable for one person and month — what "Mark paid" records. */
export async function getNetPayable(personId: string, month: string): Promise<number | null> {
  const slip = await payslip(personId, month, false)
  return slip ? slip.line.net : null
}

/**
 * The payslip line as it stands now, for "Mark paid" to freeze (migration 048,
 * payroll_payments.snapshot): its plain figures — base, rate, cars, commission,
 * bonus / deduction, gross, Alaan, km, fuel credit / recovery, net —
 * plus the travel figures as `fuel.<key>` and the cars it covers (`carIds`).
 * monthLines puts them back on the line for a paid month (freeze).
 */
export async function getPaySnapshot(personId: string, month: string): Promise<{ net: number; snapshot: PaySnapshot } | null> {
  const slip = await payslip(personId, month, false)
  if (!slip) return null
  const plain = (v: unknown): v is string | number | boolean | null => v === null || ['string', 'number', 'boolean'].includes(typeof v)
  const snapshot: PaySnapshot = { schema: 1, month }
  for (const [k, v] of Object.entries(slip.line)) if (plain(v) && k !== 'frozen' && k !== 'liveNet' && k !== 'paidAt' && k !== 'netPaid') snapshot[k] = v
  for (const [k, v] of Object.entries(slip.line.fuel)) if (plain(v)) snapshot[`fuel.${k}`] = v
  snapshot.carIds = slip.cars.map((c) => c.reportId).join(',')
  return { net: slip.line.net, snapshot }
}

/** The payroll line of the P&L, split the way the client's statement shows it (v329). */
export interface PayParts {
  base: number
  commission: number
  /** bonus − deductions */
  adjustments: number
  /** base + commission + adjustments. */
  total: number
}

/**
 * Payroll cost per month for P&L and Home: gross pay (base + commission +
 * bonus − deductions) for everyone on payroll. Only
 * months from the first pay settings up to the current month are in the map —
 * a month without payroll data is absent (P&L shows "–"). The fuel allowance
 * is left out on purpose: P&L carries it once, as its own Fuel line (the same
 * route allowance, lib/fuel.ts — never Alaan as well). `fromYm` null = from
 * the first payroll month.
 */
export async function getPayrollPartsByMonth(fromYm: string | null, toYm: string): Promise<Map<string, PayParts>> {
  const out = new Map<string, PayParts>()
  // Reads throw on a real failure (P&L shows its retry screen); a missing table reads as no payroll.
  const c = IS_DEMO ? null : await db()
  const settings = await readSettings(c)
  const first = firstSettingsMonth(settings)
  if (!first) return out
  const from = fromYm && fromYm > first ? fromYm : first
  const max = dubaiToday().slice(0, 7)
  const to = toYm < max ? toYm : max
  if (from > to) return out
  const ctx = await loadContext(c, from, to, { settings })
  const jobs = jobsOf(ctx)
  const fuel = fuelIndex(ctx, jobs)
  for (const m of monthsBetween(from, to)) {
    const t = totalsOf(monthLines(ctx, jobs, fuel, m).lines)
    // The running month carries only the salary earned so far (base accrues by
    // day); commission and adjustments are already to-date. Otherwise a
    // week of revenue is set against a whole month of salaries.
    let base = t.base
    if (m === max) {
      const day = Number(dubaiToday().slice(8, 10))
      const days = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate()
      base = round2(t.base * (day / days))
    }
    out.set(m, { base, commission: t.commission, adjustments: t.adjustments, total: round2(base + t.commission + t.adjustments) })
  }
  return out
}

/** One person's pay, as the P&L forecast starts from it. */
export interface ForecastPerson {
  id: string
  name: string
  base: number
  /** AED per car. */
  commission: number
  trainee: boolean
  /** The admin (is_manager). */
  admin: boolean
}

/**
 * The P&L forecast's pay basis: everyone on payroll with their base salary and
 * commission per car in force in `ym`, and the average commission across the
 * people who earn one. Null before any pay settings exist.
 */
export async function getPayrollForecastBasis(ym: string): Promise<{ avgCommission: number; people: ForecastPerson[] } | null> {
  const c = IS_DEMO ? null : await db()
  const [settings, team] = await Promise.all([readSettings(c), readPeople(c)])
  if (!firstSettingsMonth(settings)) return null
  const byId = new Map(team.map((p) => [p.id, p]))
  const ids = new Set<string>()
  for (const s of settings) if (s.effective_from <= `${ym}-01`) ids.add(s.inspector_id)
  for (const p of team) if (p.role === 'inspector' && p.status === 'active') ids.add(p.id)
  const people: ForecastPerson[] = []
  const rates: number[] = []
  for (const id of ids) {
    const p = byId.get(id)
    if (p?.status === 'suspended') continue
    const s = settingFor(settings, id, ym)
    const trainee = s?.pay_role === 'trainee'
    if (s && !trainee) rates.push(s.commission_rate_aed)
    people.push({ id, name: p?.full_name ?? 'Inspector', base: round2(s?.base_salary_aed ?? 0), commission: trainee ? 0 : round2(s?.commission_rate_aed ?? 0), trainee, admin: !!p?.is_manager })
  }
  return { avgCommission: rates.length ? round2(rates.reduce((a, b) => a + b, 0) / rates.length) : 0, people }
}

/** One inspected car as Payroll counts it: who led it, and what that person earned for it. */
export interface LedCar {
  /** The lead's report. */
  reportId: string
  /** Every report on the car (a trainee's, a second inspector's). */
  reportIds: string[]
  /** YYYY-MM-DD, the lead's inspection day. */
  date: string
  /** The primary inspector, else the trainee who did it alone; null when nobody is on the report. */
  inspectorId: string | null
  /** The commission on this car: a paid month's cars add up to the commission that was paid. */
  commission: number
  /** Others who also filed on it. */
  riderIds: string[]
  pkg: PackageLabel
  brand: string | null
  car: string
  customer: string | null
  area: string | null
  completedAt: string | null
}

/**
 * Every inspected car of the months from…to (YYYY-MM, inclusive) with the
 * commission Payroll pays for it, plus the days driven (lib/fuel.ts) — what the
 * Jobs page and Operating costs split per car, so neither works out its own.
 *
 * Pay settings are the CEO's only, so this reads with the service role: call it
 * from admin pages, and never send a commission to the manager's screen on a
 * single car. No salary leaves here. `travel: false` skips the routes.
 */
export async function getLedCars(from: string, to: string, opts: { travel?: boolean } = {}) {
  const c = IS_DEMO ? null : await db(true)
  const ctx = await loadContext(c, from, to, { service: !IS_DEMO, travel: opts.travel })
  const jobs = jobsOf(ctx)
  const fuel = opts.travel === false ? new Map<string, FuelDay[]>() : fuelIndex(ctx, jobs)
  const earned = new Map<string, number>()
  for (const m of monthsBetween(from, to)) {
    const { lines, cars } = monthLines(ctx, jobs, new Map(), m)
    for (const l of lines) {
      const led = (cars.get(l.id) ?? []).filter((x) => x.commission !== null)
      for (const x of led) earned.set(x.reportId, l.commission / led.length)
    }
  }
  const carOf = new Map(ctx.cars.map((x) => [x.inspector_id, x]))
  const cars: LedCar[] = jobs
    .filter((j) => j.ym >= from && j.ym <= to)
    .map((j) => {
      const r = j.driver ?? j.reports[0]
      return {
        reportId: r.id,
        reportIds: j.reports.map((x) => x.id),
        date: r.inspection_date,
        inspectorId: r.inspector_id,
        commission: j.primary ? (earned.get(j.primary.id) ?? 0) : 0,
        riderIds: [...new Set(j.reports.map((x) => x.inspector_id).filter((x): x is string => !!x && x !== r.inspector_id))],
        pkg: pkgOf(r),
        brand: r.report_brand,
        car: vehicle(r),
        customer: r.customer_name,
        area: r.inspection_location,
        completedAt: r.completed_at ?? null,
      }
    })
  return {
    cars,
    days: [...fuel.values()].flat(),
    names: new Map(ctx.people.map((p) => [p.id, p.full_name])),
    /** Commission one more car would earn `id` in month `ym` (an upcoming job's estimate). */
    rateOf: (id: string, ym: string) => {
      const s = settingFor(ctx.settings, id, ym)
      return !s || s.pay_role === 'trainee' ? 0 : s.commission_rate_aed
    },
    perKmOf: (id: string | null, ym: string) => fuelRate(id ? carOf.get(id) : null, { ym, prices: ctx.prices }).perKm,
  }
}

/** Payroll total per month (gross pay) — see getPayrollPartsByMonth. */
export async function getPayrollTotalsByMonth(fromYm: string | null, toYm: string): Promise<Map<string, number>> {
  const parts = await getPayrollPartsByMonth(fromYm, toYm)
  return new Map([...parts].map(([m, p]) => [m, p.total]))
}

/** Share of month `m` that falls inside [start, end) — by day; the running month only up to today. */
function monthShare(m: string, start: string | null, end: string): number {
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000
  const tomorrow = shiftDay(dubaiToday(), 1)
  const from = `${m}-01`
  const monthEnd = `${addYm(m, 1)}-01`
  const coverEnd = monthEnd < tomorrow ? monthEnd : tomorrow
  const lo = start !== null && start > from ? start : from
  const hi = end < coverEnd ? end : coverEnd
  if (hi <= lo) return 0
  return (day(hi) - day(lo)) / (day(coverEnd) - day(from))
}

/**
 * Payroll inside [start, end) (YYYY-MM-DD); null when no month in it has payroll.
 * A month only partly inside the window counts pro rata by day, so a running
 * month ("1–8 Oct") is set against the same days of the month before ("1–8 Sep"),
 * not a whole month of salaries. The running month's figure already covers only
 * the days so far, so it's spread over those days.
 */
export function payrollIn(map: Map<string, number>, start: string | null, end: string): number | null {
  let total: number | null = null
  for (const [m, v] of map) {
    const share = monthShare(m, start, end)
    if (share <= 0) continue
    total = round2((total ?? 0) + v * share)
  }
  return total
}

/** payrollIn, part by part. */
export function payrollPartsIn(map: Map<string, PayParts>, start: string | null, end: string): PayParts | null {
  let out: PayParts | null = null
  for (const [m, p] of map) {
    const share = monthShare(m, start, end)
    if (share <= 0) continue
    out ??= { base: 0, commission: 0, adjustments: 0, total: 0 }
    out.base = round2(out.base + p.base * share)
    out.commission = round2(out.commission + p.commission * share)
    out.adjustments = round2(out.adjustments + p.adjustments * share)
    out.total = round2(out.total + p.total * share)
  }
  return out
}
