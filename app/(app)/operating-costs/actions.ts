'use server'

import { revalidatePath } from 'next/cache'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser } from '@/lib/auth'
import { isFinalized, setMonthClose } from '@/lib/month-close'
import { captureCostsSnapshot } from '@/lib/operating-costs'
import { syncCloseTasks } from '@/lib/tasks-db'
import { alaanInHalves } from '@/lib/alaan'
import { ALAAN_FIELDS, ALAAN_FROM, alaanOpen, type AlaanField } from '@/lib/alaan-types'
import { dayLabel, dueDay, isMonth, type HalfLine } from '@/lib/marketing-halves'
import { oilPlanError, type OilPlan } from '@/lib/oil-types'
import { CATEGORY_KEYS, isFuelGrade, type AlaanKind, type CostCategory, type FuelGrade, type Recurrence } from '@/components/operating-costs/categories'

export interface CostResult {
  ok: boolean
  error?: string
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const MONTH_START = /^\d{4}-(0[1-9]|1[0-2])-01$/

async function requireAdminSession() {
  const session = await getSessionUser()
  if (!session || session.profile.role !== 'admin') return null
  return session
}

/** Alaan card spend feeds payroll recovery: the CEO's (v456; fuel_card_spend is CEO-only in 031). */
async function requireCeoSession() {
  const session = await getSessionUser()
  if (!session || session.access !== 'ceo') return null
  return session
}

function revalidate() {
  revalidatePath('/operating-costs')
  // Fuel (car settings, Alaan) changes Payroll, My salary and the P&L too — and Home's profit.
  revalidatePath('/payroll', 'layout')
  revalidatePath('/my-salary')
  revalidatePath('/pnl')
  // A job's cost, and the Salik & parking share in Marketing's profit.
  revalidatePath('/marketing', 'layout')
  revalidatePath('/jobs')
  revalidatePath('/dashboard')
}

// ── Month-end close (v591; lib/month-close.ts) ──────────────────────────────
// A finalized month's costs are locked: nothing that changes what it is charged
// may be saved until the CEO reopens it. Live mode has no closes yet (always draft).

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthLabel = (ym: string) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
const nextYm = (ym: string) => {
  const y = Number(ym.slice(0, 4))
  const m = Number(ym.slice(5, 7))
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

/** Months (YYYY-MM) a cost line is charged in: a one-off its own; a monthly one from its start to its stop (or this month). */
function chargedMonths(c: { cost_date: string; recurrence: Recurrence; ends_on: string | null }): string[] {
  const first = c.cost_date.slice(0, 7)
  if (c.recurrence === 'one_off') return [first]
  const now = dubaiToday().slice(0, 7)
  const last = c.ends_on && c.ends_on.slice(0, 7) < now ? c.ends_on.slice(0, 7) : now
  const out: string[] = []
  for (let ym = first; ym <= last && out.length < 240; ym = nextYm(ym)) out.push(ym)
  return out
}

/** "<Month> is finalized — reopen it first." for the first finalized month among `months`, else null. */
async function lockError(months: string[]): Promise<string | null> {
  for (const ym of [...new Set(months)].sort()) if (await isFinalized('costs', ym)) return `${monthLabel(ym)} is finalized — reopen it first.`
  return null
}

/** The database refused a write into a finalized month (046's triggers): the same message as the app's own check. */
function dbLockError(error: { message?: string } | null, months: string[]): string | null {
  if (!error?.message?.includes('MONTH_FINALIZED')) return null
  const first = [...new Set(months)].sort()[0]
  return first ? `${monthLabel(first)} is finalized — reopen it first.` : 'That month is finalized — reopen it first.'
}
/** A database call that needs a migration this database doesn't have yet. */
const needsMigration = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === 'PGRST202' || e.code === 'PGRST204' || e.code === '42883' || e.code === '42703' || /schema cache|does not exist/i.test(e.message ?? ''))

async function demo() {
  const { demoState } = await import('@/lib/operating-costs-demo')
  return demoState()
}

const uid = () => globalThis.crypto.randomUUID()
const money = (v: unknown) => Math.round(Number(v) * 100) / 100

// ── Other operating costs ────────────────────────────────────────────────────

export interface NewCost {
  date: string
  category: CostCategory
  description: string
  recurrence: Recurrence
  amount: number
  /** Recurring bills grid only: the bill's key ("netlify") — one row per bill per month (migration 044). */
  billKey?: string
}

const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

/** The add and edit forms share these rules. */
function validCost(input: NewCost): { error: string } | { cost: { cost_date: string; category: CostCategory; description: string; amount_aed: number; recurrence: Recurrence } } {
  if (typeof input.date !== 'string' || !DAY.test(input.date) || Number.isNaN(Date.parse(input.date))) return { error: 'Pick the date.' }
  // Costs are recorded once incurred; a monthly one starts no later than this month's charge.
  if (input.date > dubaiToday()) return { error: 'The date can’t be in the future.' }
  if (!CATEGORY_KEYS.includes(input.category)) return { error: 'Pick a category.' }
  if (!['one_off', 'monthly'].includes(input.recurrence)) return { error: 'Choose one-off or monthly.' }
  const description = typeof input.description === 'string' ? input.description.trim().slice(0, 140) : ''
  if (!description) return { error: 'Say what it was for.' }
  const amount = money(input.amount)
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) return { error: 'Enter the amount in AED.' }
  return { cost: { cost_date: input.date, category: input.category, description, amount_aed: amount, recurrence: input.recurrence } }
}

