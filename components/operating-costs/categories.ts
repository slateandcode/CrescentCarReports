import type { ChartColor } from '@/components/home/charts'

/**
 * Operating-costs vocabulary shared by the server data layer
 * (lib/operating-costs.ts), the server actions and the client forms. Kept free
 * of server imports so client components can use it.
 */

export type CostCategory = 'vehicle' | 'tools' | 'software' | 'phone' | 'insurance' | 'admin' | 'salik' | 'parking' | 'other'
export type Recurrence = 'one_off' | 'monthly'
/** The four buckets the tiles, donut and P&L report on. */
export type CostGroup = 'fuel' | 'vehicle' | 'tools' | 'other'

export interface OperatingCost {
  id: string
  /** YYYY-MM-DD. For a monthly cost, the first month it is charged. */
  cost_date: string
  category: CostCategory
  description: string
  amount_aed: number
  recurrence: Recurrence
  /** Monthly costs only: the month containing this date is the last one charged. */
  ends_on: string | null
  created_by: string | null
  created_at: string
  /** First name of whoever added it (read-side only; null if unknown). */
  created_by_name?: string | null
  /** Salik / parking only (v591): whose Alaan statement it came from. */
  inspector_id?: string | null
}

/** UAE pump grades (Fuel Price Committee), migration 051. */
export type FuelGrade = 'super98' | 'special95' | 'eplus91' | 'diesel'
export const FUEL_GRADES: { key: FuelGrade; label: string }[] = [
  { key: 'super98', label: 'Super 98' },
  { key: 'special95', label: 'Special 95' },
  { key: 'eplus91', label: 'E-Plus 91' },
  { key: 'diesel', label: 'Diesel' },
]
export const gradeLabel = (g: FuelGrade | null | undefined) => FUEL_GRADES.find((x) => x.key === g)?.label ?? 'Special 95'
export const isFuelGrade = (v: unknown): v is FuelGrade => FUEL_GRADES.some((g) => g.key === v)

/** One month's pump price for a grade (fuel_prices, 051). */
export interface FuelPrice {
  /** YYYY-MM */
  month: string
  grade: FuelGrade
  aed_per_litre: number
}

export interface InspectorCar {
  inspector_id: string
  car_label: string | null
  tank_cost_aed: number | null
  range_km: number | null
  /** The car's real-world average (051); with a month's price it sets the fuel rate. */
  km_per_litre?: number | null
  /** The petrol it takes (051); Special 95 when not set. */
  fuel_grade?: FuelGrade | null
  updated_at: string
}

/** A row from inspector_cars, numbers as numbers (the 051 columns are absent before 051). */
export function normCar(c: InspectorCar): InspectorCar {
  const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))
  return {
    ...c,
    tank_cost_aed: n(c.tank_cost_aed),
    range_km: n(c.range_km),
    km_per_litre: n(c.km_per_litre),
    fuel_grade: isFuelGrade(c.fuel_grade) ? c.fuel_grade : null,
  }
}

export interface FuelCardSpend {
  id: string
  inspector_id: string
  /** First day of the month, YYYY-MM-01. */
  month: string
  amount_aed: number
}

/**
 * The client's categories (v456 "Add cost"), each with its own colour in the
 * charts. Salik / tolls and Parking (v591) come from the Alaan statement, typed
 * per inspector in "Alaan — Salik & parking" — never through Add cost
 * (`manual: false`).
 */
export const CATEGORIES: { key: CostCategory; label: string; group: Exclude<CostGroup, 'fuel'>; color: ChartColor; manual?: false }[] = [
  { key: 'vehicle', label: 'Vehicle', group: 'vehicle', color: 'chart-5' },
  { key: 'tools', label: 'Tools & equipment', group: 'tools', color: 'chart-7' },
  { key: 'software', label: 'Software', group: 'other', color: 'chart-2' },
  { key: 'phone', label: 'Phone / data', group: 'other', color: 'chart-3' },
  { key: 'insurance', label: 'Insurance', group: 'other', color: 'chart-positive' },
  { key: 'admin', label: 'Office / admin', group: 'other', color: 'chart-6' },
  { key: 'salik', label: 'Salik / tolls', group: 'other', color: 'chart-5', manual: false },
  { key: 'parking', label: 'Parking', group: 'other', color: 'chart-7', manual: false },
  { key: 'other', label: 'Other', group: 'other', color: 'chart-4' },
]

/** What Add cost / Edit cost offer (and the actions accept). */
export const MANUAL_CATEGORIES = CATEGORIES.filter((c) => c.manual !== false)
export const CATEGORY_KEYS = MANUAL_CATEGORIES.map((c) => c.key)

/** Alaan Salik & parking (v591): one line per inspector, kind and month. */
export type AlaanKind = 'salik' | 'parking'
export const ALAAN_KINDS: { key: AlaanKind; label: string }[] = [
  { key: 'salik', label: 'Salik' },
  { key: 'parking', label: 'Parking' },
]
export const isAlaanCost = (c: Pick<OperatingCost, 'category'>) => c.category === 'salik' || c.category === 'parking'

export const GROUPS: { key: CostGroup; label: string; color: ChartColor; sub: string }[] = [
  { key: 'fuel', label: 'Fuel', color: 'chart-1', sub: 'Justified business fuel' },
  { key: 'vehicle', label: 'Vehicle', color: 'chart-5', sub: 'Repairs, servicing, registration' },
  { key: 'tools', label: 'Tools & equipment', color: 'chart-7', sub: 'Paint meters, scanners, cameras' },
  { key: 'other', label: 'Other', color: 'chart-4', sub: 'Software, phone, insurance, admin, Salik, parking' },
]

export const GROUP_COLOR: Record<CostGroup, ChartColor> = { fuel: 'chart-1', vehicle: 'chart-5', tools: 'chart-7', other: 'chart-4' }

export const categoryGroup = (c: CostCategory): Exclude<CostGroup, 'fuel'> => CATEGORIES.find((x) => x.key === c)?.group ?? 'other'
export const categoryColor = (c: CostCategory): ChartColor => CATEGORIES.find((x) => x.key === c)?.color ?? 'chart-4'

/** What the "Where it goes" donut and the per-inspection bars split by: fuel, then each category. */
export type CostSlice = 'fuel' | CostCategory
export const SLICES: { key: CostSlice; label: string; color: ChartColor }[] = [{ key: 'fuel', label: 'Fuel', color: 'chart-1' }, ...CATEGORIES.map(({ key, label, color }) => ({ key, label, color }))]
export const categoryLabel = (c: CostCategory) => CATEGORIES.find((x) => x.key === c)?.label ?? 'Other'

/**
 * Recurring bills (v515 "Recurring overheads"): monthly overheads whose amount
 * changes month to month, typed once a month. Each month's figure is saved as
 * an ordinary one-off cost named after the bill, dated the 1st — so it is the
 * cost list's own row (never counted twice) and needs no table of its own.
 */
export const RECURRING_BILLS: { name: string; category: CostCategory }[] = [
  { name: 'Netlify', category: 'software' },
  { name: 'Claude', category: 'software' },
  { name: 'ChatGPT', category: 'software' },
  { name: 'Phone bill', category: 'phone' },
]

/** The bill a cost line belongs to (matched on its name and category), or null. */
export const billOf = (c: Pick<OperatingCost, 'description' | 'category'>) => {
  const name = c.description.trim().toLowerCase()
  return RECURRING_BILLS.find((b) => b.name.toLowerCase() === name && b.category === c.category) ?? null
}
