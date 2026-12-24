import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { assertRead } from '@/lib/supabase/fetch-all'
import { FALLBACK_KM_PER_JOB, fuelRate, readTravelLegs } from '@/lib/fuel'
import type { PaySettingRow } from '@/lib/payroll'
import type { TravelLeg } from '@/lib/travel-legs-types'
import { normCar, type InspectorCar } from '@/components/operating-costs/categories'
import { readFuelPrices } from '@/lib/fuel-prices'
import { alaanByHalf, getAlaanHalves } from '@/lib/alaan'
import { halfKey } from '@/lib/alaan-types'
import { CARD_FEE_RATE } from './marketing-types'
import { lineOfDay } from './marketing-halves'

/**
 * Direct cost of one inspection for Marketing's contribution profit (client
 * mockup v456 paidChannelDetailStats / g45MonthStats). Server only. Composes
 * the rules that already exist elsewhere — nothing here is a second source:
 *
 *   fuel        = the job's travel-leg km × each driver's car AED/km (lib/fuel.ts
 *                 fuelRate: tank ÷ range, AED 0.40 with no car). A job with no
 *                 legs recorded uses lib/fuel.ts's 90 km per job, "estimated" —
 *                 the mockup's inspectionBusinessDistance rule.
 *   commission  = the primary (assigned) inspector's rate per car from Payroll's
 *                 settings in force that month; a trainee earns 0 (lib/payroll.ts).
 *   card fee    = 2.9 % of what was paid by card / online.
 *   salik       = the half month's Salik & parking from the Alaan statement,
 *                 shared equally between the cars inspected in that half
 *                 (lib/alaan.ts); null until that half's spend is typed in.
 *
 * Inspection cost is all four. Each is rounded to whole dirhams per job, so every
 * total on the page adds up to the dirham. Every read degrades: no
 * legs (034 not applied) → 90 km estimates; no cars → AED 0.40/km; pay settings
 * unreadable (029 missing) → no commission, as on Payroll.
 */

export interface CostableJob {
  id: string
  /** Inspection day, YYYY-MM-DD. */
  date: string
  /** The booking's assigned (primary) inspector. */
  inspectorId: string | null
  /** AED of the job's revenue paid by card / online. */
  cardPaid: number
}

export interface JobCost {
  km: number
  /** No travel legs recorded for this job: 90 km per job. */
  kmEstimated: boolean
  fuel: number
  commission: number
  /** The inspector's pay role that month is trainee (no commission). */
  trainee: boolean
  cardFee: number
  /** Salik & parking, this car's share; null while the half's Alaan spend is missing. */
  salik: number | null
  /** Fuel + commission — the mockup's "trip cost". */
  trip: number
  /** Fuel + commission + card fee + Salik & parking. */
  inspection: number
}

/** The pay setting in force for `ym`: the latest effective on or before it (lib/payroll.ts's rule). */
function settingFor(settings: Pick<PaySettingRow, 'inspector_id' | 'effective_from' | 'commission_rate_aed' | 'pay_role'>[], id: string, ym: string) {
  let best: (typeof settings)[number] | null = null
  for (const s of settings) {
    if (s.inspector_id !== id || s.effective_from > `${ym}-01`) continue
    if (!best || s.effective_from > best.effective_from) best = s
  }
  return best
}

async function readCars(): Promise<InspectorCar[]> {
  if (IS_DEMO) return (await import('./payroll-demo')).payrollDemoCars()
  const supabase = await createClient()
  // '*': the 051 columns (km per litre, grade) when they exist.
  const { data, error } = await supabase.from('inspector_cars').select('*')
  // Missing table (025): everyone on the default AED/km. A real failure surfaces.
  assertRead('Inspector cars', error)
  return ((data as InspectorCar[]) ?? []).map(normCar)
}