export async function addOperatingCost(input: NewCost): Promise<CostResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can add costs.' }
  const v = validCost(input)
  if ('error' in v) return { ok: false, error: v.error }

  const row = { ...v.cost, ends_on: null, created_by: session.id }
  if (IS_DEMO) {
    const locked = await lockError(chargedMonths(row))
    if (locked) return { ok: false, error: locked }
    ;(await demo()).costs.push({ id: uid(), created_at: new Date().toISOString(), ...row })
  } else {
    const supabase = await createClient()
    const billKey = typeof input.billKey === 'string' && /^[a-z0-9 ]{1,40}$/.test(input.billKey) ? input.billKey : null
    const withKey: Record<string, unknown> = billKey ? { ...row, bill_key: billKey } : row
    let { error } = await supabase.from('operating_costs').insert(withKey)
    // Before migration 044 there is no bill_key column: save it without (the grid still works, just not race-proof).
    if (error && billKey && needsMigration(error)) ({ error } = await supabase.from('operating_costs').insert(row))
    if (error) {
      const locked = dbLockError(error, chargedMonths(row))
      if (locked) return { ok: false, error: locked }
      if (error.code === '23505' && error.message.includes('bill')) return { ok: false, error: 'This bill is already entered for that month — refresh.' }
      return { ok: false, error: 'Could not save the cost. Try again.' }
    }
  }
  revalidate()
  return { ok: true }
}

/**
 * Edit a cost line in place (same rules as adding). A monthly cost keeps its
 * stop month; one that would now start after it, or that becomes one-off, is
 * refused / loses the stop (ends_on is monthly-only and ≥ cost_date in the DB).
 * created_by stays the person who added it.
 */
export async function updateOperatingCost(id: string, input: NewCost): Promise<CostResult> {
  if (!(await requireAdminSession())) return { ok: false, error: 'Only admins can change costs.' }
  if (typeof id !== 'string' || !id || id.length > 64) return { ok: false, error: 'Cost not found.' }
  const v = validCost(input)
  if ('error' in v) return { ok: false, error: v.error }
  const c = v.cost

  const endsOnFor = (current: string | null): { error: string } | { ends_on: string | null } => {
    if (c.recurrence !== 'monthly' || current === null) return { ends_on: null }
    if (c.cost_date.slice(0, 7) > current.slice(0, 7)) return { error: 'It was stopped before this date. Pick an earlier date, or delete it and add a new cost.' }
    // ends_on marks the last month; it must not precede cost_date (the start month's own date is fine).
    return { ends_on: current < c.cost_date ? c.cost_date : current }
  }

  if (IS_DEMO) {
    const row = (await demo()).costs.find((x) => x.id === id)
    if (!row) return { ok: false, error: 'Cost not found.' }
    const e = endsOnFor(row.ends_on)
    if ('error' in e) return { ok: false, error: e.error }
    // Both where it was charged and where it would be.
    const locked = await lockError([...chargedMonths(row), ...chargedMonths({ ...c, ends_on: e.ends_on })])
    if (locked) return { ok: false, error: locked }
    Object.assign(row, c, { ends_on: e.ends_on })
  } else {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: 'Cost not found.' }
    const supabase = await createClient()
    const { data: row } = await supabase.from('operating_costs').select('ends_on').eq('id', id).maybeSingle()
    if (!row) return { ok: false, error: 'Cost not found.' }
    const e = endsOnFor((row as { ends_on: string | null }).ends_on)
    if ('error' in e) return { ok: false, error: e.error }
    const { error, count } = await supabase
      .from('operating_costs')
      .update({ ...c, ends_on: e.ends_on }, { count: 'exact' })
      .eq('id', id)
    if (error) return { ok: false, error: dbLockError(error, chargedMonths({ ...c, ends_on: e.ends_on })) ?? 'Could not save the change. Try again.' }
    if (!count) return { ok: false, error: 'Cost not found.' }
  }
  revalidate()
  return { ok: true }
}

