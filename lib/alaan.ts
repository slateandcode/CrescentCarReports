import { cache } from 'react'
import { createClient } from '@/lib/supabase/server'
import { assertRead, isMissingSchema } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { isFinalized } from '@/lib/month-close'
import { carsIn, dubaiToday, readCars, readInspections, readProfiles, type InspectionRow, type Profile } from '@/lib/operating-costs'
import { ALAAN_FROM, halfKey, type AlaanField, type AlaanHalf, type AlaanPerson } from '@/lib/alaan-types'
import { nextMonth, viewDays, type HalfLine } from '@/lib/marketing-halves'

/**
 * Alaan spend by half month (054) — the one place that knows whether a half's
 * Fuel, Salik and Parking are in, and what Salik & parking came to per car.
 * Operating costs, Marketing, Home and the To do lists all ask here.
 *
 * Months before ALAAN_FROM were typed once, for the whole month: they count as
 * recorded, with whatever Salik and parking the month has. So does a month that
 * was finalized — nothing can be typed into it any more.
 */

type Row = Record<`${AlaanField}_aed`, number | null> & { inspector_id: string; month: string; half: 1 | 2 }
const LINES: HalfLine[] = ['ads_1', 'ads_2']
const halfNo = (line: HalfLine): 1 | 2 => (line === 'ads_1' ? 1 : 2)
const n = (v: number | string | null) => (v === null ? null : Number(v))
const dubaiDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date(iso))

/** null: the table isn't there yet (before 054, or preview mode). */
async function readRows(from: string, to: string): Promise<Row[] | null> {
  if (IS_DEMO) return null
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('alaan_half_spend')
    .select('inspector_id, month, half, fuel_aed, salik_aed, parking_aed')
    .gte('month', `${from}-01`)
    .lte('month', `${to}-01`)
  if (error && isMissingSchema(error)) return null
  assertRead('Alaan spend', error)
  return ((data as Row[]) ?? []).map((r) => ({ ...r, fuel_aed: n(r.fuel_aed), salik_aed: n(r.salik_aed), parking_aed: n(r.parking_aed) }))
}

/** Salik + parking recorded for whole months, by YYYY-MM. */
async function readMonthExtras(from: string, to: string): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const put = (day: string, v: number) => out.set(day.slice(0, 7), (out.get(day.slice(0, 7)) ?? 0) + v)
  if (IS_DEMO) {
    const { demoState } = await import('./operating-costs-demo')
    for (const c of demoState().costs) if ((c.category === 'salik' || c.category === 'parking') && c.cost_date.slice(0, 7) >= from && c.cost_date.slice(0, 7) <= to) put(c.cost_date, c.amount_aed)
    return out
  }
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('operating_costs')
    .select('cost_date, amount_aed')
    .in('category', ['salik', 'parking'])
    .gte('cost_date', `${from}-01`)
    .lte('cost_date', `${to}-01`)
  assertRead('Salik & parking', error)
  for (const c of (data as { cost_date: string; amount_aed: number }[]) ?? []) put(c.cost_date, Number(c.amount_aed))
  return out
}

/** Whoever could have spent on an Alaan card in the half: the active team, plus anyone who inspected in it. */
function needed(profiles: Profile[], cars: Set<string>, rows: InspectionRow[], days: { from: string; end: string }): Profile[] {
  const inspected = new Set(rows.filter((r) => r.date >= days.from && r.date < days.end).map((r) => r.inspector_id))
  return profiles
    .filter((p) => {
      if (p.role === 'developer') return false
      if (inspected.has(p.id)) return true
      return p.status === 'active' && (p.role === 'inspector' || cars.has(p.id)) && (!p.created_at || dubaiDay(p.created_at) < days.end)
    })
    .sort((a, b) => Number(Boolean(b.is_manager)) - Number(Boolean(a.is_manager)) || a.full_name.localeCompare(b.full_name))
}

/** Every half from `from` to `to` (YYYY-MM) that has started, oldest first. */
export const getAlaanHalves = cache(async (from: string, to: string): Promise<AlaanHalf[]> => {
  const today = dubaiToday()
  const last = [to, today.slice(0, 7)].sort()[0]
  if (from > last) return []
  const [profiles, cars] = await Promise.all([readProfiles(), readCars()])
  const shift = (day: string, by: number) => new Date(Date.parse(`${day}T12:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10)
  // A few days either side, so the same car's reports never split at the edge (lib/operating-costs.ts).
  const [{ rows: inspections }, typed, monthly] = await Promise.all([
    readInspections(shift(`${from}-01`, -3), shift(`${nextMonth(last)}-01`, 3), new Set(profiles.filter((p) => p.role === 'developer').map((p) => p.id))),
    readRows(from, last),
    readMonthExtras(from, last),
  ])
  const withCar = new Set(cars.map((c) => c.inspector_id))
  const out: AlaanHalf[] = []
  for (let ym = from; ym <= last; ym = nextMonth(ym)) {
    const byHalf = !!typed && ym >= ALAAN_FROM
    const whole = !byHalf || (await isFinalized('costs', ym))
    // A finalized month keeps the figures typed for each half; only a month typed whole is shared out by cars.
    const shared = !byHalf || !typed.some((r) => r.month.slice(0, 7) === ym)
    const monthCars = carsIn(inspections, `${ym}-01`, `${nextMonth(ym)}-01`)
    for (const line of LINES) {
      const days = viewDays(ym, line === 'ads_1' ? 'mid' : 'h2')
      if (days.from > today) continue
      const mine = (typed ?? []).filter((r) => r.month.slice(0, 7) === ym && r.half === halfNo(line))
      const people: AlaanPerson[] = needed(profiles, withCar, inspections, days).map((p) => {
        const r = mine.find((x) => x.inspector_id === p.id)
        return { id: p.id, name: p.full_name, fuel: r?.fuel_aed ?? null, salik: r?.salik_aed ?? null, parking: r?.parking_aed ?? null }
      })
      const sum = (f: (r: Row) => number | null) => Math.round(mine.reduce((a, r) => a + (f(r) ?? 0), 0) * 100) / 100
      const cars = carsIn(inspections, days.from, days.end)
      const fuelIn = whole || people.every((p) => p.fuel !== null)
      const extrasIn = whole || people.every((p) => p.salik !== null && p.parking !== null)
      const perMonth = monthCars ? Math.round((monthly.get(ym) ?? 0) / monthCars) : 0
      const extras = shared ? perMonth * cars : sum((r) => r.salik_aed) + sum((r) => r.parking_aed)
      out.push({
        ym,
        line,
        byHalf,
        people,
        fuelIn,
        extrasIn,
        recorded: fuelIn && extrasIn,
        fuel: sum((r) => r.fuel_aed),
        extras,
        cars,
        extrasPerCar: shared ? perMonth : cars ? Math.round(extras / cars) : 0,
      })
    }
  }
  return out
})

/** Whether `ym`'s Alaan spend is typed in halves here (so its whole-month boxes are closed). */
export const alaanInHalves = async (ym: string) => ym >= ALAAN_FROM && (await readRows(ym, ym)) !== null

export const alaanByHalf = (halves: AlaanHalf[]) => new Map(halves.map((h) => [halfKey(h.ym, h.line), h]))
