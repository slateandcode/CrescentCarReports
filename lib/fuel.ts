import { IS_DEMO } from '@/lib/env'
import { firstLegDate, getTravelLegs, type TravelLeg } from '@/lib/travel-legs'
import { readRouteLegs } from '@/lib/auto-routes'
import { paidLegs, readSentJourneys } from '@/lib/journeys'
import { POLICY } from '@/lib/scheduling'
import type { FuelGrade, FuelPrice, InspectorCar } from '@/components/operating-costs/categories'

/**
 * Fuel from travel legs (client mockup v315 / v456). The ONE place the fuel
 * allowance is worked out, so Payroll, My salary, Operating costs and the P&L
 * always agree:
 *
 *   AED per km       = that month's pump price for the car's grade ÷ the car's
 *                      km per litre (fuel_prices + inspector_cars, 051) — the
 *                      latest earlier month's price when the month has none;
 *                      else the full-tank cost ÷ its real-world range (025);
 *                      else AED 0.40. Per DAY: each day uses its own month's rate
 *   km per day       = the day's journey once it was sent (lib/journeys.ts: the
 *                      odometer, or Maps + 10% when it was over that and not
 *                      approved). Otherwise Σ that inspector's travel legs that
 *                      day: worked out from the day's jobs (lib/auto-routes.ts,
 *                      home → jobs → home), or recorded by an earlier version (a
 *                      started trip, the report's old Travel questions). A day with completed jobs and no legs (an
 *                      older one, or a place we can't locate) counts 90 km per
 *                      job, flagged "estimated", up to the end of 2026; from
 *                      2027 such a day earns no fuel (NO_ESTIMATE_FROM)
 *   fuel allowance   = km × AED per km
 *
 * The estimate is per inspector-day, so a month that has no legs at all (before
 * travel was recorded) falls back entirely to 90 km per job, and a
 * month that switched over half-way mixes the two without double counting.
 * A "job" for the estimate is a car the person drove to: one they led, or did
 * alone.
 *
 * Trainees on training inspections (client mockup v338 / v456): the trainee
 * drives their OWN car to the session's job, so they have their own legs on it
 * (legs are per person per job). So:
 *   • a trainee-day WITH recorded legs counts those legs, exactly like any
 *     inspector — their allowance covers that fuel, and Alaan recovery only
 *     takes what's above it;
 *   • a trainee-day with NO legs falls back to the estimate, where a car they
 *     shadowed (someone else led it) adds nothing — "rides along", 0 km — and
 *     a car they did alone still counts 90 km.
 * Legs are never inferred for a trainee: without them the old rule stands.
 */

export const FALLBACK_KM_PER_JOB = 90
/**
 * From this day there is no estimated km: a day with no route recorded earns no
 * fuel (client brief, Dec 2026). Earlier days keep the 90 km per job their pay
 * and costs were worked out on.
 */
export const NO_ESTIMATE_FROM = '2027-01-01'
export const DEFAULT_AED_PER_KM = POLICY.fuelAedPerKm

const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100

export interface FuelRate {
  /** AED per km. */
  perKm: number
  /** True when no car (or no tank / range / average) is set and the default applies. */
  isDefault: boolean
  carLabel: string | null
  /** How the rate was set: the month's pump price ÷ km per litre, the tank ÷ range, or the default. */
  basis: 'price' | 'tank' | 'default'
  /** 'price' only: AED per litre used, its grade, and the month it was published for (YYYY-MM). */
  pricePerLitre: number | null
  grade: FuelGrade | null
  priceMonth: string | null
  kmPerLitre: number | null
}

/**
 * The pump price for `grade` in force in `ym`: that month's, else the latest
 * earlier month's (prices are published monthly; a month not typed in yet
 * carries the last one). Null when no price on or before `ym` exists.
 */
export function priceFor(prices: readonly FuelPrice[] | undefined, ym: string, grade: FuelGrade): FuelPrice | null {
  let best: FuelPrice | null = null
  for (const p of prices ?? []) if (p.grade === grade && p.month <= ym && (!best || p.month > best.month)) best = p
  return best
}

/**
 * The car's AED per km in month `ym` (YYYY-MM). With a km-per-litre average and
 * a price for its grade: price ÷ km per litre. Otherwise the tank ÷ range, then
 * the AED 0.40 default. Without `ym`/`prices` only the last two apply.
 */
