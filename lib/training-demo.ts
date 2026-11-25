import { DEMO_INSPECTORS } from './operating-costs-demo'
import { payrollDemoState } from './payroll-demo'
import { demoBookingsState } from './bookings-demo'
import { getScoredSections } from './report-templates'
import { computeCounts, mergeFindings, overallScore, recommendationFromScore, scoreBand, seedDefaultChecklist } from './report-utils'
import { PAINT_PANELS, PAINT_SECTION_ID } from './issues'
import { generatePublicId } from './utils'
import type { ChecklistData, CriticalFinding, InspectionReport, PackageType, PaintCondition, PhotoRef } from './report-types'
import {
  blankSessionChecklist,
  buildSnapshot,
  compareChecklists,
  isDifference,
  isUntouchedSeed,
  templateSummary,
  type AckRow,
  type CompareItem,
  type ReleaseRow,
  type ReleaseSnapshot,
  type ReviewDecision,
  type ReviewRow,
  type SessionBooking,
  type SessionRow,
  type SummarySource,
  type TrainingFullReport,
  type TrainingPerson,
  type TrainingSetting,
} from './training'

/**
 * Preview-mode (IS_DEMO) training data: four months of paired inspections for
 * the demo team Payroll and Operating costs already use — Khalid leading
 * Abdullah (trainee, pay role from the payroll demo) most days, Fahad leading
 * him on a few, and the odd Khalid + Fahad car. Abdullah misses less each
 * month so the trend has a story. Reports are synthetic (they don't open);
 * held on globalThis and rebuilt on server restart.
 */

// v2: flagged items carry photo evidence.
const g = globalThis as unknown as { __crescentTrainingDemoV2?: TrainingFullReport[] }

/** The demo trainee (Abdullah). */
export const DEMO_TRAINEE = 'demo-a'

const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const shift = (ym: string, n: number) => {
  const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}

function rand(seed: number) {
  let s = seed
  return () => (s = (s * 9301 + 49297) % 233280) / 233280
}

const CARS: [number, string, string][] = [
  [2022, 'Toyota', 'Land Cruiser'],
  [2021, 'Porsche', 'Cayenne'],
  [2019, 'Nissan', 'Patrol'],
  [2023, 'BMW', 'X5'],
  [2020, 'Lexus', 'RX 350'],
  [2018, 'Mercedes-Benz', 'G 63'],
  [2021, 'Toyota', 'Camry'],
  [2022, 'Range Rover', 'Sport'],
  [2017, 'Ford', 'Mustang'],
  [2020, 'Kia', 'Telluride'],
  [2023, 'Hyundai', 'Tucson'],
  [2019, 'Audi', 'Q7'],
]
const AREAS = ['Al Quoz', 'Dubai Hills', 'Dubai Marina', 'Business Bay', 'JVC', 'Deira', 'Al Barsha', 'Mirdif']
const PACKAGES: PackageType[] = ['premium', 'comprehensive', 'standard', 'premium', 'comprehensive']

/** Plausible inspector comments for the items most often flagged. */
const COMMENTS: Record<string, string> = {
  scratches: 'Light scratches on rear bumper corner',
  dents: 'Small dent on driver door',
  'panel-gaps': 'Bonnet gap uneven on the left',
  seats: 'Wear on driver seat bolster',
  'ac-cooling': 'AC slow to cool at idle',
  'tyre-fl': 'Tread low, replace soon',
  'tyre-rr': 'Sidewall cracking',
  'rim-fr': 'Kerb rash on front-right rim',
  'brake-pads': 'Front pads near the limit',
  'brake-discs': 'Lip on front discs',
  'oil-leak': 'Oil seep at valve cover gasket',
  'coolant-condition': 'Coolant discoloured',
  belts: 'Drive belt cracking',
  hoses: 'Hose clamp corrosion',
  'trans-fluid-leak': 'Damp around transmission pan',
  'gear-shifting': 'Harsh 2→3 shift when cold',
  'shock-absorbers': 'Rear shock misting',
  'suspension-bushes': 'Front lower arm bush split',
  'steering-vibration': 'Vibration at 110 km/h',
  'dash-warning': 'TPMS light on',
  'battery-health': 'Battery at 62% health',
  'check-engine': 'Stored misfire code P0302',
  headlights: 'Headlight lens hazed',
  wipers: 'Wiper blades streaking',
}