export async function deleteOperatingCost(id: string): Promise<CostResult> {
  if (!(await requireAdminSession())) return { ok: false, error: 'Only admins can delete costs.' }
  if (IS_DEMO) {
    const s = await demo()
    const row = s.costs.find((c) => c.id === id)
    const locked = row ? await lockError(chargedMonths(row)) : null
    if (locked) return { ok: false, error: locked }
    s.costs = s.costs.filter((c) => c.id !== id)
  } else {
    const supabase = await createClient()
    const { error } = await supabase.from('operating_costs').delete().eq('id', id)
    if (error) return { ok: false, error: error.message?.includes('MONTH_FINALIZED') ? 'That month is finalized — reopen it first.' : 'Could not delete the cost.' }
  }
  revalidate()
  return { ok: true }
}

/**
 * Stop a monthly cost: `lastMonth` (YYYY-MM-01) is the last month it is charged.
 * Earlier months keep counting, unlike a delete.
 */
export async function stopRecurringCost(id: string, lastMonth: string): Promise<CostResult> {
  if (!(await requireAdminSession())) return { ok: false, error: 'Only admins can change costs.' }
  if (!MONTH_START.test(lastMonth)) return { ok: false, error: 'Pick the last month.' }
  if (IS_DEMO) {
    const row = (await demo()).costs.find((c) => c.id === id)
    if (!row || row.recurrence !== 'monthly') return { ok: false, error: 'Cost not found.' }
    if (lastMonth < row.cost_date.slice(0, 7) + '-01') return { ok: false, error: 'It hasn’t started by then — delete it instead.' }
    // The months it stops being charged in.
    const locked = await lockError(chargedMonths(row).filter((ym) => ym > lastMonth.slice(0, 7)))
    if (locked) return { ok: false, error: locked }
    // ends_on must not precede cost_date (DB constraint); the start month's own date is fine.
    row.ends_on = lastMonth < row.cost_date ? row.cost_date : lastMonth
  } else {
    const supabase = await createClient()
    const { data: row } = await supabase.from('operating_costs').select('cost_date, recurrence').eq('id', id).maybeSingle()
    const r = row as { cost_date: string; recurrence: Recurrence } | null
    if (!r || r.recurrence !== 'monthly') return { ok: false, error: 'Cost not found.' }
    if (lastMonth < r.cost_date.slice(0, 7) + '-01') return { ok: false, error: 'It hasn’t started by then — delete it instead.' }
    const endsOn = lastMonth < r.cost_date ? r.cost_date : lastMonth
    const { error } = await supabase.from('operating_costs').update({ ends_on: endsOn }).eq('id', id)
    if (error) return { ok: false, error: error.message?.includes('MONTH_FINALIZED') ? 'A month it would stop charging is finalized — reopen it first.' : 'Could not stop the cost.' }
  }
  revalidate()
  return { ok: true }
}

// ── Inspector fuel ───────────────────────────────────────────────────────────

export interface CarSettings {
  inspectorId: string
  carLabel: string
  tankCost: number | null
  rangeKm: number | null
  /** The car's real-world average, km per litre (051); with the month's pump price it sets the rate. */
  kmPerLitre?: number | null
  /** The petrol it takes (051). */
  fuelGrade?: FuelGrade | null
  /** YYYY-MM the page was showing: refused while that month is finalized. */
  month?: string
}

/**
 * A car's tank cost and range set that inspector's fuel allowance, so only the
 * CEO and the manager change them — not the inspector (open client question).
 */