export function fuelRate(car: InspectorCar | null | undefined, opts: { ym?: string; prices?: readonly FuelPrice[] } = {}): FuelRate {
  const label = car?.car_label ?? null
  const kmpl = car?.km_per_litre ?? null
  const grade: FuelGrade = car?.fuel_grade ?? 'special95'
  if (kmpl && kmpl > 0 && opts.ym) {
    const price = priceFor(opts.prices, opts.ym, grade)
    if (price) return { perKm: price.aed_per_litre / kmpl, isDefault: false, carLabel: label, basis: 'price', pricePerLitre: price.aed_per_litre, grade, priceMonth: price.month, kmPerLitre: kmpl }
  }
  const none = { pricePerLitre: null, grade: kmpl ? grade : null, priceMonth: null, kmPerLitre: kmpl }
  const tank = car?.tank_cost_aed ?? null
  const range = car?.range_km ?? null
  if (tank && range && tank > 0 && range > 0) return { perKm: tank / range, isDefault: false, carLabel: label, basis: 'tank', ...none }
  return { perKm: DEFAULT_AED_PER_KM, isDefault: true, carLabel: label, basis: 'default', ...none }
}

/** A day an inspector drove to a job (one per car they led or did alone). */
export interface JobDay {
  inspectorId: string
  date: string
}

/** One inspector-day of company travel. */
export interface FuelDay {
  inspectorId: string
  /** YYYY-MM-DD */
  date: string
  /** The day's legs in order (empty on an estimated day). */
  legs: TravelLeg[]
  /** Jobs the estimate is based on. */
  jobs: number
  km: number
  /** No legs recorded: km = jobs × 90. */
  estimated: boolean
  /** km × AED per km, unrounded (sum first, round at the end). */
  allowance: number
}

/**
 * Every inspector-day with legs or jobs, oldest first. `legs` and `jobs` must
 * already be limited to the range wanted; `perKmOf` gives a person's rate on a
 * day (the month's pump price moves it).
 * Recorded legs always win for their person-day — including a trainee's own
 * legs to a training inspection; `jobs` (one per car driven, see driverOf)
 * only fills days with no legs, which is where a shadowing trainee rides along.
 */
export function fuelDays(legs: TravelLeg[], jobs: JobDay[], perKmOf: (inspectorId: string, date: string) => number): FuelDay[] {
  const byDay = new Map<string, { legs: TravelLeg[]; jobs: number }>()
  const slot = (id: string, date: string) => {
    const k = `${id}|${date}`
    let s = byDay.get(k)
    if (!s) byDay.set(k, (s = { legs: [], jobs: 0 }))
    return s
  }
  for (const l of legs) slot(l.inspector_id, l.work_date).legs.push(l)
  for (const j of jobs) slot(j.inspectorId, j.date).jobs++

  const out: FuelDay[] = []
  for (const [k, s] of byDay) {
    const [inspectorId, date] = k.split('|')
    const estimated = s.legs.length === 0
    if (estimated && date >= NO_ESTIMATE_FROM) continue
    const km = estimated ? s.jobs * FALLBACK_KM_PER_JOB : round1(s.legs.reduce((a, l) => a + Math.max(0, l.distance_km), 0))
    out.push({
      inspectorId,
      date,
      legs: [...s.legs].sort((a, b) => a.seq - b.seq),
      jobs: s.jobs,
      km,
      estimated,
      allowance: km * perKmOf(inspectorId, date),
    })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.inspectorId.localeCompare(b.inspectorId))
}

export interface FuelSummary {
  /** All company km (recorded + estimated). */
  km: number
  /** Km from recorded travel legs. */
  legKm: number
  /** Km estimated at 90 per job on days without legs. */
  estimatedKm: number
  legDays: number
  estimatedDays: number
  legs: number
  /** The rate in force (the month's, for a month; the latest month's over a longer range). */
  perKm: number
  rateIsDefault: boolean
  carLabel: string | null
  /** How the rate was set (FuelRate.basis) and its parts, for the "per km" note. */
  rateBasis: FuelRate['basis']
  pricePerLitre: number | null
  grade: FuelGrade | null
  kmPerLitre: number | null
  /** km × AED per km, AED (each day at its own month's rate). */
  allowance: number
}

export function summariseFuel(days: FuelDay[], rate: FuelRate): FuelSummary {
  let legKm = 0
  let estimatedKm = 0
  let allowance = 0
  let legDays = 0
  let estimatedDays = 0
  let legs = 0
  for (const d of days) {
    allowance += d.allowance
    legs += d.legs.length
    if (d.estimated) {
      estimatedKm += d.km
      if (d.km > 0) estimatedDays++
    } else {
      legKm += d.km
      legDays++
    }
  }
  return {
    km: round1(legKm + estimatedKm),
    legKm: round1(legKm),
    estimatedKm: round1(estimatedKm),
    legDays,
    estimatedDays,
    legs,
    perKm: rate.perKm,
    rateIsDefault: rate.isDefault,
    carLabel: rate.carLabel,
    rateBasis: rate.basis,
    pricePerLitre: rate.pricePerLitre,
    grade: rate.grade,
    kmPerLitre: rate.kmPerLitre,
    allowance: round2(allowance),
  }
}

