import type { FuelCardSpend, InspectorCar, OperatingCost } from '@/components/operating-costs/categories'
import type { LegType, TravelLeg } from './travel-legs'
import { estimateDrive } from './travel'
import { HISTORY_PLAN, historyInspections, historyStore } from './history-demo'
import { fuelRate } from './fuel'
import { demoFuelPrices } from './fuel-prices'

/**
 * Preview-mode (IS_DEMO) operating-costs data, over the shared job history's
 * months (lib/history-demo.ts): running costs (one fixed monthly cost, the
 * recurring bills month by month and a few modest one-offs), car settings for
 * the three inspectors, the history's inspections (the same cars P&L, Home and
 * Payroll count), each inspector-day's travel legs for them, and the monthly
 * Alaan petrol totals. Held on globalThis (historyStore) so the server actions
 * can mutate it during a dev session; rebuilt when the history changes.
 *
 * The story's first month has no travel legs, so its fuel shows as "estimated"
 * (90 km per job) — what a month from before the report's Travel card looks
 * like. Alaan totals are set around each month's fuel allowance so the preview
 * shows every case: within the allowance, a recovery, and "Not entered".
 */

export interface DemoInspector {
  id: string
  full_name: string
}

export interface DemoInspection {
  inspector_id: string
  vin: string
  inspection_date: string
}

interface DemoState {
  costs: OperatingCost[]
  cars: InspectorCar[]
  spend: FuelCardSpend[]
  inspectors: DemoInspector[]
  inspections: DemoInspection[]
  legs: TravelLeg[]
}


export const DEMO_INSPECTORS: DemoInspector[] = [
  { id: 'demo-k', full_name: 'Khalid' },
  { id: 'demo-f', full_name: 'Fahad' },
  { id: 'demo-a', full_name: 'Abdullah' },
]

/** Home bases (same as lib/demo.ts and the demo bookings). */
const HOME: Record<string, string> = { 'demo-k': 'Ajman', 'demo-f': 'Ajman', 'demo-a': 'Sharjah' }

const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

/** YYYY-MM `n` months from `ym`. */
function shift(ym: string, n: number): string {
  const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}

// FNV-1a: stable per VIN, and well mixed even for the sequential demo VINs.
export const demoHash = (s: string) => [...s].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261)

const AREAS = ['Al Quoz', 'Dubai Hills', 'Dubai Marina', 'Business Bay', 'JVC', 'Deira', 'Al Barsha', 'Mirdif', 'JLT', 'Sharjah']

/** The (stable) area a demo car was inspected in — Payroll's demo cars use it too. */
export const demoAreaOf = (vin: string) => AREAS[demoHash(`${vin}:area`) % AREAS.length]

const placeOf = (area: string) => (area === 'Sharjah' ? 'Al Majaz, Sharjah' : `${area}, Dubai`)
const kmBetween = (from: string, to: string) => estimateDrive(from, to, 12 * 60).km ?? 15

/** Home → job → (a stop now and then) → job → Home, for one inspector-day. */
function dayLegs(inspector: string, date: string, vins: string[]): TravelLeg[] {
  const home = HOME[inspector] ?? 'Ajman'
  const legs: TravelLeg[] = []
  const push = (direction: TravelLeg['direction'], type: LegType, from: string, to: string) =>
    legs.push({
      id: `demo-trip-${inspector}-${date}-${legs.length + 1}`,
      inspector_id: inspector,
      work_date: date,
      seq: legs.length + 1,
      direction,
      leg_type: type,
      from_label: from,
      from_lat: null,
      from_lng: null,
      to_label: to,
      to_lat: null,
      to_lng: null,
      distance_km: kmBetween(from, to),
      distance_source: 'estimate',
      override_reason: null,
      booking_id: null,
      report_id: null,
      next_booking_id: null,
    })
  const ordered = [...vins].sort()
  const stops: [LegType, string][] = [
    ['fuel', 'ENOC'],
    ['meal', 'Lunch'],
    ['prayer', 'Masjid'],
    ['waiting', 'Café'],
  ]
  // `from` is where the next incoming leg starts; null when the last outgoing leg
  // already drove to this job ("Next job") — that drive is never recorded twice.
  let from: string | null = home
  ordered.forEach((vin, i) => {
    const area = demoAreaOf(vin)
    const job = placeOf(area)
    if (from !== null) push('incoming', 'inspection', from, job)
    const next = ordered[i + 1]
    if (!next) {
      push('outgoing', 'home', job, home)
      return
    }
    // Every few days the first gap has a stop (fuel, lunch, prayers, a wait).
    const h = demoHash(`${inspector}:${date}`)
    if (i === 0 && h % 3 === 0) {
      const [type, name] = stops[h % stops.length]
      const stop = `${name}, ${area}`
      push('outgoing', type, job, stop)
      from = stop
    } else {
      push('outgoing', 'next_job', job, placeOf(demoAreaOf(next)))
      from = null
    }
  })
  return legs
}