interface Spec {
  ref: string
  other: string
  /** Chance the other misses an item the reference flagged. */
  miss: number
}

/** Who inspected together, per month back from this one. */
const PLAN: Record<number, Spec[]> = {
  3: [...Array(6).fill({ ref: 'demo-k', other: 'demo-a', miss: 0.5 }), ...Array(2).fill({ ref: 'demo-f', other: 'demo-a', miss: 0.48 })],
  2: [
    ...Array(6).fill({ ref: 'demo-k', other: 'demo-a', miss: 0.38 }),
    ...Array(2).fill({ ref: 'demo-f', other: 'demo-a', miss: 0.36 }),
    { ref: 'demo-k', other: 'demo-f', miss: 0.15 },
  ],
  1: [
    ...Array(7).fill({ ref: 'demo-k', other: 'demo-a', miss: 0.28 }),
    ...Array(3).fill({ ref: 'demo-f', other: 'demo-a', miss: 0.26 }),
    { ref: 'demo-k', other: 'demo-f', miss: 0.12 },
  ],
  0: [
    ...Array(4).fill({ ref: 'demo-k', other: 'demo-a', miss: 0.18 }),
    ...Array(2).fill({ ref: 'demo-f', other: 'demo-a', miss: 0.2 }),
    { ref: 'demo-k', other: 'demo-f', miss: 0.1 },
  ],
}

/**
 * Two checklists for one car: the reference flags 4–9 items and 0–3 painted
 * panels; the other misses some (rate `miss`), grades a few differently and
 * over-calls the odd item. Every item is explicitly answered.
 */
function pairChecklists(pkg: PackageType, r: () => number, miss: number) {
  const pick = <T>(list: readonly T[]) => list[Math.floor(r() * list.length)]
  const refList = seedDefaultChecklist(pkg)
  const otherList = seedDefaultChecklist(pkg)
  const items = getScoredSections(pkg)
    .filter((s) => s.kind !== 'accident')
    .flatMap((s) => s.items.map((i) => [s.id, i.id] as const))
  const flaggedSet = new Set<string>()
  const count = 4 + Math.floor(r() * 6)
  while (flaggedSet.size < count) {
    const [sid, iid] = pick(items)
    flaggedSet.add(`${sid}:${iid}`)
  }
  // Photo evidence on flagged items (v298). Deterministic, without drawing from `r`,
  // so every checklist stays exactly as it was seeded before.
  const evidence = (key: string, side: string, n: number): PhotoRef[] =>
    Array.from({ length: n }, (_, k) => ({ id: `demo-ev-${key}-${side}-${k}`, url: '/cover-car.png', path: `demo/ev-${key.replace(':', '-')}-${side}-${k}.png` }))
  for (const key of flaggedSet) {
    const [sid, iid] = key.split(':')
    const status = r() < 0.3 ? 'major' : 'minor'
    const comment = COMMENTS[iid] ?? 'Wear beyond normal for age'
    refList[sid][iid] = { status, comment, photos: evidence(key, 'ref', status === 'major' ? 2 : 1) }
    const roll = r()
    if (roll < miss) continue
    // Sometimes the right item at the wrong severity.
    const sev = roll < miss + 0.15 ? (status === 'major' ? 'minor' : 'major') : status
    otherList[sid][iid] = { status: sev, comment: r() < 0.5 ? comment : 'Noted during inspection', photos: evidence(key, 'other', key.length % 3) }
  }
  // Over-calls: the other flags a few things the reference passed.
  for (const [sid, iid] of items) {
    if (flaggedSet.has(`${sid}:${iid}`) || r() > miss * 0.06) continue
    otherList[sid][iid] = { status: 'minor', comment: COMMENTS[iid] ?? 'Possible wear, check again' }
  }
  const paints: PaintCondition[] = ['repainted', 'cosmetic', 'faded']
  for (let p = Math.floor(r() * 4); p > 0; p--) {
    const panel = pick(PAINT_PANELS).id
    const paint = pick(paints)
    refList[PAINT_SECTION_ID][panel] = { paint }
    if (r() > miss) otherList[PAINT_SECTION_ID][panel] = { paint: r() < 0.8 ? paint : pick(paints) }
  }
  return { refList, otherList, flagged: flaggedSet.size }
}