// ── Reads ────────────────────────────────────────────────────────────────────

const monthStarts = (from: string, to: string) => {
  const out: string[] = []
  let y = Number(from.slice(0, 4))
  let m = Number(from.slice(5, 7))
  const endKey = to.slice(0, 7)
  for (;;) {
    const key = `${y}-${String(m).padStart(2, '0')}`
    if (key > endKey) break
    out.push(key)
    if (++m === 13) {
      m = 1
      y++
    }
  }
  return out
}
const lastDay = (ym: string) => `${ym}-${String(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`

/**
 * Travel legs dated [from, to] (YYYY-MM-DD, both inclusive). Read a month at a
 * time: each read is capped (lib/travel-legs.ts), and a year of legs for the
 * whole team would pass the cap. Before migration 034 there are no legs, so
 * every day with jobs is estimated. `service` reads with the service role — only
 * for a person's OWN figures (My salary, their own costs view).
 *
 * Preview: the demo jobs' legs (lib/travel-legs.ts), plus legs for the
 * synthetic payroll inspections (lib/operating-costs-demo.ts) on days those
 * don't cover — except the oldest demo month, which stays "estimated".
 */
export async function readTravelLegs(opts: { from: string; to: string; inspectorId?: string; service?: boolean }): Promise<TravelLeg[]> {
  const [recorded, journeys] = await Promise.all([readRecordedLegs(opts), readSentJourneys(opts)])
  if (IS_DEMO) return recorded
  const legs = [...recorded, ...(await readRouteLegs(opts, recorded))]
  if (!journeys.length) return legs
  // A sent journey is the whole day: nothing else counted beside it.
  const sent = new Set(journeys.map((j) => `${j.inspectorId}|${j.date}`))
  return [...legs.filter((l) => !sent.has(`${l.inspector_id}|${l.work_date}`)), ...journeys.flatMap(paidLegs)]
}

async function readRecordedLegs(opts: { from: string; to: string; inspectorId?: string; service?: boolean }): Promise<TravelLeg[]> {
  if (opts.from > opts.to) return []
  if (IS_DEMO) {
    const [real, { demoTripLegs }] = await Promise.all([getTravelLegs(opts), import('./operating-costs-demo')])
    const covered = new Set(real.map((l) => `${l.inspector_id}|${l.work_date}`))
    const extra = demoTripLegs().filter(
      (l) =>
        l.work_date >= opts.from &&
        l.work_date <= opts.to &&
        (!opts.inspectorId || l.inspector_id === opts.inspectorId) &&
        !covered.has(`${l.inspector_id}|${l.work_date}`),
    )
    return [...real, ...extra]
  }
  // Legs only exist from when travel began to be recorded, so start at the first one:
  // a Year / All time view otherwise read every empty month before it in parallel
  // (~30 reads on the CEO Home), and each extra connection is another chance of a
  // reset (lib/supabase/server.ts). Can't tell → the whole range, as before.
  const first = await firstLegDate(opts)
  if (first === null) return []
  const from = first && first > opts.from ? first : opts.from
  const chunks = await Promise.all(
    monthStarts(from, opts.to).map((ym) => {
      const f = `${ym}-01` < from ? from : `${ym}-01`
      const t = lastDay(ym) > opts.to ? opts.to : lastDay(ym)
      return getTravelLegs({ from: f, to: t, inspectorId: opts.inspectorId, service: opts.service })
    }),
  )
  return chunks.flat()
}

// ── Who drove to a car ───────────────────────────────────────────────────────

export interface CarReport {
  id: string
  inspector_id: string | null
  inspection_date: string
  completed_at?: string | null
}

/**
 * The person who drove to a car (one same-car group, lib/same-car.ts): the
 * primary inspector — the earliest author whose pay role that day isn't
 * trainee — else the earliest author (a trainee doing a job alone). Same
 * ordering as Payroll's primary inspector, so the two never disagree.
 * This only feeds the 90 km ESTIMATE: a trainee who recorded travel legs for
 * a training inspection is paid on those legs (fuelDays), not on this.
 */
export function driverOf<T extends CarReport>(group: T[], isTrainee: (inspectorId: string, day: string) => boolean): T | null {
  const ordered = [...group].sort(
    (a, b) => a.inspection_date.localeCompare(b.inspection_date) || (a.completed_at ?? '').localeCompare(b.completed_at ?? '') || a.id.localeCompare(b.id),
  )
  return ordered.find((r) => r.inspector_id && !isTrainee(r.inspector_id, r.inspection_date)) ?? ordered.find((r) => r.inspector_id) ?? null
}
