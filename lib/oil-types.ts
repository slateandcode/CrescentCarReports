/** Oil changes on Operating costs (060) — client-safe. */

export interface OilPlan {
  km: number
  months: number
}
export const DEFAULT_OIL_PLAN: OilPlan = { km: 5000, months: 6 }

export interface OilChange {
  id: string
  /** YYYY-MM-DD */
  date: string
  odometer: number
  cost: number
  note: string | null
}

/** One inspector's car. */
export interface OilCar {
  id: string
  name: string
  car: string | null
  /** The latest reading from a day's journey; null when there is none since the last change. */
  odometer: { km: number; date: string } | null
  /** Without a reading: the business km driven since the last change. */
  businessKmSince: number | null
  /** Newest first. */
  changes: OilChange[]
}

export function oilPlanError(p: OilPlan): string | null {
  if (!Number.isFinite(p.km) || p.km < 1000 || p.km > 100_000) return 'Enter the distance in km, at least 1,000.'
  if (!Number.isFinite(p.months) || p.months < 1 || p.months > 24) return 'Enter the months, from 1 to 24.'
  return null
}