function seed(): TrainingFullReport[] {
  const r = rand(29)
  const today = dubaiToday()
  const thisMonth = today.slice(0, 7)
  const pick = <T>(list: readonly T[]) => list[Math.floor(r() * list.length)]
  const out: TrainingFullReport[] = []
  let n = 0

  for (const back of [3, 2, 1, 0]) {
    const ym = shift(thisMonth, -back)
    // Spread over the month, never after today.
    const lastDay = back === 0 ? Number(today.slice(8, 10)) : 28
    for (const spec of PLAN[back] as Spec[]) {
      n++
      const day = `${ym}-${String(1 + Math.floor(r() * lastDay)).padStart(2, '0')}`
      const pkg = pick(PACKAGES)
      const [year, make, model] = pick(CARS)
      const vin = `TRN${String(n).padStart(14, '0')}`
      const area = pick(AREAS)
      const plate = `${pick(['A', 'B', 'K', 'M', 'R'])} ${10000 + Math.floor(r() * 89999)}`
      const { refList, otherList, flagged } = pairChecklists(pkg, r, spec.miss)

      const manual = (title: string): CriticalFinding => ({ id: `demo-cf-${n}-${title.length}`, title, severity: 'moderate', section: 'Other' })
      const refFindings = r() < 0.35 ? [manual('Service history gaps')] : []
      const otherFindings = [...(refFindings.length && r() < 0.5 ? refFindings : []), ...(r() < 0.2 ? [manual('Aftermarket window tint')] : [])]

      const report = (who: string, checklist: ChecklistData, findings: CriticalFinding[], time: string, seq: number): TrainingFullReport => {
        const score = overallScore(pkg, checklist)
        return {
          id: `demo-tr-${n}-${who}`,
          inspector_id: who,
          status: 'completed',
          vin,
          plate_number: plate,
          inspection_date: day,
          completed_at: `${day}T${time}:00.000Z`,
          vehicle_year: year,
          vehicle_make: make,
          vehicle_model: model,
          package_type: pkg,
          inspection_location: area,
          report_reference: `CCR-${ym.slice(0, 4)}-${String(400 + seq).padStart(4, '0')}`,
          checklist,
          critical_findings: findings,
          overall_condition: scoreBand(score),
          buyer_recommendation: recommendationFromScore(score),
          inspector_summary:
            who === spec.ref
              ? `${make} ${model} in fair order for its age. ${flagged} items need attention before purchase.`
              : `Inspected alongside the lead inspector. Main concerns noted in the checklist.`,
        }
      }
      out.push(report(spec.ref, refList, refFindings, '07:40', n * 2))
      out.push(report(spec.other, otherList, otherFindings, '08:15', n * 2 + 1))
    }
  }
  return out
}

export function trainingDemoReports(): TrainingFullReport[] {
  if (!g.__crescentTrainingDemoV2) g.__crescentTrainingDemoV2 = seed()
  return g.__crescentTrainingDemoV2
}

export function trainingDemoPeople(): TrainingPerson[] {
  return DEMO_INSPECTORS.map((p) => ({ id: p.id, full_name: p.full_name, role: 'inspector' }))
}

/** Pay roles from the payroll demo (Abdullah is the trainee). */
export function trainingDemoSettings(): TrainingSetting[] {
  return payrollDemoState().settings.map((s) => ({ inspector_id: s.inspector_id, effective_from: s.effective_from, pay_role: s.pay_role }))
}

// ═════════════════════════════════════════════════════════════════════════════
// Training sessions (migration 037) in preview mode
// ═════════════════════════════════════════════════════════════════════════════
//
// One session in every lifecycle state, Khalid / Fahad main, Abdullah trainee:
//   1 · in progress     — tomorrow's booking; Abdullah's report is a draft
//   2 · awaiting review — both submitted yesterday, nothing reviewed
//   3 · review started  — some differences decided
//   4 · released, new   — Abdullah hasn't opened it
//   5 · released, read in progress — opened, summary acknowledged
//   6 · released twice, read — every section acknowledged and marked read
// The reports live in the demo report store (lib/demo.ts seeds them from
// trainingSessionDemoReports), so they open in the editor and the preview.

type Stage = 'progress' | 'awaiting' | 'reviewing' | 'new' | 'reading' | 'read'