export async function saveInspectorCar(input: CarSettings): Promise<CostResult> {
  if (!(await requireAdminSession())) return { ok: false, error: 'Only the office can change car settings.' }
  if (!input.inspectorId) return { ok: false, error: 'Pick an inspector.' }
  if (input.month && /^\d{4}-\d{2}$/.test(input.month)) {
    const locked = await lockError([input.month, dubaiToday().slice(0, 7)])
    if (locked) return { ok: false, error: locked }
  }
  const tank = input.tankCost === null ? null : money(input.tankCost)
  const range = input.rangeKm === null ? null : Math.round(Number(input.rangeKm) * 10) / 10
  if (tank !== null && (!Number.isFinite(tank) || tank <= 0 || tank > 10_000)) return { ok: false, error: 'Enter the full-tank cost in AED.' }
  if (range !== null && (!Number.isFinite(range) || range <= 0 || range > 5_000)) return { ok: false, error: 'Enter the real-world range in km.' }
  const kmpl = input.kmPerLitre == null ? null : Math.round(Number(input.kmPerLitre) * 100) / 100
  if (kmpl !== null && (!Number.isFinite(kmpl) || kmpl <= 0 || kmpl > 60)) return { ok: false, error: 'Enter the car’s average in km per litre (for example 14).' }
  if (input.fuelGrade != null && !isFuelGrade(input.fuelGrade)) return { ok: false, error: 'Pick the fuel the car takes.' }
  const base = { inspector_id: input.inspectorId, car_label: input.carLabel.trim().slice(0, 60) || null, tank_cost_aed: tank, range_km: range }
  const row = { ...base, km_per_litre: kmpl, fuel_grade: input.fuelGrade ?? null }
  if (IS_DEMO) {
    const s = await demo()
    const updated_at = new Date().toISOString()
    s.cars = [...s.cars.filter((c) => c.inspector_id !== input.inspectorId), { ...row, updated_at }]
  } else {
    const supabase = await createClient()
    let { error } = await supabase.from('inspector_cars').upsert(row, { onConflict: 'inspector_id' })
    // Before migration 051 there are no average / grade columns: save the rest.
    if (error && (error.code === 'PGRST204' || error.code === '42703')) {
      if (kmpl !== null) return { ok: false, error: 'The car average needs the database update (051) first.' }
      ;({ error } = await supabase.from('inspector_cars').upsert(base, { onConflict: 'inspector_id' }))
    }
    if (error) return { ok: false, error: dbLockError(error, [dubaiToday().slice(0, 7)]) ?? 'Could not save the car settings.' }
  }
  revalidate()
  return { ok: true }
}

/**
 * One month's pump price for a grade, AED per litre (051) — the UAE Fuel Price
 * Committee's figure. null clears it (the month then carries the latest earlier
 * price). The office (CEO + manager) types it, as with car settings.
 */
export async function saveFuelPrice(month: string, grade: FuelGrade, aed: number | null): Promise<CostResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only the office can change fuel prices.' }
  if (!MONTH_START.test(month) || month.slice(0, 7) > dubaiToday().slice(0, 7)) return { ok: false, error: 'Pick a month that has started.' }
  if (!isFuelGrade(grade)) return { ok: false, error: 'Unknown fuel grade.' }
  const value = aed === null ? null : money(aed)
  if (value !== null && (!Number.isFinite(value) || value <= 0 || value >= 50)) return { ok: false, error: 'Enter the price per litre in AED (for example 4.04).' }
  const locked = await lockError([month.slice(0, 7)])
  if (locked) return { ok: false, error: locked }
  if (IS_DEMO) {
    const { demoFuelPrices } = await import('@/lib/fuel-prices')
    const store = demoFuelPrices()
    store.prices = store.prices.filter((p) => !(p.month === month.slice(0, 7) && p.grade === grade))
    if (value !== null) store.prices.push({ month: month.slice(0, 7), grade, aed_per_litre: value })
  } else {
    const supabase = await createClient()
    const { error } =
      value === null
        ? await supabase.from('fuel_prices').delete().eq('month', month).eq('grade', grade)
        : await supabase.from('fuel_prices').upsert({ month, grade, aed_per_litre: value, updated_by: session.id }, { onConflict: 'month,grade' })
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') return { ok: false, error: 'Fuel prices need the database update (051) first.' }
      return { ok: false, error: dbLockError(error, [month.slice(0, 7)]) ?? 'Could not save the fuel price.' }
    }
  }
  revalidate()
  return { ok: true }
}