/**
 * Commission rates and pay roles. Pay settings are CEO-only (031), so — like
 * Payroll's getTraineeLookup — they're read with the service role; only the
 * per-car rate is used here, never a salary. Unreadable → no settings (no
 * commission), the same as Payroll before it's set up.
 */
async function readPaySettings(): Promise<Pick<PaySettingRow, 'inspector_id' | 'effective_from' | 'commission_rate_aed' | 'pay_role'>[]> {
  if (IS_DEMO) return (await import('./payroll-demo')).payrollDemoState().settings
  const db = isServiceConfigured() ? createServiceClient() : await createClient()
  const { data, error } = await db.from('payroll_settings').select('inspector_id, effective_from, commission_rate_aed, pay_role')
  if (error) return []
  return ((data as PaySettingRow[]) ?? []).map((s) => ({ ...s, commission_rate_aed: Number(s.commission_rate_aed) }))
}

async function readLegs(from: string, to: string): Promise<TravelLeg[]> {
  const legs = await readTravelLegs({ from, to })
  if (!IS_DEMO) return legs
  // Preview: the marketing demo jobs carry their own Travel-card legs.
  const { demoState } = await import('./marketing-demo')
  return [...legs, ...demoState().legs.filter((l) => l.work_date >= from && l.work_date <= to)]
}

/** Direct cost of each job, by job id. */
export async function getJobCosts(jobs: CostableJob[]): Promise<Map<string, JobCost>> {
  const out = new Map<string, JobCost>()
  if (!jobs.length) return out
  const dates = jobs.map((j) => j.date).sort()
  const [legs, cars, settings, prices, halves] = await Promise.all([
    readLegs(dates[0], dates[dates.length - 1]),
    readCars(),
    readPaySettings(),
    readFuelPrices(),
    getAlaanHalves(dates[0].slice(0, 7), dates[dates.length - 1].slice(0, 7)),
  ])
  const alaan = alaanByHalf(halves)

  // The job month's pump price × the driver's car average (lib/fuel.ts).
  const carOf = new Map(cars.map((c) => [c.inspector_id, c]))
  const rates = new Map<string, number>()
  const perKm = (id: string | null, date: string) => {
    const k = `${id ?? ''}|${date.slice(0, 7)}`
    let r = rates.get(k)
    if (r === undefined) rates.set(k, (r = fuelRate(id ? carOf.get(id) : null, { ym: date.slice(0, 7), prices }).perKm))
    return r
  }
  const byJob = new Map<string, TravelLeg[]>()
  for (const l of legs) if (l.booking_id) byJob.set(l.booking_id, [...(byJob.get(l.booking_id) ?? []), l])

  for (const j of jobs) {
    const own = byJob.get(j.id) ?? []
    const estimated = own.length === 0
    const km = estimated ? FALLBACK_KM_PER_JOB : own.reduce((a, l) => a + Math.max(0, l.distance_km), 0)
    // Each leg at its driver's rate (a trainee who drove separately has their own car).
    const fuel = Math.round(estimated ? km * perKm(j.inspectorId, j.date) : own.reduce((a, l) => a + Math.max(0, l.distance_km) * perKm(l.inspector_id, l.work_date), 0))
    const s = j.inspectorId ? settingFor(settings, j.inspectorId, j.date.slice(0, 7)) : null
    const trainee = s?.pay_role === 'trainee'
    const commission = !j.inspectorId || trainee ? 0 : Math.round(s?.commission_rate_aed ?? 0)
    const cardFee = Math.round(Math.max(0, j.cardPaid) * CARD_FEE_RATE)
    const half = alaan.get(halfKey(j.date.slice(0, 7), lineOfDay(j.date)))
    const salik = half?.recorded ? half.extrasPerCar : null
    out.set(j.id, {
      km: Math.round(km * 10) / 10,
      kmEstimated: estimated,
      fuel,
      commission,
      trainee,
      cardFee,
      salik,
      trip: fuel + commission,
      inspection: fuel + commission + cardFee + (salik ?? 0),
    })
  }
  return out
}