interface SessionPlan {
  n: number
  stage: Stage
  /** Days before today (negative = ahead). Ignored when the demo booking exists. */
  back: number
  bookingId: string
  main: 'demo-k' | 'demo-f'
  car: [string, string, string]
  pkg: PackageType
  area: string
  slot: string
  customer: string
  miss: number
}

const SESSION_PLAN: SessionPlan[] = [
  { n: 1, stage: 'progress', back: -1, bookingId: 'CCB-M2AB6H', main: 'demo-k', car: ['2022', 'Mercedes', 'G 63'], pkg: 'premium', area: 'Al Barsha 2, Dubai', slot: '16:15', customer: 'Yusuf Rahman', miss: 0.2 },
  { n: 2, stage: 'awaiting', back: 1, bookingId: 'CCB-H1Q7ZA', main: 'demo-k', car: ['2022', 'Toyota', 'Land Cruiser'], pkg: 'premium', area: 'Al Barsha 1, Dubai', slot: '10:00', customer: 'Saeed Al Mansoori', miss: 0.22 },
  { n: 3, stage: 'reviewing', back: 2, bookingId: 'CCB-H3E8YC', main: 'demo-f', car: ['2022', 'Toyota', 'Land Cruiser'], pkg: 'standard', area: 'Mirdif, Dubai', slot: '11:45', customer: 'Omar Haddad', miss: 0.25 },
  { n: 4, stage: 'new', back: 4, bookingId: 'CCB-D4TR7A', main: 'demo-k', car: ['2021', 'Porsche', 'Cayenne'], pkg: 'premium', area: 'Jumeirah 1, Dubai', slot: '11:00', customer: 'Hind Al Marri', miss: 0.24 },
  { n: 5, stage: 'reading', back: 6, bookingId: 'CCB-D5TR8B', main: 'demo-f', car: ['2023', 'BMW', 'X5'], pkg: 'premium', area: 'Dubai Marina, Dubai', slot: '14:30', customer: 'Arjun Mehta', miss: 0.26 },
  { n: 6, stage: 'read', back: 9, bookingId: 'CCB-D6TR9C', main: 'demo-k', car: ['2019', 'Nissan', 'Patrol'], pkg: 'premium', area: 'Mirdif, Dubai', slot: '10:30', customer: 'Khalfan Obaid', miss: 0.3 },
]