/** From ALAAN_FROM on, a month's figure is its two halves added up by the database: never typed whole. */
const BY_HALF = 'Alaan spend is entered for 1–15 and 16 to month end now, on Operating costs.'

/**
 * One inspector's Alaan spend for a half month (054), from the Alaan statement:
 * only the figures passed are written, null = not typed yet. The CEO, or the
 * admin from the To do list; once the half has finished, until the month is
 * finalized. The database adds the halves up for Payroll and the P&L.
 */
export async function saveAlaanHalf(inspectorId: string, ym: string, line: HalfLine, values: Partial<Record<AlaanField, number | null>>): Promise<CostResult> {
  if (!(await requireAdminSession())) return { ok: false, error: 'Only the CEO or Admin enters Alaan spend.' }
  if (typeof inspectorId !== 'string' || !/^[0-9a-f-]{36}$/i.test(inspectorId)) return { ok: false, error: 'Inspector not found.' }
  if (!isMonth(ym) || ym < ALAAN_FROM || (line !== 'ads_1' && line !== 'ads_2')) return { ok: false, error: 'Pick a half month.' }
  if (!alaanOpen(ym, line, dubaiToday())) return { ok: false, error: `This half opens on ${dayLabel(dueDay(ym, line))}.` }
  const row: Record<string, number | null> = {}
  for (const { key } of ALAAN_FIELDS) {
    const v = values?.[key]
    if (v === undefined) continue
    const n = v === null ? null : money(v)
    if (n !== null && (!Number.isFinite(n) || n < 0 || n > 100_000)) return { ok: false, error: 'Enter the amounts in AED.' }
    row[`${key}_aed`] = n
  }
  if (!Object.keys(row).length) return { ok: true }
  const locked = await lockError([ym])
  if (locked) return { ok: false, error: locked }
  const supabase = await createClient()
  const { error } = await supabase
    .from('alaan_half_spend')
    .upsert({ inspector_id: inspectorId, month: `${ym}-01`, half: line === 'ads_1' ? 1 : 2, ...row }, { onConflict: 'inspector_id,month,half' })
  if (error) {
    if (needsMigration(error) || error.code === 'PGRST205' || error.code === '42P01') return { ok: false, error: 'Alaan spend by half month needs the database update (054) first.' }
    return { ok: false, error: dbLockError(error, [ym]) ?? (error.code === '23503' ? 'Inspector not found.' : 'Could not save the Alaan spend. Try again.') }
  }
  revalidate()
  return { ok: true }
}

/**
 * Alaan petrol for one inspector and month; null clears the entry ("Not
 * entered" — nothing is recovered). A saved 0 is a real figure.
 */
export async function saveFuelCardSpend(inspectorId: string, month: string, amount: number | null): Promise<CostResult> {
  if (!(await requireCeoSession())) return { ok: false, error: 'Only the CEO enters Alaan fuel spend.' }
  if (!inspectorId || !MONTH_START.test(month)) return { ok: false, error: 'Pick a month.' }
  const value = amount === null ? null : money(amount)
  if (value !== null && (!Number.isFinite(value) || value < 0 || value > 100_000)) return { ok: false, error: 'Enter the amount in AED.' }
  const locked = await lockError([month.slice(0, 7)])
  if (locked) return { ok: false, error: locked }
  if (await alaanInHalves(month.slice(0, 7))) return { ok: false, error: BY_HALF }
  if (IS_DEMO) {
    const s = await demo()
    s.spend = s.spend.filter((x) => !(x.inspector_id === inspectorId && x.month === month))
    if (value !== null) s.spend.push({ id: uid(), inspector_id: inspectorId, month, amount_aed: value })
  } else {
    const supabase = await createClient()
    const { error } =
      value === null
        ? await supabase.from('fuel_card_spend').delete().eq('inspector_id', inspectorId).eq('month', month)
        : await supabase.from('fuel_card_spend').upsert({ inspector_id: inspectorId, month, amount_aed: value }, { onConflict: 'inspector_id,month' })
    if (error) return { ok: false, error: dbLockError(error, [month.slice(0, 7)]) ?? 'Could not save the Alaan fuel spend.' }
  }
  revalidate()
  return { ok: true }
}