/** The demo car's rate in month `ym`: the real pump price ÷ its average (lib/fuel.ts), else tank ÷ range. */
const rateOf = (car: InspectorCar | undefined, ym: string) => fuelRate(car, { ym, prices: demoFuelPrices().prices }).perKm

function seed(): DemoState {
  const today = dubaiToday()
  const thisMonth = today.slice(0, 7)
  const m = (back: number) => shift(thisMonth, -back)
  // A day in month `back` months ago, never after today.
  const day = (back: number, d: number) => {
    const s = `${m(back)}-${String(d).padStart(2, '0')}`
    return s > today ? today : s
  }
  // The story's months, oldest (HISTORY_PLAN.months − 1 back) to this one (0).
  const first = HISTORY_PLAN.months - 1
  const backs = Array.from({ length: HISTORY_PLAN.months }, (_, i) => first - i)

  let n = 0
  const cost = (
    back: number,
    d: number,
    category: OperatingCost['category'],
    description: string,
    amount: number,
    recurrence: OperatingCost['recurrence'] = 'one_off',
  ): OperatingCost => {
    const date = day(back, d)
    return { id: `demo-oc-${++n}`, cost_date: date, category, description, amount_aed: amount, recurrence, ends_on: null, created_by: 'demo-inspector', created_at: `${date}T09:00:00.000Z` }
  }

  // Recurring bills (categories.ts RECURRING_BILLS): one line per bill per month, the
  // amount actually charged — a little different month to month. The running month has
  // only some typed in so far (Claude and ChatGPT are still blank).
  const bills = backs.flatMap((b) => [
    cost(b, 1, 'software', 'Netlify', b % 4 === 1 ? 88 : 70),
    ...(b === 0 ? [] : [cost(b, 1, 'software', 'Claude', b === 1 ? 92 : 73), cost(b, 1, 'software', 'ChatGPT', 73)]),
    cost(b, 1, 'phone', 'Phone bill', 240 + (demoHash(`phone:${b}`) % 25)),
  ])

  // Modest one-offs, a couple a month — running costs land ≈ AED 1.5–3k a month with fuel.
  const ONE_OFFS: [number, number, OperatingCost['category'], string, number][] = [
    [9, 8, 'tools', 'Paint thickness gauge', 650],
    [8, 12, 'admin', 'Business cards', 180],
    [7, 15, 'vehicle', 'Khalid’s car — oil change', 260],
    [6, 10, 'tools', 'Inspection light batteries', 90],
    [5, 6, 'vehicle', 'Registration renewal — Khalid’s car', 450],
    [5, 20, 'vehicle', 'Car wash pack (10 washes)', 150],
    [4, 4, 'insurance', 'Equipment insurance — quarter', 290],
    [3, 9, 'vehicle', 'Khalid’s car — service', 480],
    [3, 22, 'tools', 'Paint meter calibration', 220],
    [2, 14, 'tools', 'OBD scanner cable', 220],
    [2, 27, 'vehicle', 'Tyre repair — Fahad’s car', 160],
    [1, 6, 'admin', 'Trade licence amendment fee', 300],
    [1, 25, 'tools', 'Camera tripod + inspection light', 185],
    [0, 2, 'other', 'Uniform polo shirts', 240],
    [0, 3, 'vehicle', 'Car wash pack (10 washes)', 150],
  ]

  const costs: OperatingCost[] = [
    // A fixed monthly cost: charged every month on its own, no typing.
    cost(first, 5, 'admin', 'Bookkeeping service', 300, 'monthly'),
    ...bills,
    ...ONE_OFFS.filter(([b]) => b <= first).map(([b, d, category, description, amount]) => cost(b, d, category, description, amount)),
  ]

  const cars: InspectorCar[] = [
    // Real-world averages for these models; the tank ÷ range covers months before the first price.
    { inspector_id: 'demo-k', car_label: 'Corolla 2019', tank_cost_aed: 140, range_km: 600, km_per_litre: 14.5, fuel_grade: 'special95', updated_at: `${m(first)}-01T09:00:00.000Z` },
    { inspector_id: 'demo-f', car_label: 'Sunny 2021', tank_cost_aed: 120, range_km: 650, km_per_litre: 16, fuel_grade: 'eplus91', updated_at: `${m(first)}-01T09:00:00.000Z` },
    { inspector_id: 'demo-a', car_label: 'Elantra 2018', tank_cost_aed: 135, range_km: 560, km_per_litre: 13.5, fuel_grade: 'special95', updated_at: `${m(first)}-01T09:00:00.000Z` },
  ]

  // The shared job history: the same cars P&L, Home and Payroll count — the lead's
  // report, plus Abdullah's own on the cars he shadowed.
  const inspections: DemoInspection[] = historyInspections()

  // ── Travel legs: one chain per inspector-day ──
  // A trainee's report on Khalid's car (a training pair) is a ride-along, not a trip.
  const led = new Set(inspections.filter((i) => i.inspector_id !== 'demo-a').map((i) => `${i.vin}|${i.inspection_date}`))
  const trips = new Map<string, string[]>()
  for (const i of inspections) {
    if (i.inspector_id === 'demo-a' && led.has(`${i.vin}|${i.inspection_date}`)) continue
    const k = `${i.inspector_id}|${i.inspection_date}`
    trips.set(k, [...(trips.get(k) ?? []), i.vin])
  }
  const legs: TravelLeg[] = []
  const kmByMonth = new Map<string, number>()
  for (const [k, vins] of trips) {
    const [inspector, date] = k.split('|')
    const ym = date.slice(0, 7)
    const key = `${inspector}|${ym}`
    if (ym <= m(first)) {
      // The story's first month predates the Travel card: 90 km per job, estimated.
      kmByMonth.set(key, (kmByMonth.get(key) ?? 0) + vins.length * 90)
      continue
    }
    const chain = dayLegs(inspector, date, vins)
    legs.push(...chain)
    kmByMonth.set(key, (kmByMonth.get(key) ?? 0) + chain.reduce((a, l) => a + l.distance_km, 0))
  }

  // ── Alaan petrol, set around each month's allowance ──
  // [back][inspector] → Alaan ÷ allowance; null = not entered yet. Older months repeat
  // the oldest pattern: Khalid a little under, Fahad over.
  const factor: Record<number, Record<string, number | null>> = {
    3: { 'demo-k': 0.95, 'demo-f': 1.3, 'demo-a': 1.1 },
    2: { 'demo-k': 1.05, 'demo-f': 1.2, 'demo-a': 0.85 },
    1: { 'demo-k': 0.92, 'demo-f': 1.4, 'demo-a': null },
    // The running month: only Khalid has a figure so far.
    0: { 'demo-k': 0.5, 'demo-f': null, 'demo-a': null },
  }
  const spend: FuelCardSpend[] = []
  for (const back of backs) {
    for (const ins of DEMO_INSPECTORS) {
      const f = (factor[back] ?? factor[3])[ins.id]
      if (f === null) continue
      const allowance = (kmByMonth.get(`${ins.id}|${m(back)}`) ?? 0) * rateOf(cars.find((c) => c.inspector_id === ins.id), m(back))
      // No company travel that month (before they joined): no card spend either.
      if (allowance <= 0) continue
      spend.push({ id: `demo-fs-${ins.id}-${back}`, inspector_id: ins.id, month: `${m(back)}-01`, amount_aed: Math.round(allowance * f) })
    }
  }

  // ── Alaan Salik & parking (v591): each inspector's month-end statement totals ──
  // Past months only (the running month is typed at month-end); modest, by how much they drove.
  for (const back of backs) {
    if (back === 0) continue
    for (const ins of DEMO_INSPECTORS) {
      const drove = kmByMonth.get(`${ins.id}|${m(back)}`) ?? 0
      if (drove <= 0) continue
      const h = demoHash(`alaan:${ins.id}:${back}`)
      const name = ins.full_name
      for (const [kind, amount] of [
        ['salik', Math.round(drove * 0.03 + (h % 40))],
        ['parking', 20 + (h % 45)],
      ] as const) {
        const date = day(back, 1)
        costs.push({
          id: `demo-alaan-${kind}-${ins.id}-${m(back)}`,
          cost_date: date,
          category: kind,
          description: `Alaan · ${name} · ${kind === 'salik' ? 'Salik' : 'Parking'}`,
          amount_aed: amount,
          recurrence: 'one_off',
          ends_on: null,
          created_by: 'demo-inspector',
          created_at: `${date}T09:00:00.000Z`,
          inspector_id: ins.id,
        })
      }
    }
  }

  return { costs, cars, spend, inspectors: DEMO_INSPECTORS, inspections, legs }
}

/** Rebuilt with the shared history (lib/history-demo.ts); the name carries this store's own seed version. */
export function demoState(): DemoState {
  return historyStore('__crescentOperatingCostsDemoV7', seed)
}

/** Preview: the synthetic inspections' travel legs (merged in lib/fuel.ts). */
export function demoTripLegs(): TravelLeg[] {
  return demoState().legs
}