const NAMES: Record<string, string> = { 'demo-k': 'Khalid', 'demo-f': 'Fahad', 'demo-a': 'Abdullah', 'demo-inspector': 'Ronit' }

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+04:00`).toISOString()
const plusMinutes = (iso: string, n: number) => new Date(Date.parse(iso) + n * 60_000).toISOString()

/** The booking a session plan inspects: the live demo booking when it exists, else a stand-in. */
function planBooking(p: SessionPlan): SessionBooking {
  const live = demoBookingsState().bookings.find((b) => b.id === p.bookingId)
  if (live) return live
  const [address, emirate] = p.area.split(', ')
  return {
    id: p.bookingId,
    inspection_date: addDays(dubaiToday(), -p.back),
    slot_time: p.slot,
    car_make: p.car[1],
    car_model: p.car[2],
    car_year: p.car[0],
    vin: null,
    plate_number: null,
    address: p.area,
    emirate: emirate ?? address,
    package_id: p.pkg,
    customer_source: 'google',
    assigned_inspector: p.main,
    booking_status: 'report_sent',
    report_id: null,
    customer_name: p.customer,
    customer_phone: '+971 50 555 0100',
    customer_email: null,
    payment_method: 'online',
    cash_collected_at: null,
    total_price: 399,
    hold_inspector: null,
    hold_expires_at: null,
  }
}

/** Stand-in booking data for a session whose booking isn't in the bookings demo. */
export function demoSessionBookingSnapshot(id: string): SessionBooking | null {
  const p = SESSION_PLAN.find((x) => x.bookingId === id)
  return p ? planBooking(p) : null
}

const DEMO_PHOTO = (id: string, sectionId: string): PhotoRef => ({ id, url: '/cover-car.png', path: `demo/${id}.png`, sectionId })

/** A fully filled report (what a submitted session report looks like). */
function sessionReport(p: SessionPlan, b: SessionBooking, side: 'main' | 'trainee', checklist: ChecklistData, status: InspectionReport['status']): InspectionReport {
  const who = side === 'main' ? (b.assigned_inspector ?? p.main) : DEMO_TRAINEE
  const pkg = b.package_id
  const score = overallScore(pkg, checklist)
  const started = at(b.inspection_date, b.slot_time)
  const done = status === 'completed' ? plusMinutes(started, side === 'main' ? 95 : 110) : null
  const vin = b.vin ?? `SES${String(p.n).padStart(14, '0')}`
  const plate = b.plate_number ?? `Dubai ${['C', 'K', 'M', 'R', 'B', 'A'][p.n % 6]} ${41200 + p.n * 7}`
  const r: InspectionReport = {
    id: `demo-ts-${p.n}-${side}`,
    report_reference: `CCR-${b.inspection_date.slice(0, 4)}-${String(800 + p.n * 2 + (side === 'main' ? 0 : 1)).padStart(4, '0')}`,
    public_id: generatePublicId(),
    inspector_id: who,
    status,
    package_type: pkg,
    customer_name: b.customer_name,
    customer_phone: b.customer_phone,
    customer_email: b.customer_email,
    vehicle_make: b.car_make,
    vehicle_model: b.car_model,
    vehicle_year: b.car_year,
    vin: status === 'completed' ? vin : null,
    plate_number: status === 'completed' ? plate : null,
    odometer: status === 'completed' ? `${(48 + p.n * 9) * 1000} km` : null,
    regional_specs: status === 'completed' ? 'GCC' : null,
    transmission: status === 'completed' ? 'Automatic' : null,
    fuel_type: status === 'completed' ? 'Petrol' : null,
    engine_size: status === 'completed' ? (pkg === 'standard' ? '2.5L' : '4.0L V8') : null,
    exterior_colour: status === 'completed' ? ['White', 'Black', 'Silver', 'Grey'][p.n % 4] : null,
    inspection_location: !b.emirate || b.address.toLowerCase().includes(b.emirate.toLowerCase()) ? b.address || b.emirate : `${b.address}, ${b.emirate}`,
    inspection_date: b.inspection_date,
    inspection_time: b.slot_time,
    main_vehicle_image_url: null,
    overall_condition: status === 'completed' ? scoreBand(score) : null,
    buyer_recommendation: status === 'completed' ? recommendationFromScore(score) : null,
    inspector_summary:
      status === 'completed'
        ? side === 'main'
          ? `The ${b.car_make} ${b.car_model} is in fair order for its age, with the findings below to budget for before purchase.`
          : `Independent training report. The main concerns are recorded in the checklist.`
        : null,
    price_negotiation_notes: null,
    hide_branding: false,
    report_brand: 'crescent',
    checklist,
    critical_findings: [],
    photos: status === 'completed' ? [DEMO_PHOTO(`demo-ts-${p.n}-${side}-ext`, 'gallery-exterior'), DEMO_PHOTO(`demo-ts-${p.n}-${side}-int`, 'gallery-interior')] : [],
    counts: computeCounts(pkg, checklist),
    created_at: plusMinutes(started, -10),
    updated_at: done ?? new Date().toISOString(),
    completed_at: done,
    report_role: side === 'main' ? 'customer' : 'training',
    training_session_id: `demo-ts-${p.n}`,
  }
  r.critical_findings = mergeFindings(pkg, checklist, [])
  return r
}

/** Abdullah's half-finished draft for the in-progress session: the first sections answered, the rest blank. */
function draftChecklist(pkg: PackageType): ChecklistData {
  const list = blankSessionChecklist(pkg)
  const sections = getScoredSections(pkg)
  for (const s of sections.slice(0, 3)) for (const i of s.items) list[s.id][i.id] = { status: 'pass' }
  const ext = sections.find((s) => s.id === 'exterior')
  const scratch = ext?.items.find((i) => i.id === 'scratches')
  if (ext && scratch) list[ext.id][scratch.id] = { status: 'minor', comment: 'Light scratches on the rear bumper corner' }
  return list
}

const sg = globalThis as unknown as {
  __crescentTrainingSessionReportsV1?: InspectionReport[]
  __crescentTrainingSessionsV1?: DemoSessionsState
}

/** Every demo session report (seeded into the demo report store by lib/demo.ts). */
export function trainingSessionDemoReports(): InspectionReport[] {
  if (sg.__crescentTrainingSessionReportsV1) return sg.__crescentTrainingSessionReportsV1
  const out: InspectionReport[] = []
  for (const p of SESSION_PLAN) {
    const b = planBooking(p)
    if (p.stage === 'progress') {
      out.push(sessionReport(p, b, 'trainee', draftChecklist(b.package_id), 'draft'))
      continue
    }
    const { refList, otherList } = pairChecklists(b.package_id, rand(100 + p.n * 17), p.miss)
    out.push(sessionReport(p, b, 'main', refList, 'completed'))
    out.push(sessionReport(p, b, 'trainee', otherList, 'completed'))
  }
  sg.__crescentTrainingSessionReportsV1 = out
  return out
}

export interface DemoSessionsState {
  sessions: SessionRow[]
  reviews: ReviewRow[]
  releases: ReleaseRow[]
  acks: AckRow[]
}

/** The trainer's reason for a decision, written the way Khalid would. */
function reasonFor(i: CompareItem, d: ReviewDecision, main: string): string {
  const note = (i.ref?.note || '').replace(/\.$/, '')
  if (d === 'recheck') return 'Photos don’t settle it either way — we look at this together on the next car.'
  if (i.verdict === 'missed') {
    return d === 'main'
      ? `${main} recorded it${note ? `: ${note.toLowerCase()}` : ''}. Check ${i.title.toLowerCase()} every time, even when the car looks clean.`
      : 'Borderline: it wasn’t clear on the day, so passing it was a fair call.'
  }
  if (i.verdict === 'over') {
    if (d === 'main') return `${i.title} is within normal wear for the age and mileage — not a fault. Record only what you can show in a photo.`
    if (d === 'trainee') return `Good catch — this should be on the customer report. ${main} missed it.`
    return 'Both acceptable: borderline wear, either call is defensible.'
  }
  return d === 'main'
    ? `Grade this ${i.ref?.label ?? ''}: ${i.ref?.tone === 'major' ? 'it needs repair before purchase, so the buyer must budget for it' : 'it is cosmetic or minor wear, not a repair the buyer must plan for'}.`
    : `Your grading is right here: ${i.other?.label ?? ''} fits what the photos show.`
}

function decide(i: CompareItem, k: number): ReviewDecision {
  if (i.verdict === 'missed') return k % 7 === 3 ? 'both' : 'main'
  if (i.verdict === 'over') return (['main', 'trainee', 'both'] as const)[k % 3]
  return k % 5 === 4 ? 'recheck' : k % 2 ? 'trainee' : 'main'
}

function buildSessionsState(): DemoSessionsState {
  const reports = new Map(trainingSessionDemoReports().map((r) => [r.id, r]))
  const state: DemoSessionsState = { sessions: [], reviews: [], releases: [], acks: [] }
  for (const p of SESSION_PLAN) {
    const b = planBooking(p)
    const id = `demo-ts-${p.n}`
    const main = b.assigned_inspector ?? p.main
    const mainRep = reports.get(`${id}-main`) ?? null
    const traineeRep = reports.get(`${id}-trainee`) ?? null
    const created = at(addDays(b.inspection_date, -3), '18:20')
    const row: SessionRow = {
      id,
      booking_id: b.id,
      main_inspector_id: main,
      trainee_id: DEMO_TRAINEE,
      main_report_id: mainRep?.id ?? null,
      trainee_report_id: traineeRep?.id ?? null,
      summary_draft: null,
      summary_source: null,
      summary_updated_at: null,
      created_by: 'demo-k',
      created_at: created,
      cancelled_at: null,
    }
    state.sessions.push(row)
    if (!mainRep || !traineeRep || p.stage === 'progress' || p.stage === 'awaiting') continue

    const items = compareChecklists(mainRep, traineeRep)
      .flatMap((s) => s.items)
      .filter(isDifference)
    const decidedAt = plusMinutes(traineeRep.completed_at ?? created, 240)
    const take = p.stage === 'reviewing' ? Math.ceil(items.length / 2) : items.length
    items.slice(0, take).forEach((i, k) => {
      const d = decide(i, k + p.n)
      state.reviews.push({ session_id: id, item_key: i.key, decision: d, reason: reasonFor(i, d, NAMES[main] ?? 'The main inspector'), decided_by: 'demo-k', updated_at: plusMinutes(decidedAt, k) })
    })
    if (p.stage === 'reviewing') continue

    // Released: the summary as the trainer saved it, frozen with the decisions.
    const input = {
      mainName: NAMES[main] ?? 'Inspector',
      traineeName: NAMES[DEMO_TRAINEE],
      car: [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' '),
      pkg: b.package_id === 'standard' ? 'Standard' : 'Premium',
      date: b.inspection_date,
      items: compareChecklists(mainRep, traineeRep).flatMap((s) => s.items),
      reviews: state.reviews.filter((r) => r.session_id === id),
      mainRecommendation: mainRep.buyer_recommendation,
      traineeRecommendation: traineeRep.buyer_recommendation,
    }
    const text = templateSummary(input)
    row.summary_draft = text
    row.summary_source = 'template'
    row.summary_updated_at = plusMinutes(decidedAt, 60)
    const { snapshot, required } = buildSnapshot(input, text)
    const releasedAt = plusMinutes(decidedAt, 90)
    const revisions = p.stage === 'read' ? 2 : 1
    for (let rev = 1; rev <= revisions; rev++) {
      const rel: ReleaseRow = {
        id: `${id}-r${rev}`,
        session_id: id,
        revision: rev,
        released_by: rev === 1 ? 'demo-k' : 'demo-inspector',
        released_at: plusMinutes(releasedAt, (rev - 1) * 24 * 60),
        summary_snapshot: snapshot,
        required_sections: required,
        opened_at: null,
        read_at: null,
      }
      const latest = rev === revisions
      if (latest && (p.stage === 'reading' || p.stage === 'read')) rel.opened_at = plusMinutes(rel.released_at, 300)
      if (latest && p.stage === 'reading') state.acks.push({ release_id: rel.id, section_key: 'summary', acknowledged_at: plusMinutes(rel.opened_at!, 4) })
      if (latest && p.stage === 'read') {
        required.forEach((key, k) => state.acks.push({ release_id: rel.id, section_key: key, acknowledged_at: plusMinutes(rel.opened_at!, 3 + k * 2) }))
        rel.read_at = plusMinutes(rel.opened_at!, 4 + required.length * 2)
      }
      state.releases.push(rel)
    }
  }
  return state
}

/** The mutable preview store of sessions, decisions, releases and acknowledgements. */
export function trainingSessionsDemo(): DemoSessionsState {
  if (!sg.__crescentTrainingSessionsV1) sg.__crescentTrainingSessionsV1 = buildSessionsState()
  return sg.__crescentTrainingSessionsV1
}

// ── Preview writes (the actions' demo branch) ────────────────────────────────

let seq = 0
const demoId = (prefix: string) => `demo-${prefix}-${Date.now().toString(36)}${(seq++).toString(36)}`

export function demoCreateSession(bookingId: string, mainId: string, traineeId: string, by: string, mainReportId: string | null): SessionRow {
  const row: SessionRow = {
    id: demoId('ts'),
    booking_id: bookingId,
    main_inspector_id: mainId,
    trainee_id: traineeId,
    main_report_id: mainReportId,
    trainee_report_id: null,
    summary_draft: null,
    summary_source: null,
    summary_updated_at: null,
    created_by: by,
    created_at: new Date().toISOString(),
    cancelled_at: null,
  }
  trainingSessionsDemo().sessions.push(row)
  return row
}

export function demoSessionRow(id: string): SessionRow | null {
  return trainingSessionsDemo().sessions.find((s) => s.id === id) ?? null
}

export function demoCancelSession(id: string): void {
  const s = demoSessionRow(id)
  if (!s || s.cancelled_at) return
  s.cancelled_at = new Date().toISOString()
  s.main_report_id = null
}

/** Claim a side's report slot; returns the report id that holds it (ours or an earlier one). */
export function demoClaimSessionReport(id: string, side: 'main' | 'trainee', reportId: string): string | null {
  const s = demoSessionRow(id)
  if (!s) return null
  const key = side === 'main' ? 'main_report_id' : 'trainee_report_id'
  if (!s[key]) s[key] = reportId
  return s[key]
}

export function demoSaveReview(sessionId: string, itemKey: string, decision: ReviewDecision, reason: string, by: string): ReviewRow {
  const st = trainingSessionsDemo()
  const now = new Date().toISOString()
  const cur = st.reviews.find((r) => r.session_id === sessionId && r.item_key === itemKey)
  if (cur) {
    cur.decision = decision
    cur.reason = reason
    cur.decided_by = by
    cur.updated_at = now
    return cur
  }
  const row: ReviewRow = { session_id: sessionId, item_key: itemKey, decision, reason, decided_by: by, updated_at: now }
  st.reviews.push(row)
  return row
}

export function demoDeleteReview(sessionId: string, itemKey: string): void {
  const st = trainingSessionsDemo()
  st.reviews = st.reviews.filter((r) => !(r.session_id === sessionId && r.item_key === itemKey))
}

export function demoSaveSummary(sessionId: string, text: string, source: SummarySource): string | null {
  const s = demoSessionRow(sessionId)
  if (!s) return null
  s.summary_draft = text
  s.summary_source = source
  s.summary_updated_at = new Date().toISOString()
  return s.summary_updated_at
}

export function demoRelease(sessionId: string, snapshot: ReleaseSnapshot, required: string[], by: string): ReleaseRow {
  const st = trainingSessionsDemo()
  const revision = Math.max(0, ...st.releases.filter((r) => r.session_id === sessionId).map((r) => r.revision)) + 1
  const row: ReleaseRow = {
    id: `${sessionId}-r${revision}-${Date.now().toString(36)}`,
    session_id: sessionId,
    revision,
    released_by: by,
    released_at: new Date().toISOString(),
    summary_snapshot: snapshot,
    required_sections: required,
    opened_at: null,
    read_at: null,
  }
  st.releases.push(row)
  return row
}

/** Mirrors training_feedback_mark(): only the latest release; read needs every acknowledgement. */
export function demoMarkRelease(releaseId: string, traineeId: string, state: 'opened' | 'read'): { at?: string; error?: string } {
  const st = trainingSessionsDemo()
  const rel = st.releases.find((r) => r.id === releaseId)
  const s = rel ? demoSessionRow(rel.session_id) : null
  if (!rel || !s || s.trainee_id !== traineeId) return { error: 'FORBIDDEN' }
  if (st.releases.some((r) => r.session_id === rel.session_id && r.revision > rel.revision)) return { error: 'SUPERSEDED' }
  if (state === 'opened') {
    rel.opened_at ??= new Date().toISOString()
    return { at: rel.opened_at }
  }
  if (!rel.opened_at) return { error: 'NOT_OPENED' }
  const acked = new Set(st.acks.filter((a) => a.release_id === releaseId).map((a) => a.section_key))
  if (rel.required_sections.some((k) => !acked.has(k))) return { error: 'ACK_MISSING' }
  rel.read_at ??= new Date().toISOString()
  return { at: rel.read_at }
}

export function demoAck(releaseId: string, traineeId: string, key: string): { error?: string } {
  const st = trainingSessionsDemo()
  const rel = st.releases.find((r) => r.id === releaseId)
  const s = rel ? demoSessionRow(rel.session_id) : null
  if (!rel || !s || s.trainee_id !== traineeId) return { error: 'FORBIDDEN' }
  if (!rel.opened_at || rel.read_at || !rel.required_sections.includes(key)) return { error: 'NOT_ALLOWED' }
  if (st.releases.some((r) => r.session_id === rel.session_id && r.revision > rel.revision)) return { error: 'SUPERSEDED' }
  if (!st.acks.some((a) => a.release_id === releaseId && a.section_key === key)) st.acks.push({ release_id: releaseId, section_key: key, acknowledged_at: new Date().toISOString() })
  return {}
}

/** linkReportToSession, preview: tie the booking's customer report to its live session. */
export async function demoLinkMainReport(bookingId: string, reportId: string): Promise<string | null> {
  const s = trainingSessionsDemo().sessions.find((x) => x.booking_id === bookingId && !x.cancelled_at)
  if (!s || (s.main_report_id && s.main_report_id !== reportId) || s.trainee_report_id === reportId) return null
  s.main_report_id = reportId
  const { demoGetReport, demoSaveReport } = await import('./demo')
  const r = demoGetReport(reportId)
  // Reassigned booking: the report's author is the main inspector now.
  if (r?.inspector_id && r.inspector_id !== s.trainee_id) s.main_inspector_id = r.inspector_id
  if (r) {
    demoSaveReport(reportId, {
      report_role: 'customer',
      training_session_id: s.id,
      ...(r.status === 'draft' && isUntouchedSeed(r.package_type, r.checklist) ? { checklist: blankSessionChecklist(r.package_type) } : {}),
    })
  }
  return s.id
}