// ── Alaan Salik & parking (v591) ─────────────────────────────────────────────

/**
 * One inspector's Salik or parking total for a month, from the Alaan card
 * statement (CEO or Admin). Saved as that month's cost line (category salik /
 * parking, tagged with the inspector), so P&L and Home count it with the other
 * operating costs; null or 0 removes it. Not a payroll figure.
 * Live: through save_alaan_extra (migration 044) — one row per inspector, kind
 * and month; a finalized month is refused by the database too (046).
 */
export async function saveAlaanExtra(inspectorId: string, month: string, kind: AlaanKind, amount: number | null): Promise<CostResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only the CEO or Admin enters Salik and parking.' }
  if (!inspectorId || inspectorId.length > 64 || !MONTH_START.test(month)) return { ok: false, error: 'Pick a month.' }
  if (kind !== 'salik' && kind !== 'parking') return { ok: false, error: 'Pick Salik or parking.' }
  if (month > dubaiToday()) return { ok: false, error: 'That month hasn’t started yet.' }
  const value = amount === null ? null : money(amount)
  if (value !== null && (!Number.isFinite(value) || value < 0 || value > 100_000)) return { ok: false, error: 'Enter the amount in AED.' }
  const locked = await lockError([month.slice(0, 7)])
  if (locked) return { ok: false, error: locked }
  if (await alaanInHalves(month.slice(0, 7))) return { ok: false, error: BY_HALF }
  if (!IS_DEMO) {
    const supabase = await createClient()
    const { error } = await supabase.rpc('save_alaan_extra', { p_inspector: inspectorId, p_month: month, p_kind: kind, p_amount: value })
    if (error) {
      const locked = dbLockError(error, [month.slice(0, 7)])
      if (locked) return { ok: false, error: locked }
      if (error.message.includes('BAD_INSPECTOR')) return { ok: false, error: 'Inspector not found.' }
      if (error.message.includes('FORBIDDEN')) return { ok: false, error: 'Only the CEO or Admin enters Salik and parking.' }
      if (needsMigration(error)) return { ok: false, error: 'Salik and parking need the database update first (migration 044).' }
      return { ok: false, error: 'Could not save. Try again.' }
    }
    revalidate()
    return { ok: true }
  }

  const s = await demo()
  const name = s.inspectors.find((i) => i.id === inspectorId)?.full_name
  if (!name) return { ok: false, error: 'Inspector not found.' }
  const id = `alaan-${kind}-${inspectorId}-${month.slice(0, 7)}`
  s.costs = s.costs.filter((c) => !(c.category === kind && c.inspector_id === inspectorId && c.cost_date.slice(0, 7) === month.slice(0, 7)))
  if (value) {
    s.costs.push({
      id,
      cost_date: month,
      category: kind,
      description: `Alaan · ${name} · ${kind === 'salik' ? 'Salik' : 'Parking'}`,
      amount_aed: value,
      recurrence: 'one_off',
      ends_on: null,
      created_by: session.id,
      created_at: new Date().toISOString(),
      inspector_id: inspectorId,
    })
  }
  revalidate()
  return { ok: true }
}

// ── Finalize month (v591) ────────────────────────────────────────────────────

/**
 * Finalize (lock) or reopen a month's operating costs — the CEO only. `month`
 * is YYYY-MM. Finalizing freezes the month's figures (fuel days, Alaan spend,
 * totals — lib/operating-costs.ts captureCostsSnapshot) and ticks its "Upload
 * Alaan totals" task; reopening discards the snapshot and un-ticks it.
 */
export async function setCostsMonthFinalized(month: string, finalized: boolean): Promise<CostResult> {
  const session = await requireCeoSession()
  if (!session) return { ok: false, error: 'Only the CEO finalizes or reopens a month.' }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { ok: false, error: 'Pick a month.' }
  if (finalized && month > dubaiToday().slice(0, 7)) return { ok: false, error: 'That month hasn’t started yet.' }
  // Already finalized: keep the first snapshot (a double tap mustn't re-capture).
  const was = await isFinalized('costs', month)
  const snapshot = finalized && !was ? await captureCostsSnapshot(month) : null
  const r = await setMonthClose('costs', month, finalized, session.id, snapshot)
  if (!r.ok) return { ok: false, error: r.error }
  if (was !== finalized) await syncCloseTasks('costs', month, finalized, isFinalized)
  revalidate()
  return { ok: true }
}

// ── Extra distance and oil changes (060) ────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NOT_IN_DEMO: CostResult = { ok: false, error: 'This isn’t part of the preview.' }

/** The CEO's answer to a day over the limit: approved pays the odometer, rejected the limit; null puts it back to waiting. */
export async function decideJourney(id: string, decision: 'approved' | 'rejected' | null): Promise<CostResult> {
  const session = await requireCeoSession()
  if (!session) return { ok: false, error: 'Only the CEO can approve extra distance.' }
  if (IS_DEMO) return NOT_IN_DEMO
  if (!UUID.test(id) || (decision !== null && decision !== 'approved' && decision !== 'rejected')) return { ok: false, error: 'Unknown day.' }
  // The database works out what is paid (trigger work_out_journey); only the server writes journeys.
  const { data, error } = await createServiceClient()
    .from('journeys')
    .update({ decision, decided_by: decision ? session.id : null, decided_at: decision ? new Date().toISOString() : null })
    .eq('id', id)
    .in('status', ['waiting', 'approved', 'rejected'])
    .select('work_date')
  if (error?.message.includes('MONTH_FINALIZED')) return { ok: false, error: 'That month is finalized — reopen it first.' }
  if (error) return { ok: false, error: (console.error('[decideJourney]', error.message), 'Could not save. Try again.') }
  if (!data?.length) return { ok: false, error: 'That day has changed. Reload the page.' }
  revalidate()
  revalidatePath('/my-jobs')
  return { ok: true }
}

async function saveSetting(key: string, value: unknown, by: string): Promise<CostResult> {
  const { error } = await createServiceClient().from('app_settings').upsert({ key, value, updated_by: by, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) return { ok: false, error: (console.error('[saveSetting]', key, error.message), 'Could not save. Try again.') }
  revalidate()
  return { ok: true }
}

/** How far over the Google Maps distance is paid without asking. Journeys already sent keep the limit they were sent with. */
export async function saveDistanceLimit(pct: number): Promise<CostResult> {
  const session = await requireCeoSession()
  if (!session) return { ok: false, error: 'Only the CEO can change this.' }
  if (typeof pct !== 'number' || !Number.isFinite(pct) || pct < 0 || pct > 100) return { ok: false, error: 'Enter a percentage from 0 to 100.' }
  if (IS_DEMO) return NOT_IN_DEMO
  return saveSetting('journey_limit_pct', Math.round(pct * 10) / 10, session.id)
}

export async function saveOilPlan(plan: OilPlan): Promise<CostResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only the office can change this.' }
  const next = { km: Math.round(Number(plan?.km)), months: Math.round(Number(plan?.months)) }
  const problem = oilPlanError(next)
  if (problem) return { ok: false, error: problem }
  if (IS_DEMO) return NOT_IN_DEMO
  return saveSetting('oil_plan', next, session.id)
}

/** An oil change and its line under Vehicle costs, saved together. */
export async function logOilChange(o: { inspectorId: string; date: string; odometer: number; cost: number; note: string }): Promise<CostResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only the office can log an oil change.' }
  if (IS_DEMO) return NOT_IN_DEMO
  if (!UUID.test(o.inspectorId) || !DAY.test(o.date) || !Number.isInteger(o.odometer)) return { ok: false, error: 'Check the date and the odometer reading.' }
  const cost = money(o.cost)
  if (!Number.isFinite(cost) || cost <= 0) return { ok: false, error: 'Enter what it cost in AED.' }
  const supabase = await createClient()
  const { error } = await supabase.rpc('log_oil_change', { p_inspector: o.inspectorId, p_day: o.date, p_odometer: o.odometer, p_cost: cost, p_note: o.note ?? null })
  if (error) {
    if (needsMigration(error)) return { ok: false, error: 'Oil changes need the database update (060) first.' }
    if (error.message.includes('ODOMETER_LOW')) return { ok: false, error: 'The odometer must be above the last change.' }
    if (error.message.includes('BAD_DATE')) return { ok: false, error: 'Pick a date up to today.' }
    return { ok: false, error: dbLockError(error, [o.date.slice(0, 7)]) ?? (console.error('[logOilChange]', error.message), 'Could not save. Try again.') }
  }
  revalidate()
  return { ok: true }
}
