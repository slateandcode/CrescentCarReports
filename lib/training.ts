import type { SupabaseClient } from '@supabase/supabase-js'
import { IS_DEMO } from '@/lib/env'
import { SAME_JOB_DAYS, carIdentity, groupSameCar, sameCar } from '@/lib/same-car'
import { fetchAll, isMissingSchema } from '@/lib/supabase/fetch-all'
import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { addYm, dubaiToday, isYm, monthLabel, monthName, type MonthNav, type PayRole } from '@/lib/payroll'
import { getScoredSections, getTemplate } from '@/lib/report-templates'
import { isCustomItem } from '@/lib/report-items'
import {
  CONDITION_LABEL,
  RECOMMENDATION_LABEL,
  STATUS_SHORT,
  effectiveStatus,
  itemComment,
  itemNote,
  itemStatus,
  mergeFindings,
  normalizeRecommendation,
  overallScore,
  sectionScores,
  seedDefaultChecklist,
} from '@/lib/report-utils'
import { PAINT_PANELS, PAINT_SECTION_ID, PAINT_SHORT, generateAccidentComment } from '@/lib/issues'
import { JOB_MINUTES, googleMapsUrl, hmToMinutes, jobTypeOf, timeLabel, weekdayOf, WEEKDAYS, type Booking } from '@/lib/booking-types'
import { PHOTO_BUCKET, normalizePhoneForWa } from '@/lib/utils'
import type {
  AnyRecommendation,
  ChecklistData,
  ChecklistItemState,
  CriticalFinding,
  InspectionReport,
  OverallCondition,
  PackageType,
  PaintCondition,
  ReportStatus,
  Severity,
} from '@/lib/report-types'
import { B2B_ACCOUNTS, isB2B } from '@/lib/b2b-accounts'

/**
 * Training & QA (/training).
 *
 * Two sources of paired inspections:
 *
 * 1. Training SESSIONS (migration 037, the source of truth going forward).
 *    The CEO or manager assigns a trainee to an upcoming, confirmed booking;
 *    the booking's inspector is the main inspector. Both write an independent
 *    report (report_role 'customer' / 'training', training_session_id set),
 *    every checklist item answered. Once both are submitted the reports are
 *    compared item by item, the trainer decides every difference with a
 *    reason, and releases the feedback; the trainee opens it, acknowledges
 *    the summary and every reviewed section, and marks it read.
 *
 * 2. PAST PAIRS, inferred from existing data (read-only history):
 *    • Completed reports with no session are grouped into one inspection per
 *      car with lib/same-car.ts (VIN, else plate, within 2 days).
 *    • A group with reports by two or more different people is paired.
 *    • The reference is the author of the earliest report whose pay role is
 *      not 'trainee' (lib/payroll.ts: the same person payroll pays as primary
 *      inspector; no pay settings = inspector). Everyone else on the car is
 *      compared against it, one pair each (their latest report on the car).
 *    • A pair belongs to the month of the reference report.
 *
 * Agreement / similarity = checklist items where both answered the same ÷
 * items both answered (the paint map counts as items too). Catch rate = items
 * the reference flagged (Minor/Major, non-original paint) that the other also
 * flagged.
 *
 * Inspectors and trainees can only read their own reports under RLS, so their
 * views read through the service client and only data they're part of ever
 * leaves this module (same pattern as My salary). The trainee never sees a
 * session's comparison or decisions before release: they read the frozen
 * release snapshot.
 */

// ── Types ────────────────────────────────────────────────────────────────────

export interface Viewer {
  id: string
  /** CEO or manager (profile role 'admin'): sees and reviews everything. */
  admin: boolean
  /** Latest payroll pay role is 'trainee'. */
  trainee?: boolean
  name?: string
}

/** Lean list row. */
export interface TrainingReport {
  id: string
  inspector_id: string | null
  vin: string | null
  plate_number: string | null
  inspection_date: string
  completed_at: string | null
  vehicle_year: string | number | null
  vehicle_make: string | null
  vehicle_model: string | null
  package_type: PackageType | null
  inspection_location: string | null
  report_reference: string | null
  /** Migration 037: set when the report belongs to a training session. */
  training_session_id?: string | null
}

/** What the comparison needs on top of the list row. */
export interface TrainingDetail {
  id: string
  package_type: PackageType | null
  checklist: ChecklistData | null
  critical_findings: CriticalFinding[] | null
  overall_condition: OverallCondition | null
  buyer_recommendation: AnyRecommendation | null
  inspector_summary?: string | null
  // Vehicle details each side recorded (the compare header, v318).
  odometer?: string | null
  transmission?: string | null
  engine_size?: string | null
  fuel_type?: string | null
  regional_specs?: string | null
}

export type TrainingFullReport = TrainingReport & TrainingDetail & { status?: string }

export interface TrainingPerson {
  id: string
  full_name: string
  role: string
}

export interface TrainingSetting {
  inspector_id: string
  effective_from: string
  pay_role: PayRole
}

export type Tone = 'pass' | 'minor' | 'major' | 'na'
export type Verdict = 'match' | 'missed' | 'over' | 'different' | 'one-sided'

/** A checklist photo behind an answer (v298 photo evidence). `url` is signed fresh for the page that shows it. */
export interface EvidencePhoto {
  path: string
  url: string
  caption: string | null
}

export interface Answer {
  /** Raw value compared ('pass', 'minor', 'repainted'…). */
  value: string
  label: string
  tone: Tone
  note: string
  /** The item's photos on this side, when it has any (never frozen into a release). */
  photos?: EvidencePhoto[]
}

export interface CompareItem {
  key: string
  sectionId: string
  section: string
  title: string
  ref: Answer | null
  other: Answer | null
  verdict: Verdict
  /** How far apart the answers are — orders "Biggest gaps". */
  gap: number
}

export interface CompareSection {
  id: string
  title: string
  items: CompareItem[]
  compared: number
  matched: number
  disagreements: number
}

export interface PairPerson {
  id: string
  name: string
  trainee: boolean
}

export interface PairStats {
  compared: number
  matched: number
  agreement: number | null
  disagreements: number
  missed: number
  over: number
  different: number
  oneSided: number
  /** Items the reference flagged, and how many of those the other flagged too. */
  refFlags: number
  caught: number
  catchRate: number | null
  verdictDiffers: boolean
}

export interface PairRow extends PairStats {
  id: string
  /** Where the row opens: a session's page, or a past pair's side-by-side. */
  href: string
  /** True for a training session (false = a past pair inferred from reports). */
  session: boolean
  /** The reference report's id (counts cars). */
  refReportId: string
  date: string
  car: string
  /** Plate, else the VIN's last 6. */
  tag: string | null
  pkg: string
  ref: PairPerson
  other: PairPerson
}

export interface PersonCard {
  id: string
  name: string
  trainee: boolean
  pairs: number
  agreement: number | null
  /** Same figure for the month before; null when they had no pairs then. */
  previous: number | null
  catchRate: number | null
  missed: number
  disagreements: number
  /** Agreement per pair, oldest first (last month + this month, up to 10). */
  spark: number[]
  topMissed: { title: string; count: number }[]
}

export interface TrainingKpis {
  pairs: number
  cars: number
  agreement: number | null
  previous: number | null
  catchRate: number | null
  disagreements: number
  missed: number
  over: number
  /** Pairs whose recommendation or condition differ. */
  verdicts: number
  trainees: number
  people: number
}

export interface TrainingPage extends MonthNav {
  scope: 'all' | 'mine'
  pairs: PairRow[]
  people: PersonCard[]
  kpis: TrainingKpis
  /** ?person= filter, when it matches someone in this month's pairs. */
  person: PersonCard | null
}

export interface CompareSide {
  reportId: string
  reference: string | null
  person: PairPerson
  canOpen: boolean
  score: number | null
  condition: string | null
  recommendation: string | null
  /** Items this side answered Pass (paint panels: Original) — beside Minor / Major on the compare header. */
  passed: number
  minor: number
  major: number
  summary: string | null
  /** What this side recorded about the car (v318 vehicle comparison); null = not recorded. */
  vehicle: VehicleDetails
}

export interface VehicleDetails {
  mileage: string | null
  transmission: string | null
  engine: string | null
  specs: string | null
  vin: string | null
}

export interface FindingRow {
  title: string
  severity: Severity
  section: string | null
}

/** v296 "Section scores": one compared section, each side's score and how many statuses match. */
export interface SectionScoreRow {
  id: string
  title: string
  /** Section score out of 100 on each side; null when that side graded nothing there (the paint map always: it scores inside Exterior). */
  ref: number | null
  other: number | null
  matched: number
  compared: number
}

export interface PairComparison extends PairStats {
  id: string
  date: string
  car: string
  vin: string | null
  plate: string | null
  location: string | null
  pkg: string
  ref: CompareSide
  other: CompareSide
  conditionDiffers: boolean
  recommendationDiffers: boolean
  gaps: CompareItem[]
  sections: CompareSection[]
  /** Per compared section: both scores and the statuses that match (session page). */
  sectionScores: SectionScoreRow[]
  findings: { refOnly: FindingRow[]; otherOnly: FindingRow[] }
}

// ── Comparison engine (pure) ─────────────────────────────────────────────────

const RANK: Record<Tone, number | null> = { pass: 0, minor: 1, major: 2, na: null }
const SHORT_SECTION: Record<string, string> = {
  'accident-history': 'Accident history',
  exterior: 'Exterior',
  [PAINT_SECTION_ID]: 'Paint map',
  interior: 'Interior',
  'tyres-brakes': 'Tyres & brakes',
  'engine-bay': 'Engine bay',
  'underbody-transmission': 'Underbody & transmission',
  'suspension-steering': 'Suspension & steering',
  'electrical-obd': 'Electrical & OBD',
}
export const sectionShort = (id: string, fallback = 'Other') => SHORT_SECTION[id] ?? fallback

const PKG_LABEL: Record<PackageType, string> = { standard: 'Standard', comprehensive: 'Comprehensive', premium: 'Premium', supercar: 'Supercar' }
const pkgOf = (p: PackageType | null | undefined): PackageType => (p && p in PKG_LABEL ? p : 'standard')

/** Copies of the item's photos (never the report's own objects: their urls get re-signed). */
function evidenceOf(state: ChecklistItemState | undefined): EvidencePhoto[] | undefined {
  const list = (state?.photos ?? []).filter((p) => p && (p.path || p.url)).map((p) => ({ path: p.path ?? '', url: p.url ?? '', caption: p.caption?.trim() || null }))
  return list.length ? list : undefined
}

function statusAnswer(state: ChecklistItemState | undefined): Answer {
  const s = effectiveStatus(state)
  const note = [itemComment(state), itemNote(state), state?.affectedArea?.trim() ? `Area: ${state.affectedArea.trim()}` : ''].filter(Boolean).join(' · ')
  return { value: s, label: STATUS_SHORT[s], tone: s, note, photos: evidenceOf(state) }
}

function paintAnswer(state: ChecklistItemState | undefined): Answer {
  const p: PaintCondition = state?.paint ?? 'original'
  return { value: p, label: PAINT_SHORT[p] ?? p, tone: p === 'original' ? 'pass' : 'minor', note: itemNote(state), photos: evidenceOf(state) }
}

/** An answer without its photos (release snapshots, match lists). */
const bareAnswer = (a: Answer | null): Answer | null => (a ? { value: a.value, label: a.label, tone: a.tone, note: a.note } : null)
/** An item without its photos. */
export const withoutPhotos = <T extends CompareItem>(i: T): T => ({ ...i, ref: bareAnswer(i.ref), other: bareAnswer(i.other) })

/**
 * Fresh signed URLs for the evidence photos a page shows: the report-photos
 * bucket is private (013) and the stored urls expire. Read as the service role
 * — the caller has already decided the viewer may see both reports. Never
 * throws; on failure the stored urls stay. Demo photos aren't in Storage.
 */
async function signEvidence(items: CompareItem[]): Promise<void> {
  if (IS_DEMO) return
  const photos = items.flatMap((i) => [...(i.ref?.photos ?? []), ...(i.other?.photos ?? [])]).filter((p) => p.path)
  if (!photos.length) return
  try {
    const db = isServiceConfigured() ? createServiceClient() : await createClient()
    const { data, error } = await db.storage.from(PHOTO_BUCKET).createSignedUrls([...new Set(photos.map((p) => p.path))], 60 * 60 * 24)
    if (error || !data) return
    const signed = new Map(data.filter((d) => d.path && d.signedUrl && !d.error).map((d) => [d.path as string, d.signedUrl]))
    for (const p of photos) p.url = signed.get(p.path) ?? p.url
  } catch (e) {
    console.error('[training] photo signing failed', e)
  }
}

const flagged = (a: Answer) => (RANK[a.tone] ?? 0) > 0

function judge(ref: Answer | null, other: Answer | null): { verdict: Verdict; gap: number } {
  if (!ref || !other) return { verdict: 'one-sided', gap: 0 }
  if (ref.value === other.value) return { verdict: 'match', gap: 0 }
  const diff = Math.abs((RANK[ref.tone] ?? 0) - (RANK[other.tone] ?? 0)) || 0.5
  if (flagged(ref) && !flagged(other)) return { verdict: 'missed', gap: diff + 0.5 }
  if (!flagged(ref) && flagged(other)) return { verdict: 'over', gap: diff }
  return { verdict: 'different', gap: diff }
}

/** Every item either report's package covers, in report order, with both answers. */
export function compareChecklists(ref: TrainingDetail, other: TrainingDetail): CompareSection[] {
  const has = (pkg: PackageType) => new Set(getScoredSections(pkg).flatMap((s) => s.items.map((i) => `${s.id}:${i.id}`)))
  const inRef = has(pkgOf(ref.package_type))
  const inOther = has(pkgOf(other.package_type))
  const rc = ref.checklist ?? {}
  const oc = other.checklist ?? {}
  const out: CompareSection[] = []

  const section = (id: string, title: string, items: CompareItem[]) => {
    const compared = items.filter((i) => i.verdict !== 'one-sided').length
    const matched = items.filter((i) => i.verdict === 'match').length
    out.push({ id, title, items, compared, matched, disagreements: compared - matched })
  }

  // Master order: the Premium template holds every scored section and item.
  for (const s of getTemplate('premium').sections) {
    if (!s.scored) continue
    const title = sectionShort(s.id, s.title)
    const items: CompareItem[] = []
    for (const it of s.items) {
      const key = `${s.id}:${it.id}`
      const a = inRef.has(key) ? statusAnswer(rc[s.id]?.[it.id]) : null
      const b = inOther.has(key) ? statusAnswer(oc[s.id]?.[it.id]) : null
      if (!a && !b) continue
      items.push({ key, sectionId: s.id, section: title, title: it.title, ref: a, other: b, ...judge(a, b) })
    }
    if (items.length) section(s.id, title, items)

    // The paint map sits right after Exterior, as on the report.
    if (s.id === 'exterior') {
      const paint = PAINT_PANELS.map((p): CompareItem => {
        const a = paintAnswer(rc[PAINT_SECTION_ID]?.[p.id])
        const b = paintAnswer(oc[PAINT_SECTION_ID]?.[p.id])
        return { key: `${PAINT_SECTION_ID}:${p.id}`, sectionId: PAINT_SECTION_ID, section: 'Paint map', title: p.label, ref: a, other: b, ...judge(a, b) }
      })
      section(PAINT_SECTION_ID, 'Paint map', paint)
    }
  }
  return out
}

const sameText = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

function statsOf(sections: CompareSection[], ref: TrainingDetail, other: TrainingDetail): PairStats {
  const items = sections.flatMap((s) => s.items)
  const count = (v: Verdict) => items.filter((i) => i.verdict === v).length
  const compared = items.length - count('one-sided')
  const matched = count('match')
  const refFlags = items.filter((i) => i.ref && i.other && flagged(i.ref)).length
  const caught = items.filter((i) => i.ref && i.other && flagged(i.ref) && flagged(i.other)).length
  const recA = normalizeRecommendation(ref.buyer_recommendation)
  const recB = normalizeRecommendation(other.buyer_recommendation)
  return {
    compared,
    matched,
    agreement: compared ? matched / compared : null,
    disagreements: compared - matched,
    missed: count('missed'),
    over: count('over'),
    different: count('different'),
    oneSided: count('one-sided'),
    refFlags,
    caught,
    catchRate: refFlags ? caught / refFlags : null,
    verdictDiffers:
      (!!recA && !!recB && recA !== recB) || (!!ref.overall_condition && !!other.overall_condition && ref.overall_condition !== other.overall_condition),
  }
}

/** Findings one side recorded that the other didn't (auto findings = Major items). */
function findingDiff(ref: TrainingDetail, other: TrainingDetail) {
  const all = (d: TrainingDetail) => mergeFindings(pkgOf(d.package_type), d.checklist ?? {}, d.critical_findings ?? [])
  const a = all(ref)
  const b = all(other)
  const keys = (list: CriticalFinding[]) => new Set(list.flatMap((f) => [f.sourceItemId ?? '', sameText(f.title)].filter(Boolean)))
  const ka = keys(a)
  const kb = keys(b)
  const only = (list: CriticalFinding[], against: Set<string>): FindingRow[] =>
    list
      .filter((f) => !(f.sourceItemId && against.has(f.sourceItemId)) && !against.has(sameText(f.title)))
      .map((f) => ({ title: f.title, severity: f.severity, section: f.section ?? null }))
  return { refOnly: only(a, kb), otherOnly: only(b, ka) }
}

// ── Pairing ──────────────────────────────────────────────────────────────────

/** The setting in force for `ym` (lib/payroll.ts settingFor). */
function roleFor(settings: TrainingSetting[], id: string, ym: string): PayRole {
  let best: TrainingSetting | null = null
  for (const s of settings) {
    if (s.inspector_id !== id || s.effective_from > `${ym}-01`) continue
    if (!best || s.effective_from > best.effective_from) best = s
  }
  return best?.pay_role ?? 'inspector'
}

/** Whether `id`'s pay role in force today is trainee. */
function traineeToday(settings: TrainingSetting[], id: string): boolean {
  const today = dubaiToday()
  let best: TrainingSetting | null = null
  for (const s of settings) {
    if (s.inspector_id !== id || s.effective_from > today) continue
    if (!best || s.effective_from > best.effective_from) best = s
  }
  return best?.pay_role === 'trainee'
}

const byTime = (a: TrainingReport, b: TrainingReport) =>
  a.inspection_date.localeCompare(b.inspection_date) || (a.completed_at ?? '').localeCompare(b.completed_at ?? '') || a.id.localeCompare(b.id)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const idOk = (id: string) => UUID.test(id) || (IS_DEMO && /^demo-[\w-]+$/.test(id))
export const pairKey = (refId: string, otherId: string) => `${refId}_${otherId}`

interface Pair {
  id: string
  ym: string
  ref: TrainingReport
  other: TrainingReport
  refTrainee: boolean
  otherTrainee: boolean
}

const traineeTest = (settings: TrainingSetting[]) => (r: TrainingReport) =>
  !!r.inspector_id && roleFor(settings, r.inspector_id, r.inspection_date.slice(0, 7)) === 'trainee'

function pairsOf(reports: TrainingReport[], settings: TrainingSetting[]): Pair[] {
  const isTrainee = traineeTest(settings)
  const out: Pair[] = []
  for (const group of groupSameCar(reports, (r) => ({ vin: r.vin, plate: r.plate_number, date: r.inspection_date }))) {
    const ordered = group.filter((r) => r.inspector_id).sort(byTime)
    if (new Set(ordered.map((r) => r.inspector_id)).size < 2) continue
    // Mirrors payroll's primary inspector; a car shared only by trainees falls back to the earliest.
    const lead = ordered.find((r) => !isTrainee(r)) ?? ordered[0]
    // Everyone is compared on their latest report (a redo replaces the first try) —
    // the lead too; their first report still sets the month.
    const latest = new Map<string, TrainingReport>()
    for (const r of ordered) latest.set(r.inspector_id!, r)
    const ref = latest.get(lead.inspector_id!)!
    for (const other of latest.values()) {
      if (other.inspector_id === ref.inspector_id) continue
      out.push({ id: pairKey(ref.id, other.id), ym: lead.inspection_date.slice(0, 7), ref, other, refTrainee: isTrainee(ref), otherTrainee: isTrainee(other) })
    }
  }
  return out
}

const vehicle = (r: Pick<TrainingReport, 'vehicle_year' | 'vehicle_make' | 'vehicle_model'>) =>
  [r.vehicle_year, r.vehicle_make, r.vehicle_model].filter(Boolean).join(' ') || 'Vehicle not entered'
const tagOf = (r: Pick<TrainingReport, 'plate_number' | 'vin'>) => r.plate_number?.trim() || (r.vin ? `…${r.vin.trim().slice(-6)}` : null)

// ── Reads ────────────────────────────────────────────────────────────────────

type Db = SupabaseClient
type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

const LIST_COLS =
  'id, inspector_id, vin, plate_number, inspection_date, completed_at, vehicle_year, vehicle_make, vehicle_model, package_type, inspection_location, report_reference'
const DETAIL_COLS = 'id, package_type, checklist, critical_findings, overall_condition, buyer_recommendation'

async function demo() {
  return import('./training-demo')
}

/** Admins read under RLS; an inspector's view needs other people's reports (see top). */
async function client(viewer: Viewer): Promise<Db | null> {
  if (IS_DEMO) return null
  if (!viewer.admin && isServiceConfigured()) return createServiceClient()
  return (await createClient()) as unknown as Db
}

async function readPeople(c: Db | null, ids?: string[]): Promise<TrainingPerson[]> {
  if (!c) return (await demo()).trainingDemoPeople()
  let q = c.from('inspector_profiles').select('id, full_name, role')
  if (ids) q = q.in('id', ids)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return (data as TrainingPerson[]) ?? []
}

async function readSettings(c: Db | null): Promise<TrainingSetting[]> {
  if (!c) return (await demo()).trainingDemoSettings()
  // Payroll is CEO-only under RLS (031): the manager's own client sees no rows,
  // which made nobody a trainee in his view. Pay roles are read as the service role.
  const db = isServiceConfigured() ? createServiceClient() : c
  const { data, error } = await db.from('payroll_settings').select('inspector_id, effective_from, pay_role')
  if (error) {
    // Before migration 029 there are no pay roles: everyone counts as an inspector.
    if (isMissingSchema(error)) return []
    throw new Error(error.message)
  }
  return (data as TrainingSetting[]) ?? []
}

/** Completed reports dated in [start, end), YYYY-MM-DD, that belong to no training session. */
async function readReports(c: Db | null, start: string, end: string): Promise<TrainingReport[]> {
  if (!c) return (await demo()).trainingDemoReports().filter((r) => r.inspection_date >= start && r.inspection_date < end)
  const run = (cols: string) =>
    fetchAll<TrainingReport>(
      (from, to) =>
        c
          .from('inspection_reports')
          .select(cols)
          .eq('status', 'completed')
          .not('inspection_date', 'is', null)
          .gte('inspection_date', start)
          .lt('inspection_date', end)
          .order('id')
          .range(from, to) as unknown as Page<TrainingReport>,
    )
  let { data, error } = await run(`${LIST_COLS}, training_session_id`)
  // Before migration 037 no report belongs to a session.
  if (error && isMissingSchema(error)) ({ data, error } = await run(LIST_COLS))
  if (error) throw new Error(error.message)
  return data.filter((r) => !r.training_session_id)
}

/** Checklists and verdicts for the paired reports only, 100 ids per request. */
async function readDetails(c: Db | null, ids: string[]): Promise<Map<string, TrainingDetail>> {
  const out = new Map<string, TrainingDetail>()
  if (!c) {
    const want = new Set(ids)
    for (const r of (await demo()).trainingDemoReports()) if (want.has(r.id)) out.set(r.id, r)
    return out
  }
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await c
      .from('inspection_reports')
      .select(DETAIL_COLS)
      .in('id', ids.slice(i, i + 100))
    if (error) throw new Error(error.message)
    for (const d of (data as TrainingDetail[]) ?? []) out.set(d.id, d)
  }
  return out
}

/** First month with a completed report (the viewer's own, for an inspector). */
async function firstMonth(c: Db | null, viewer: Viewer): Promise<string | null> {
  if (!c) {
    const rows = (await demo()).trainingDemoReports().filter((r) => viewer.admin || r.inspector_id === viewer.id)
    return (
      rows
        .map((r) => r.inspection_date)
        .sort()[0]
        ?.slice(0, 7) ?? null
    )
  }
  let q = c.from('inspection_reports').select('inspection_date').eq('status', 'completed').not('inspection_date', 'is', null)
  if (!viewer.admin) q = q.eq('inspector_id', viewer.id)
  const { data } = await q.order('inspection_date', { ascending: true }).limit(1).maybeSingle()
  return (data?.inspection_date as string | undefined)?.slice(0, 7) ?? null
}

const shiftDay = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Who is looking: admin from the profile, trainee from the pay role in force today. */
export async function resolveViewer(s: { id: string; profile: { role: string; full_name: string } }): Promise<Viewer> {
  const admin = s.profile.role === 'admin'
  const settings = await readSettings(IS_DEMO ? null : ((await createClient()) as unknown as Db))
  return { id: s.id, admin, trainee: !admin && traineeToday(settings, s.id), name: s.profile.full_name }
}

// ── Page data ────────────────────────────────────────────────────────────────

const avg = (rows: PairStats[]) => {
  const compared = rows.reduce((a, r) => a + r.compared, 0)
  return compared ? rows.reduce((a, r) => a + r.matched, 0) / compared : null
}
const catchOf = (rows: PairStats[]) => {
  const flags = rows.reduce((a, r) => a + r.refFlags, 0)
  return flags ? rows.reduce((a, r) => a + r.caught, 0) / flags : null
}

interface Scored {
  row: PairRow
  ym: string
  sections: CompareSection[]
}

/** Training dashboard for ?m=YYYY-MM (default: this Dubai month) and ?person=. */
export async function getTrainingPage(viewer: Viewer, sp: { m?: string; person?: string }): Promise<TrainingPage> {
  const c = await client(viewer)
  const max = dubaiToday().slice(0, 7)
  const first = (await firstMonth(c, viewer)) ?? max
  const min = first > max ? max : first
  const month = isYm(sp.m) ? (sp.m < min ? min : sp.m > max ? max : sp.m) : max
  const prev = addYm(month, -1)

  // A car can straddle a month boundary, so read a few days either side.
  const [people, settings, reports, sessionPairs] = await Promise.all([
    readPeople(c),
    readSettings(c),
    readReports(c, shiftDay(`${prev}-01`, -3), shiftDay(`${addYm(month, 1)}-01`, 3)),
    sessionPairRows(viewer, `${prev}-01`, `${addYm(month, 1)}-01`),
  ])
  const roleOf = new Map(people.map((p) => [p.id, p.role]))
  const nameOf = new Map(people.map((p) => [p.id, p.full_name]))
  const usable = reports.filter((r) => r.inspector_id && roleOf.get(r.inspector_id) !== 'developer')

  let pairs = pairsOf(usable, settings).filter((p) => p.ym === month || p.ym === prev)
  if (!viewer.admin) pairs = pairs.filter((p) => p.ref.inspector_id === viewer.id || p.other.inspector_id === viewer.id)

  const details = await readDetails(c, [...new Set(pairs.flatMap((p) => [p.ref.id, p.other.id]))])
  const person = (r: TrainingReport, trainee: boolean): PairPerson => ({ id: r.inspector_id!, name: nameOf.get(r.inspector_id!) ?? 'Inspector', trainee })

  const scored: Scored[] = [
    ...pairs.flatMap((p) => {
      const a = details.get(p.ref.id)
      const b = details.get(p.other.id)
      if (!a || !b) return []
      const sections = compareChecklists(a, b)
      const row: PairRow = {
        id: p.id,
        href: `/training/${encodeURIComponent(p.id)}`,
        session: false,
        refReportId: p.ref.id,
        date: p.ref.inspection_date,
        car: vehicle(p.ref),
        tag: tagOf(p.ref) ?? tagOf(p.other),
        pkg: PKG_LABEL[pkgOf(p.ref.package_type)],
        ref: person(p.ref, p.refTrainee),
        other: person(p.other, p.otherTrainee),
        ...statsOf(sections, a, b),
      }
      return [{ row, ym: p.ym, sections }]
    }),
    ...sessionPairs.filter((s) => s.ym === month || s.ym === prev),
  ]
  const order = (a: PairRow, b: PairRow) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)
  const now = scored.filter((s) => s.ym === month)
  const before = scored.filter((s) => s.ym === prev)

  // One card per person being compared this month.
  const ids = [...new Set(now.map((s) => s.row.other.id))]
  const cards: PersonCard[] = ids.map((id) => {
    const mine = now.filter((s) => s.row.other.id === id)
    const past = before.filter((s) => s.row.other.id === id)
    const misses = new Map<string, number>()
    for (const s of mine)
      for (const sec of s.sections)
        for (const it of sec.items) if (it.verdict === 'missed') misses.set(sec.title, (misses.get(sec.title) ?? 0) + 1)
    const rows = mine.map((s) => s.row)
    return {
      id,
      name: rows[0].other.name,
      trainee: rows.some((r) => r.other.trainee),
      pairs: rows.length,
      agreement: avg(rows),
      previous: avg(past.map((s) => s.row)),
      catchRate: catchOf(rows),
      missed: rows.reduce((a, r) => a + r.missed, 0),
      disagreements: rows.reduce((a, r) => a + r.disagreements, 0),
      spark: [...past, ...mine]
        .map((s) => s.row)
        .sort((a, b) => -order(a, b))
        .map((r) => r.agreement)
        .filter((v): v is number => v !== null)
        .slice(-10),
      topMissed: [...misses.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 3)
        .map(([title, count]) => ({ title, count })),
    }
  })
  cards.sort((a, b) => Number(b.trainee) - Number(a.trainee) || b.pairs - a.pairs || a.name.localeCompare(b.name))

  const monthRows = now.map((s) => s.row).sort(order)
  const sel = sp.person ? (cards.find((p) => p.id === sp.person) ?? null) : null
  const shown = sel ? monthRows.filter((r) => r.other.id === sel.id) : monthRows
  const pastRows = before.map((s) => s.row).filter((r) => !sel || r.other.id === sel.id)

  return {
    month,
    label: monthLabel(month),
    short: monthName(month),
    min,
    max,
    prev: month > min ? prev : null,
    next: month < max ? addYm(month, 1) : null,
    isCurrentMonth: month === max,
    scope: viewer.admin ? 'all' : 'mine',
    pairs: shown,
    people: cards,
    person: sel,
    kpis: {
      pairs: shown.length,
      cars: new Set(shown.map((r) => r.refReportId)).size,
      agreement: avg(shown),
      previous: avg(pastRows),
      catchRate: catchOf(shown),
      disagreements: shown.reduce((a, r) => a + r.disagreements, 0),
      missed: shown.reduce((a, r) => a + r.missed, 0),
      over: shown.reduce((a, r) => a + r.over, 0),
      verdicts: shown.filter((r) => r.verdictDiffers).length,
      trainees: cards.filter((p) => p.trainee).length,
      people: cards.length,
    },
  }
}

// ── One past pair ────────────────────────────────────────────────────────────

/** The vehicle details the compare header sets side by side (001 / 004 columns). */
const VEHICLE_COLS = 'odometer, transmission, engine_size, fuel_type, regional_specs'
const FULL_COLS = `${LIST_COLS}, status, ${DETAIL_COLS}, inspector_summary, ${VEHICLE_COLS}`

/**
 * Side-by-side comparison for /training/[pairId]. null when the id isn't a
 * real past pair (two completed reports of the same car by different people,
 * neither in a training session) or, for an inspector, when they aren't one
 * of the two. Session reports open on their session page instead, so a
 * trainee can't read a comparison before the trainer releases it.
 */
export async function getPairComparison(viewer: Viewer, pairId: string): Promise<PairComparison | null> {
  let ids: string[]
  try {
    ids = decodeURIComponent(pairId).split('_')
  } catch {
    return null
  }
  if (ids.length !== 2 || !ids.every(idOk) || ids[0] === ids[1]) return null
  const c = await client(viewer)

  let rows: TrainingFullReport[]
  if (!c) rows = (await demo()).trainingDemoReports().filter((r) => ids.includes(r.id))
  else {
    const read = async (cols: string) => {
      const { data, error } = await c.from('inspection_reports').select(cols).in('id', ids)
      return { data: data as unknown as TrainingFullReport[] | null, error }
    }
    let { data, error } = await read(`${FULL_COLS}, training_session_id`)
    // Before migration 037 there is no training_session_id.
    if (error && isMissingSchema(error)) ({ data, error } = await read(FULL_COLS))
    if (error) throw new Error(error.message)
    rows = data ?? []
  }
  if (rows.length !== 2 || rows.some((r) => (r.status ?? 'completed') !== 'completed' || !r.inspector_id || !r.inspection_date)) return null
  if (rows.some((r) => r.training_session_id)) return null
  if (rows[0].inspector_id === rows[1].inspector_id) return null
  if (!viewer.admin && !rows.some((r) => r.inspector_id === viewer.id)) return null
  // Same car (VIN, or plate when one has no VIN). Not the 2-day window: a list pair
  // can be joined through a third report in between, more than 2 days apart.
  if (!sameCar({ vin: rows[0].vin, plate: rows[0].plate_number }, { vin: rows[1].vin, plate: rows[1].plate_number })) return null

  const [people, settings] = await Promise.all([
    readPeople(
      c,
      rows.map((r) => r.inspector_id!),
    ),
    readSettings(c),
  ])
  // Who is the reference: the list's rule (earliest non-trainee), applied to these two
  // directly — pairsOf would re-apply the 2-day window and lose chained pairs.
  const isTrainee = traineeTest(settings)
  const ordered = [...rows].sort(byTime)
  const lead = ordered.find((r) => !isTrainee(r))
  // Two trainees are never a pair in the list; only admins may open such a URL.
  if (!lead && !viewer.admin) return null
  const ref = lead ?? ordered[0]
  const other = ordered.find((r) => r !== ref)!
  const nameOf = new Map(people.map((p) => [p.id, p.full_name]))
  const cmp = buildComparison(viewer, pairKey(ref.id, other.id), ref, other, {
    ref: { id: ref.inspector_id!, name: nameOf.get(ref.inspector_id!) ?? 'Inspector', trainee: isTrainee(ref) },
    other: { id: other.inspector_id!, name: nameOf.get(other.inspector_id!) ?? 'Inspector', trainee: isTrainee(other) },
  })
  // Each side's photos on the items (v298 photo evidence).
  await signEvidence(cmp.sections.flatMap((s) => s.items))
  return cmp
}

function buildComparison(
  viewer: Viewer,
  id: string,
  ref: TrainingFullReport,
  other: TrainingFullReport,
  who: { ref: PairPerson; other: PairPerson },
): PairComparison {
  const sections = compareChecklists(ref, other)
  const stats = statsOf(sections, ref, other)
  const items = sections.flatMap((s) => s.items)
  const side = (r: TrainingFullReport, person: PairPerson): CompareSide => {
    const rec = normalizeRecommendation(r.buyer_recommendation)
    const answers = items.map((i) => (r === ref ? i.ref : i.other)).filter((a): a is Answer => !!a)
    return {
      reportId: r.id,
      reference: r.report_reference,
      person,
      // Past demo rows are synthetic; an inspector can only open their own report.
      canOpen: !(IS_DEMO && r.id.startsWith('demo-tr-')) && (viewer.admin || r.inspector_id === viewer.id),
      score: overallScore(pkgOf(r.package_type), r.checklist ?? {}),
      condition: r.overall_condition ? (CONDITION_LABEL[r.overall_condition] ?? null) : null,
      recommendation: rec ? RECOMMENDATION_LABEL[rec] : null,
      passed: answers.filter((a) => a.tone === 'pass').length,
      minor: answers.filter((a) => a.tone === 'minor').length,
      major: answers.filter((a) => a.tone === 'major').length,
      summary: r.inspector_summary?.trim() || null,
      vehicle: {
        mileage: r.odometer?.trim() || null,
        transmission: r.transmission?.trim() || null,
        engine: [r.engine_size?.trim(), r.fuel_type?.trim()].filter(Boolean).join(' · ') || null,
        specs: r.regional_specs?.trim() || null,
        vin: r.vin?.trim() || null,
      },
    }
  }
  const recA = normalizeRecommendation(ref.buyer_recommendation)
  const recB = normalizeRecommendation(other.buyer_recommendation)
  // The report's own section scores (lib/report-utils), graded sections only.
  const scoresOf = (r: TrainingFullReport) => new Map(sectionScores(pkgOf(r.package_type), r.checklist ?? {}).filter((s) => s.graded > 0).map((s) => [s.id, s.score]))
  const refScores = scoresOf(ref)
  const otherScores = scoresOf(other)

  return {
    id,
    date: ref.inspection_date,
    car: vehicle(ref),
    vin: ref.vin ?? other.vin,
    plate: ref.plate_number ?? other.plate_number,
    location: ref.inspection_location ?? other.inspection_location,
    pkg:
      pkgOf(ref.package_type) === pkgOf(other.package_type)
        ? PKG_LABEL[pkgOf(ref.package_type)]
        : `${PKG_LABEL[pkgOf(ref.package_type)]} vs ${PKG_LABEL[pkgOf(other.package_type)]}`,
    ref: side(ref, who.ref),
    other: side(other, who.other),
    conditionDiffers: !!ref.overall_condition && !!other.overall_condition && ref.overall_condition !== other.overall_condition,
    recommendationDiffers: !!recA && !!recB && recA !== recB,
    gaps: items
      .filter((i) => i.verdict !== 'match' && i.verdict !== 'one-sided')
      .sort((a, b) => b.gap - a.gap)
      .slice(0, 5),
    sections,
    sectionScores: sections.map((s) => ({
      id: s.id,
      title: s.title,
      ref: refScores.get(s.id) ?? null,
      other: otherScores.get(s.id) ?? null,
      matched: s.matched,
      compared: s.compared,
    })),
    findings: findingDiff(ref, other),
    ...stats,
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// Training sessions (migration 037)
// ═════════════════════════════════════════════════════════════════════════════

export type ReviewDecision = 'main' | 'trainee' | 'both' | 'recheck'
export const REVIEW_DECISIONS: readonly ReviewDecision[] = ['main', 'trainee', 'both', 'recheck']
export type SummarySource = 'ai' | 'template' | 'edited'

/** public.training_sessions */
export interface SessionRow {
  id: string
  booking_id: string | null
  main_inspector_id: string
  trainee_id: string
  main_report_id: string | null
  trainee_report_id: string | null
  summary_draft: string | null
  summary_source: SummarySource | null
  summary_updated_at: string | null
  created_by: string | null
  created_at: string
  cancelled_at: string | null
}

/** public.training_reviews — a row exists only once the trainer gave a decision AND a reason. */
export interface ReviewRow {
  session_id: string
  item_key: string
  decision: ReviewDecision
  reason: string
  decided_by: string | null
  updated_at: string
}

/** One reviewed difference, frozen into a release. */
export interface SnapshotItem {
  key: string
  sectionId: string
  section: string
  title: string
  verdict: Verdict
  main: Answer | null
  trainee: Answer | null
  decision: ReviewDecision
  reason: string
}

/** public.training_feedback_releases.summary_snapshot */
export interface ReleaseSnapshot {
  summary: string
  score: SessionScore
  items: SnapshotItem[]
  mainName: string
  traineeName: string
  car: string
  date: string
  mainRecommendation: string | null
  traineeRecommendation: string | null
}

/** public.training_feedback_releases */
export interface ReleaseRow {
  id: string
  session_id: string
  revision: number
  released_by: string | null
  released_at: string
  summary_snapshot: ReleaseSnapshot
  required_sections: string[]
  opened_at: string | null
  read_at: string | null
}

/** public.training_feedback_acks */
export interface AckRow {
  release_id: string
  section_key: string
  acknowledged_at: string
}

/** The booking fields a session reads. */
export type SessionBooking = Pick<
  Booking,
  | 'id'
  | 'inspection_date'
  | 'slot_time'
  | 'car_make'
  | 'car_model'
  | 'car_year'
  | 'vin'
  | 'plate_number'
  | 'address'
  | 'emirate'
  | 'package_id'
  | 'customer_source'
  | 'assigned_inspector'
  | 'booking_status'
  | 'report_id'
  | 'customer_name'
  | 'customer_phone'
  | 'customer_email'
  | 'payment_method'
  | 'cash_collected_at'
  | 'total_price'
  | 'hold_inspector'
  | 'hold_expires_at'
> &
  // The trainee's contact and directions (My Jobs training card); 033 adds the seller and the exact pin.
  Partial<Pick<Booking, 'location_lat' | 'location_lng' | 'package_name' | 'seller_phone' | 'location_url'>>

/** A session report, light (list) or with its checklist (comparison). */
export type SessionReport = TrainingReport & Partial<TrainingDetail> & { status: ReportStatus; inspector_summary?: string | null }

/**
 * Pass / Minor / Major counts per report and the similarity scorecard (v302).
 * Decision-based figures are null when nobody has reviewed (past pairs).
 */
export interface SessionScore {
  /** Checklist checks both reports answered. */
  total: number
  /** Same answer on both. */
  exact: number
  /** exact ÷ total. */
  similarity: number | null
  differences: number
  /** Reference Major / Minor that the trainee passed. */
  missedMajor: number
  missedMinor: number
  /** Trainee-only Major / Minor where the trainer chose the main inspector. */
  falseMajor: number | null
  falseMinor: number | null
  /** Everything the trainee flagged that the main inspector passed. */
  extra: number
  /** Reference Minor graded Major, and Major graded Minor. */
  overgraded: number
  undergraded: number
  /** Differences where the trainer chose the main inspector. */
  confirmedErrors: number | null
  /** Severity / classification differences where the trainer chose the main inspector. */
  confirmedSeverityErrors: number | null
  /** Trainee-only findings the trainer accepted (trainee right or both acceptable). */
  extrasAccepted: number | null
  recheck: number | null
  reviewed: number
  pending: number
}

export type TrendMetric =
  | 'similarity'
  | 'differences'
  | 'confirmedErrors'
  | 'missedMajor'
  | 'missedMinor'
  | 'falseMajor'
  | 'falseMinor'
  | 'extra'
  | 'overgraded'
  | 'undergraded'
  | 'confirmedSeverityErrors'

export interface TrendPoint {
  id: string
  date: string
  car: string
  href: string | null
  session: boolean
  values: Record<TrendMetric, number | null>
}

/** Where a session is, for the trainer. */
export type SessionStage = 'in_progress' | 'awaiting_review' | 'reviewing' | 'ready' | 'released'
/** Where released feedback is, for the trainee. */
export type FeedbackState = 'awaiting' | 'new' | 'reading' | 'read'

export interface SessionSide {
  id: string
  name: string
  reportId: string | null
  reference: string | null
  status: ReportStatus | null
}

export interface ReleaseInfo {
  id: string
  revision: number
  releasedAt: string
  releasedBy: string | null
  openedAt: string | null
  readAt: string | null
  acked: number
  required: number
}

export interface SessionSummary {
  id: string
  bookingId: string | null
  date: string
  /** '4:15 PM' — null for a session without a booking. */
  time: string | null
  car: string
  tag: string | null
  area: string | null
  pkg: string
  main: SessionSide
  trainee: SessionSide
  /** Both reports submitted. */
  complete: boolean
  stage: SessionStage
  /** Differences to review (null until both reports are in). */
  diffs: number | null
  reviewed: number
  similarity: number | null
  release: ReleaseInfo | null
  feedback: FeedbackState
  /** Decisions or the summary changed after the last release. */
  unreleasedChanges: boolean
  /** No report submitted yet: an admin may still cancel. */
  cancellable: boolean
}

/** Every scored item stays as the "blank" a session report starts from. */
export function blankSessionChecklist(pkg: PackageType): ChecklistData {
  const checklist: ChecklistData = {}
  for (const section of getScoredSections(pkg)) {
    checklist[section.id] = Object.fromEntries(section.items.map((i) => [i.id, {} as ChecklistItemState]))
  }
  checklist[PAINT_SECTION_ID] = Object.fromEntries(PAINT_PANELS.map((p) => [p.id, { paint: 'original' as PaintCondition }]))
  return checklist
}

/** Scored items with no explicit Pass / Minor / Major (untouched never counts as Pass on a session report). */
export function unansweredItems(pkg: PackageType, checklist: ChecklistData | null | undefined): { section: string; title: string }[] {
  const out: { section: string; title: string }[] = []
  for (const section of getScoredSections(pkg)) {
    for (const item of section.items) {
      const s = itemStatus(checklist?.[section.id]?.[item.id])
      if (s !== 'pass' && s !== 'minor' && s !== 'major') out.push({ section: sectionShort(section.id, section.title), title: item.title })
    }
  }
  return out
}

/** True when a draft's checklist is still exactly the default-pass seed (nobody has touched it). */
export function isUntouchedSeed(pkg: PackageType, checklist: ChecklistData | null | undefined): boolean {
  if (!checklist) return true
  if (Object.values(checklist).some((s) => Object.keys(s ?? {}).some(isCustomItem))) return false
  const seed = seedDefaultChecklist(pkg)
  for (const section of getScoredSections(pkg)) {
    for (const item of section.items) {
      const s = checklist[section.id]?.[item.id]
      if (!s) continue
      const seeded = seed[section.id]?.[item.id]
      if (s.status && s.status !== 'pass') return false
      if ((s.comment ?? '') !== (seeded?.comment ?? '') && (s.comment ?? '').trim()) return false
      if (s.notes?.trim() || s.affectedArea?.trim() || s.photos?.length || s.commonIssues?.length) return false
      if (s.tyreManufacturer?.trim() || s.tyreDate?.trim() || s.tread?.trim() || s.severity) return false
    }
  }
  for (const panel of PAINT_PANELS) {
    const p = checklist[PAINT_SECTION_ID]?.[panel.id]
    if (p && ((p.paint && p.paint !== 'original') || p.notes?.trim() || p.photos?.length)) return false
  }
  return true
}

/** A cancelled session's customer report goes back to the default-pass model. */
export function fillDefaultPass(pkg: PackageType, checklist: ChecklistData | null | undefined): ChecklistData {
  const out: ChecklistData = { ...(checklist ?? {}) }
  for (const section of getScoredSections(pkg)) {
    const state = { ...(out[section.id] ?? {}) }
    for (const item of section.items) {
      if (itemStatus(state[item.id])) continue
      state[item.id] = { ...(state[item.id] ?? {}), status: 'pass', ...(section.kind === 'accident' ? { comment: generateAccidentComment(null) } : {}) }
    }
    out[section.id] = state
  }
  return out
}

/** Report fields prefilled from the booking (mirrors bookings/actions.ts reportFieldsFromBooking). */
export function reportPrefill(b: SessionBooking) {
  return {
    package_type: b.package_id,
    customer_name: b.customer_name,
    customer_phone: b.customer_phone,
    customer_email: b.customer_email,
    vehicle_make: b.car_make,
    vehicle_model: b.car_model,
    vehicle_year: b.car_year,
    vin: b.vin,
    plate_number: b.plate_number,
    inspection_location: !b.emirate || b.address.toLowerCase().includes(b.emirate.toLowerCase()) ? b.address || b.emirate : `${b.address}, ${b.emirate}`,
    inspection_date: b.inspection_date,
    inspection_time: b.slot_time,
  }
}

const DIFF: Verdict[] = ['missed', 'over', 'different']
export const isDifference = (i: Pick<CompareItem, 'verdict'>) => DIFF.includes(i.verdict)

/** The scorecard for one compared pair (pure). `reviews` null = no trainer review exists (past pairs). */
export function scorePair(items: CompareItem[], reviews: Map<string, Pick<ReviewRow, 'decision' | 'reason'>> | null): SessionScore {
  const both = items.filter((i) => i.verdict !== 'one-sided')
  const diffs = both.filter(isDifference)
  const tone = (a: Answer | null) => a?.tone
  const dec = (i: CompareItem) => (reviews ? reviews.get(i.key) : undefined)
  const decided = (i: CompareItem, d: ReviewDecision | ReviewDecision[]) => {
    const r = dec(i)
    return !!r && r.reason.trim().length > 0 && (Array.isArray(d) ? d.includes(r.decision) : r.decision === d)
  }
  const count = (pred: (i: CompareItem) => boolean) => diffs.filter(pred).length
  const reviewed = reviews ? count((i) => !!dec(i)?.reason.trim()) : 0
  const exact = both.length - diffs.length
  const r = <T>(v: T) => (reviews ? v : null)
  return {
    total: both.length,
    exact,
    similarity: both.length ? exact / both.length : null,
    differences: diffs.length,
    missedMajor: count((i) => i.verdict === 'missed' && tone(i.ref) === 'major'),
    missedMinor: count((i) => i.verdict === 'missed' && tone(i.ref) === 'minor'),
    falseMajor: r(count((i) => i.verdict === 'over' && tone(i.other) === 'major' && decided(i, 'main'))),
    falseMinor: r(count((i) => i.verdict === 'over' && tone(i.other) === 'minor' && decided(i, 'main'))),
    extra: count((i) => i.verdict === 'over'),
    overgraded: count((i) => tone(i.ref) === 'minor' && tone(i.other) === 'major'),
    undergraded: count((i) => tone(i.ref) === 'major' && tone(i.other) === 'minor'),
    confirmedErrors: r(count((i) => decided(i, 'main'))),
    confirmedSeverityErrors: r(count((i) => i.verdict === 'different' && decided(i, 'main'))),
    extrasAccepted: r(count((i) => i.verdict === 'over' && decided(i, ['trainee', 'both']))),
    recheck: r(count((i) => decided(i, 'recheck'))),
    reviewed,
    pending: diffs.length - reviewed,
  }
}

const trendValues = (s: SessionScore): Record<TrendMetric, number | null> => ({
  similarity: s.similarity === null ? null : Math.round(s.similarity * 1000) / 10,
  differences: s.differences,
  confirmedErrors: s.confirmedErrors,
  missedMajor: s.missedMajor,
  missedMinor: s.missedMinor,
  falseMajor: s.falseMajor,
  falseMinor: s.falseMinor,
  extra: s.extra,
  overgraded: s.overgraded,
  undergraded: s.undergraded,
  confirmedSeverityErrors: s.confirmedSeverityErrors,
})

/** Section keys the trainee must acknowledge: the summary, then every section with a reviewed difference. */
export function requiredSections(items: Pick<SnapshotItem, 'sectionId'>[]): string[] {
  return ['summary', ...[...new Set(items.map((i) => i.sectionId))].map((id) => `section:${id}`)]
}

export const DECISION_LABEL = (d: ReviewDecision, mainName: string, traineeName: string) =>
  d === 'main' ? `${mainName} right` : d === 'trainee' ? `${traineeName} right` : d === 'both' ? 'Both acceptable' : 'Needs re-check'

const firstName = (name: string) => name.split(' ')[0] || name

// ── Session store (live / demo) ──────────────────────────────────────────────

const SESSION_COLS =
  'id, booking_id, main_inspector_id, trainee_id, main_report_id, trainee_report_id, summary_draft, summary_source, summary_updated_at, created_by, created_at, cancelled_at'
const BOOKING_BASE_COLS =
  'id, inspection_date, slot_time, car_make, car_model, car_year, vin, plate_number, address, emirate, location_lat, location_lng, package_id, package_name, customer_source, assigned_inspector, booking_status, report_id, customer_name, customer_phone, customer_email, payment_method, cash_collected_at, total_price, hold_expires_at'
/** hold_inspector arrives with migration 032; reads fall back without it. */
const BOOKING_COLS = `${BOOKING_BASE_COLS}, hold_inspector`
/** The seller's number and the exact pin arrive with migration 033. */
const BOOKING_COLS_V456 = `${BOOKING_COLS}, seller_phone, location_url`

/** A bookings read that still works before migrations 033 / 032 (no seller / pin, no hold_inspector). */
async function readBookingRows(run: (cols: string) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>): Promise<SessionBooking[]> {
  let { data, error } = await run(BOOKING_COLS_V456)
  if (error && isMissingSchema(error)) ({ data, error } = await run(BOOKING_COLS))
  if (error && isMissingSchema(error)) ({ data, error } = await run(BOOKING_BASE_COLS))
  if (error) throw new Error(error.message)
  return (data as SessionBooking[] | null) ?? []
}
const REPORT_COLS = `${LIST_COLS}, status`

export interface SessionQuery {
  ids?: string[]
  bookingIds?: string[]
  /** Sessions this person is part of (main or trainee). */
  person?: string
  trainee?: string
  live?: boolean
  limit?: number
}

/** Reads behind every session view; `null` from sessions() = migration 037 isn't applied. */
interface Source {
  sessions(q: SessionQuery): Promise<SessionRow[] | null>
  bookings(ids: string[]): Promise<Map<string, SessionBooking>>
  reports(ids: string[], detail?: boolean): Promise<Map<string, SessionReport>>
  reviews(sessionIds: string[]): Promise<ReviewRow[]>
  releases(sessionIds: string[]): Promise<ReleaseRow[]>
  acks(releaseIds: string[]): Promise<AckRow[]>
  people(): Promise<TrainingPerson[]>
  settings(): Promise<TrainingSetting[]>
}

function chunks<T>(list: T[], n = 100): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n))
  return out
}

function liveSource(c: Db): Source {
  const many = async <T>(ids: string[], run: (part: string[]) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>): Promise<T[]> => {
    const out: T[] = []
    for (const part of chunks([...new Set(ids)].filter(Boolean))) {
      const { data, error } = await run(part)
      if (error) {
        if (isMissingSchema(error)) return out
        throw new Error(error.message)
      }
      out.push(...((data as T[]) ?? []))
    }
    return out
  }
  return {
    async sessions(q) {
      let query = c.from('training_sessions').select(SESSION_COLS)
      if (q.ids) query = query.in('id', q.ids.length ? q.ids : ['00000000-0000-0000-0000-000000000000'])
      if (q.bookingIds) query = query.in('booking_id', q.bookingIds.length ? q.bookingIds : ['-'])
      if (q.person) query = query.or(`main_inspector_id.eq.${q.person},trainee_id.eq.${q.person}`)
      if (q.trainee) query = query.eq('trainee_id', q.trainee)
      if (q.live) query = query.is('cancelled_at', null)
      const { data, error } = await query.order('created_at', { ascending: false }).limit(q.limit ?? 500)
      if (error) {
        if (isMissingSchema(error)) return null
        throw new Error(error.message)
      }
      return (data as SessionRow[]) ?? []
    },
    async bookings(ids) {
      const out = new Map<string, SessionBooking>()
      for (const part of chunks([...new Set(ids)].filter(Boolean))) {
        for (const b of await readBookingRows((cols) => c.from('bookings').select(cols).in('id', part))) out.set(b.id, b)
      }
      return out
    },
    async reports(ids, detail) {
      const cols = detail ? `${REPORT_COLS}, ${DETAIL_COLS}, inspector_summary, ${VEHICLE_COLS}` : REPORT_COLS
      const rows = await many<SessionReport>(ids, (part) => c.from('inspection_reports').select(cols).in('id', part))
      return new Map(rows.map((r) => [r.id, r]))
    },
    reviews: (ids) => many<ReviewRow>(ids, (part) => c.from('training_reviews').select('session_id, item_key, decision, reason, decided_by, updated_at').in('session_id', part)),
    releases: (ids) => many<ReleaseRow>(ids, (part) => c.from('training_feedback_releases').select('*').in('session_id', part).order('revision', { ascending: false })),
    acks: (ids) => many<AckRow>(ids, (part) => c.from('training_feedback_acks').select('release_id, section_key, acknowledged_at').in('release_id', part)),
    people: () => readPeople(c),
    settings: () => readSettings(c),
  }
}

async function demoSource(): Promise<Source> {
  const d = await demo()
  const [{ demoGetReport }, { demoBookingsState }] = await Promise.all([import('./demo'), import('./bookings-demo')])
  const db = d.trainingSessionsDemo()
  return {
    async sessions(q) {
      let rows = [...db.sessions]
      if (q.ids) rows = rows.filter((s) => q.ids!.includes(s.id))
      if (q.bookingIds) rows = rows.filter((s) => s.booking_id && q.bookingIds!.includes(s.booking_id))
      if (q.person) rows = rows.filter((s) => s.main_inspector_id === q.person || s.trainee_id === q.person)
      if (q.trainee) rows = rows.filter((s) => s.trainee_id === q.trainee)
      if (q.live) rows = rows.filter((s) => !s.cancelled_at)
      return rows.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, q.limit ?? 500)
    },
    async bookings(ids) {
      const out = new Map<string, SessionBooking>()
      const live = demoBookingsState().bookings
      for (const id of ids) {
        const b = live.find((x) => x.id === id) ?? d.demoSessionBookingSnapshot(id)
        if (b) out.set(id, b)
      }
      return out
    },
    async reports(ids) {
      const out = new Map<string, SessionReport>()
      for (const id of ids) {
        const r = demoGetReport(id)
        if (r) out.set(id, asSessionReport(r))
      }
      return out
    },
    async reviews(ids) {
      return db.reviews.filter((r) => ids.includes(r.session_id))
    },
    async releases(ids) {
      return db.releases.filter((r) => ids.includes(r.session_id)).sort((a, b) => b.revision - a.revision)
    },
    async acks(ids) {
      return db.acks.filter((a) => ids.includes(a.release_id))
    },
    people: async () => d.trainingDemoPeople(),
    settings: async () => d.trainingDemoSettings(),
  }
}

/** InspectionReport → the session report shape. */
export function asSessionReport(r: InspectionReport): SessionReport {
  return {
    id: r.id,
    inspector_id: r.inspector_id,
    vin: r.vin,
    plate_number: r.plate_number,
    inspection_date: r.inspection_date ?? r.created_at.slice(0, 10),
    completed_at: r.completed_at,
    vehicle_year: r.vehicle_year,
    vehicle_make: r.vehicle_make,
    vehicle_model: r.vehicle_model,
    package_type: r.package_type,
    inspection_location: r.inspection_location,
    report_reference: r.report_reference,
    training_session_id: r.training_session_id ?? null,
    status: r.status,
    checklist: r.checklist,
    critical_findings: r.critical_findings,
    overall_condition: r.overall_condition,
    buyer_recommendation: r.buyer_recommendation,
    inspector_summary: r.inspector_summary,
    odometer: r.odometer,
    transmission: r.transmission,
    engine_size: r.engine_size,
    fuel_type: r.fuel_type,
    regional_specs: r.regional_specs,
  }
}

/** The store as `viewer` reads it (admins under RLS, everyone else as the service role, filtered here). */
async function sourceFor(viewer: Viewer): Promise<Source> {
  if (IS_DEMO) return demoSource()
  return liveSource((await client(viewer)) as Db)
}

/** The store as the app's service role (writes after the action has checked who's asking). */
export async function serviceSource(): Promise<Source> {
  if (IS_DEMO) return demoSource()
  return liveSource(isServiceConfigured() ? createServiceClient() : ((await createClient()) as unknown as Db))
}

// ── Building session views ───────────────────────────────────────────────────

interface Enriched {
  row: SessionRow
  summary: SessionSummary
  booking: SessionBooking | null
  main: SessionReport | null
  trainee: SessionReport | null
  sections: CompareSection[] | null
  items: CompareItem[] | null
  reviews: ReviewRow[]
  releases: ReleaseRow[]
  latest: ReleaseRow | null
  acks: AckRow[]
}

const areaLabel = (b: Pick<SessionBooking, 'address' | 'emirate'>) => {
  const first = (b.address ?? '').split(',')[0]?.trim()
  return first || b.emirate || null
}

function stageOf(complete: boolean, diffs: string[] | null, reviews: ReviewRow[], latest: ReleaseRow | null, draft: string | null): SessionStage {
  if (latest) return 'released'
  if (!complete) return 'in_progress'
  // Checklists not read (a light list): judge by whether any decision exists.
  if (!diffs) return reviews.length || draft?.trim() ? 'reviewing' : 'awaiting_review'
  const done = diffs.filter((k) => reviews.some((r) => r.item_key === k && r.reason.trim())).length
  if (done === diffs.length) return 'ready'
  return done > 0 || draft?.trim() ? 'reviewing' : 'awaiting_review'
}

export function feedbackStateOf(latest: Pick<ReleaseRow, 'opened_at' | 'read_at'> | null): FeedbackState {
  if (!latest) return 'awaiting'
  if (latest.read_at) return 'read'
  return latest.opened_at ? 'reading' : 'new'
}

/**
 * Sessions → everything the views need. Reports' checklists are only read for
 * sessions in `detailFor` (both submitted), so long histories stay light.
 */
async function enrich(src: Source, rows: SessionRow[], detailFor: Set<string> | 'all' = 'all'): Promise<Enriched[]> {
  if (!rows.length) return []
  const ids = rows.map((r) => r.id)
  const [people, bookings, light, reviews, releases] = await Promise.all([
    src.people(),
    src.bookings(rows.map((r) => r.booking_id).filter((x): x is string => !!x)),
    src.reports(rows.flatMap((r) => [r.main_report_id, r.trainee_report_id]).filter((x): x is string => !!x)),
    src.reviews(ids),
    src.releases(ids),
  ])
  // Until createReportFromBooking links it, the booking's own report is the main one.
  const mainIdOf = (r: SessionRow) => r.main_report_id ?? (r.booking_id ? (bookings.get(r.booking_id)?.report_id ?? null) : null)
  const missingMain = rows.map(mainIdOf).filter((id): id is string => !!id && !light.has(id))
  if (missingMain.length) for (const [k, v] of await src.reports(missingMain)) light.set(k, v)

  const completeIds = rows.filter((r) => {
    const m = mainIdOf(r)
    return m && r.trainee_report_id && light.get(m)?.status === 'completed' && light.get(r.trainee_report_id)?.status === 'completed'
  })
  const wantDetail = completeIds.filter((r) => detailFor === 'all' || detailFor.has(r.id))
  const details = wantDetail.length ? await src.reports(wantDetail.flatMap((r) => [mainIdOf(r)!, r.trainee_report_id!]), true) : new Map<string, SessionReport>()
  const latestOf = new Map<string, ReleaseRow>()
  for (const rel of releases) {
    const cur = latestOf.get(rel.session_id)
    if (!cur || rel.revision > cur.revision) latestOf.set(rel.session_id, rel)
  }
  const acks = latestOf.size ? await src.acks([...latestOf.values()].map((r) => r.id)) : []
  const nameOf = new Map(people.map((p) => [p.id, p.full_name]))

  return rows.map((row) => {
    const booking = row.booking_id ? (bookings.get(row.booking_id) ?? null) : null
    const mainId = mainIdOf(row)
    const mainLight = mainId ? (light.get(mainId) ?? null) : null
    const traineeLight = row.trainee_report_id ? (light.get(row.trainee_report_id) ?? null) : null
    const main = (mainId && details.get(mainId)) || mainLight
    const trainee = (row.trainee_report_id && details.get(row.trainee_report_id)) || traineeLight
    const complete = mainLight?.status === 'completed' && traineeLight?.status === 'completed'
    const sections = complete && main?.checklist !== undefined && trainee?.checklist !== undefined ? compareChecklists(main as TrainingDetail, trainee as TrainingDetail) : null
    const items = sections ? sections.flatMap((s) => s.items) : null
    const diffKeys = items ? items.filter(isDifference).map((i) => i.key) : null
    const myReviews = reviews.filter((r) => r.session_id === row.id)
    const myReleases = releases.filter((r) => r.session_id === row.id).sort((a, b) => b.revision - a.revision)
    const latest = latestOf.get(row.id) ?? null
    const myAcks = latest ? acks.filter((a) => a.release_id === latest.id) : []
    const snapScore = latest?.summary_snapshot?.score
    const live = items ? scorePair(items, new Map(myReviews.map((r) => [r.item_key, r]))) : null
    const ref = main ?? trainee
    const date = booking?.inspection_date ?? ref?.inspection_date ?? row.created_at.slice(0, 10)
    const pkg = booking?.package_id ?? ref?.package_type ?? null
    const car = booking ? [booking.car_year, booking.car_make, booking.car_model].filter(Boolean).join(' ') || 'Vehicle' : ref ? vehicle(ref) : 'Vehicle'
    const reviewedKeys = diffKeys ? diffKeys.filter((k) => myReviews.some((r) => r.item_key === k && r.reason.trim())).length : 0
    const unreleased =
      !!latest && (myReviews.some((r) => r.updated_at > latest.released_at) || (!!row.summary_updated_at && row.summary_updated_at > latest.released_at))
    const side = (id: string, rep: SessionReport | null): SessionSide => ({
      id,
      name: nameOf.get(id) ?? 'Inspector',
      reportId: rep?.id ?? null,
      reference: rep?.report_reference ?? null,
      status: (rep?.status as ReportStatus | undefined) ?? null,
    })
    const summary: SessionSummary = {
      id: row.id,
      bookingId: row.booking_id,
      date,
      time: booking?.slot_time ? timeLabel(booking.slot_time) : null,
      car,
      tag: (booking && tagOf(booking)) || (ref ? tagOf(ref) : null),
      area: booking ? areaLabel(booking) : (ref?.inspection_location ?? null),
      pkg: PKG_LABEL[pkgOf(pkg as PackageType | null)],
      main: side(row.main_inspector_id, mainLight),
      trainee: side(row.trainee_id, traineeLight),
      complete,
      stage: stageOf(complete, diffKeys, myReviews, latest, row.summary_draft),
      diffs: diffKeys ? diffKeys.length : (snapScore?.differences ?? null),
      reviewed: diffKeys ? reviewedKeys : (snapScore?.reviewed ?? 0),
      similarity: live?.similarity ?? snapScore?.similarity ?? null,
      release: latest
        ? {
            id: latest.id,
            revision: latest.revision,
            releasedAt: latest.released_at,
            releasedBy: latest.released_by ? (nameOf.get(latest.released_by) ?? null) : null,
            openedAt: latest.opened_at,
            readAt: latest.read_at,
            acked: myAcks.filter((a) => latest.required_sections.includes(a.section_key)).length,
            required: latest.required_sections.length,
          }
        : null,
      feedback: feedbackStateOf(latest),
      unreleasedChanges: unreleased,
      cancellable: !row.cancelled_at && mainLight?.status !== 'completed' && traineeLight?.status !== 'completed' && !latest,
    }
    return { row, summary, booking, main, trainee, sections, items, reviews: myReviews, releases: myReleases, latest, acks: myAcks }
  })
}

/** What the viewer may see of a session list: admins everything; others their own. */
function visible(viewer: Viewer, e: Enriched): boolean {
  if (viewer.admin) return true
  if (e.row.main_inspector_id === viewer.id) return true
  return e.row.trainee_id === viewer.id
}

/**
 * The trainee's copy of a session card: nothing about the comparison or the
 * trainer's progress before release, and the released (frozen) numbers after.
 */
function forViewer(viewer: Viewer, e: Enriched): SessionSummary {
  if (viewer.admin || e.row.trainee_id !== viewer.id) return e.summary
  const snap = e.latest?.summary_snapshot?.score
  return {
    ...e.summary,
    stage: e.latest ? 'released' : e.summary.complete ? 'awaiting_review' : 'in_progress',
    diffs: snap ? snap.differences : null,
    reviewed: snap ? snap.reviewed : 0,
    similarity: snap ? snap.similarity : null,
    unreleasedChanges: false,
  }
}

/**
 * Session cards for the Reports list's trainee reports, as `viewer` may see
 * them (trainees: nothing about the comparison before release). Light: no
 * checklists are read. Empty before migration 037.
 */
export async function sessionCardsFor(viewer: Viewer, sessionIds: string[]): Promise<Map<string, SessionSummary>> {
  const ids = [...new Set(sessionIds.filter((id) => !!id && idOk(id)))]
  if (!ids.length) return new Map()
  const src = await sourceFor(viewer)
  const rows = await src.sessions({ ids })
  if (!rows?.length) return new Map()
  const all = (await enrich(src, rows, new Set())).filter((e) => visible(viewer, e))
  return new Map(all.map((e) => [e.row.id, forViewer(viewer, e)]))
}

// ── Session pairs for the month dashboard ────────────────────────────────────

/** Submitted session pairs dated in [start, end) as month-dashboard rows (trainees: released only). */
async function sessionPairRows(viewer: Viewer, start: string, end: string): Promise<Scored[]> {
  const src = await sourceFor(viewer)
  const rows = await src.sessions({ live: true, person: viewer.admin ? undefined : viewer.id })
  if (!rows?.length) return []
  // A session is assigned at most ASSIGN_HORIZON_DAYS ahead of its inspection, so only
  // sessions created within that before `start` can fall in the range (2 days' slack).
  // (A backfilled session has no booking and is dated by its reports, so it always stays.)
  const near = rows.filter(
    (r) => !r.booking_id || (r.created_at.slice(0, 10) >= shiftDay(start, -(ASSIGN_HORIZON_DAYS + 2)) && r.created_at.slice(0, 10) < end),
  )
  const all = (await enrich(src, near)).filter((e) => visible(viewer, e) && e.sections && e.summary.date >= start && e.summary.date < end)
  return all
    .filter((e) => !(viewer.id === e.row.trainee_id && !viewer.admin && !e.latest))
    .map((e) => {
      const row: PairRow = {
        id: `session-${e.row.id}`,
        href: `/training/session/${e.row.id}`,
        session: true,
        refReportId: e.main!.id,
        date: e.summary.date,
        car: e.summary.car,
        tag: e.summary.tag,
        pkg: e.summary.pkg,
        ref: { id: e.row.main_inspector_id, name: e.summary.main.name, trainee: false },
        other: { id: e.row.trainee_id, name: e.summary.trainee.name, trainee: true },
        ...statsOf(e.sections!, e.main as TrainingDetail, e.trainee as TrainingDetail),
      }
      return { row, ym: e.summary.date.slice(0, 7), sections: e.sections! }
    })
}

// ── /training home ───────────────────────────────────────────────────────────

export interface AssignBooking {
  id: string
  date: string
  time: string
  car: string
  area: string
  pkg: string
  mainId: string
  mainName: string
  /** The main report is already started (it'll be linked to the session). */
  started: boolean
}

export interface AssignOptions {
  /** How far ahead a booking can take a trainee (ASSIGN_HORIZON_DAYS), for the dialog's copy. */
  horizonDays: number
  bookings: AssignBooking[]
  trainees: { id: string; name: string }[]
  /** bookingId → traineeId → why they can't (null = free). */
  blocked: Record<string, Record<string, string | null>>
}

export interface TrainingHome {
  /** Migration 037 is applied (sessions can be read and created). */
  available: boolean
  viewer: Viewer
  inProgress: SessionSummary[]
  /** Both reports submitted, newest first. */
  history: SessionSummary[]
  /** Released feedback the trainee hasn't marked read. */
  unread: SessionSummary[]
  trainees: { id: string; name: string }[]
  /** Whose progress the trend shows. */
  subject: { id: string; name: string } | null
  trend: TrendPoint[]
  assign: AssignOptions | null
}

const TREND_CARS = 30

/**
 * The Training page: sessions in progress, released / awaiting feedback, the
 * trend over the last 30 paired cars, and (admins) what can be assigned.
 */
export async function getTrainingHome(viewer: Viewer, sp: { trainee?: string }): Promise<TrainingHome> {
  const src = await sourceFor(viewer)
  const [rows, people, settings] = await Promise.all([
    src.sessions({ live: true, person: viewer.admin ? undefined : viewer.id, limit: 400 }),
    src.people(),
    src.settings(),
  ])
  const available = rows !== null
  const traineeIds = new Set(people.filter((p) => traineeToday(settings, p.id)).map((p) => p.id))
  const nameOf = new Map(people.map((p) => [p.id, p.full_name]))
  const sessionTrainees = new Set((rows ?? []).map((r) => r.trainee_id))
  const trainees = people
    .filter((p) => traineeIds.has(p.id) || sessionTrainees.has(p.id))
    .map((p) => ({ id: p.id, name: p.full_name }))
    .sort((a, b) => Number(traineeIds.has(b.id)) - Number(traineeIds.has(a.id)) || a.name.localeCompare(b.name))

  // Checklists only for the cars the history + trend show.
  const done = (rows ?? []).filter((r) => r.trainee_report_id)
  const enriched = (await enrich(src, rows ?? [], new Set(done.slice(0, TREND_CARS * 2).map((r) => r.id)))).filter((e) => visible(viewer, e))

  const subject = viewer.admin
    ? (trainees.find((t) => t.id === sp.trainee) ?? trainees[0] ?? null)
    : viewer.trainee
      ? { id: viewer.id, name: viewer.name ?? nameOf.get(viewer.id) ?? 'You' }
      : null

  const inProgress = enriched.filter((e) => !e.summary.complete && !e.latest).map((e) => forViewer(viewer, e))
  inProgress.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))
  const history = enriched
    .filter((e) => e.summary.complete || e.latest)
    .map((e) => forViewer(viewer, e))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
  const mineAsTrainee = (s: SessionSummary) => s.trainee.id === viewer.id
  const unread = viewer.trainee ? history.filter((s) => mineAsTrainee(s) && s.release && !s.release.readAt) : []

  // Trend: session pairs (trainees: released only, as released) + past pairs, last 30 cars.
  const sessionPoints: TrendPoint[] = enriched
    .filter((e) => (subject ? e.row.trainee_id === subject.id : true))
    .flatMap((e): TrendPoint[] => {
      const traineeView = !viewer.admin && e.row.trainee_id === viewer.id
      if (traineeView) {
        const snap = e.latest?.summary_snapshot
        if (!snap?.score) return []
        return [{ id: e.row.id, date: e.summary.date, car: e.summary.car, href: `/training/session/${e.row.id}`, session: true, values: trendValues(snap.score) }]
      }
      if (!e.items) return []
      const score = scorePair(e.items, new Map(e.reviews.map((r) => [r.item_key, r])))
      // Unreviewed sessions don't count decision metrics yet.
      const values = trendValues(score)
      if (score.pending > 0 && score.reviewed === 0) {
        values.confirmedErrors = null
        values.confirmedSeverityErrors = null
        values.falseMajor = null
        values.falseMinor = null
      }
      return [{ id: e.row.id, date: e.summary.date, car: e.summary.car, href: `/training/session/${e.row.id}`, session: true, values }]
    })
  const pastPoints = await pastPairPoints(viewer, subject?.id ?? null)
  const trend = [...pastPoints, ...sessionPoints].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)).slice(-TREND_CARS)

  return {
    available,
    viewer,
    inProgress,
    history: history.slice(0, TREND_CARS),
    unread,
    trainees,
    subject,
    trend,
    assign: viewer.admin && available ? await assignOptions(src, rows ?? [], people, [...traineeIds]) : null,
  }
}

/** Past pairs (no session) over the last 6 months as trend points, for `subject` (or the viewer's own). */
async function pastPairPoints(viewer: Viewer, subject: string | null): Promise<TrendPoint[]> {
  const c = await client(viewer)
  const today = dubaiToday()
  const [people, settings, reports] = await Promise.all([readPeople(c), readSettings(c), readReports(c, shiftDay(today, -183), shiftDay(today, 1))])
  const roleOf = new Map(people.map((p) => [p.id, p.role]))
  let pairs = pairsOf(
    reports.filter((r) => r.inspector_id && roleOf.get(r.inspector_id) !== 'developer'),
    settings,
  )
  if (subject) pairs = pairs.filter((p) => p.other.inspector_id === subject)
  if (!viewer.admin) pairs = pairs.filter((p) => p.ref.inspector_id === viewer.id || p.other.inspector_id === viewer.id)
  pairs = pairs.sort((a, b) => a.ref.inspection_date.localeCompare(b.ref.inspection_date)).slice(-TREND_CARS)
  const details = await readDetails(c, pairs.flatMap((p) => [p.ref.id, p.other.id]))
  return pairs.flatMap((p) => {
    const a = details.get(p.ref.id)
    const b = details.get(p.other.id)
    if (!a || !b) return []
    const items = compareChecklists(a, b).flatMap((s) => s.items)
    return [{ id: p.id, date: p.ref.inspection_date, car: vehicle(p.ref), href: `/training/${encodeURIComponent(p.id)}`, session: false, values: trendValues(scorePair(items, null)) }]
  })
}

// ── Assigning a session ──────────────────────────────────────────────────────

/**
 * How far ahead a confirmed booking can take a trainee: any upcoming booking in
 * practice (client v456 dropped the 30-day limit), bounded so the read stays small.
 */
export const ASSIGN_HORIZON_DAYS = 120

const ACTIVE_JOB = ['paid_new', 'time_confirmed', 'inspection_in_progress', 'report_sent']
const ASSIGNABLE = ['paid_new', 'time_confirmed', 'inspection_in_progress']

interface BusyJob {
  start: number
  end: number
  label: string
}

const jobSpan = (b: Pick<SessionBooking, 'slot_time' | 'package_id' | 'customer_source'>) => {
  const start = hmToMinutes(b.slot_time)
  return { start, end: start + JOB_MINUTES[jobTypeOf(b)] }
}

/** Upcoming bookings the trainee could shadow, with their availability. */
async function assignOptions(src: Source, sessions: SessionRow[], people: TrainingPerson[], traineeIds: string[]): Promise<AssignOptions> {
  const today = dubaiToday()
  const until = shiftDay(today, ASSIGN_HORIZON_DAYS)
  const bookings = await upcomingBookings(today, until)
  const taken = new Set(sessions.filter((s) => !s.cancelled_at && s.booking_id).map((s) => s.booking_id!))
  const nameOf = new Map(people.map((p) => [p.id, p.full_name]))
  const candidates = bookings.filter(
    (b) => b.assigned_inspector && ASSIGNABLE.includes(b.booking_status) && !taken.has(b.id) && !traineeIds.includes(b.assigned_inspector),
  )
  // Started reports: only an unfinished one can still take a trainee.
  const started = await src.reports(candidates.map((b) => b.report_id).filter((x): x is string => !!x))
  const open = candidates.filter((b) => !b.report_id || started.get(b.report_id)?.status !== 'completed')

  const trainees = traineeIds.map((id) => ({ id, name: nameOf.get(id) ?? 'Trainee' })).sort((a, b) => a.name.localeCompare(b.name))
  const dayOff = await readDaysOff(traineeIds)
  const blocked: AssignOptions['blocked'] = {}
  for (const b of open) {
    blocked[b.id] = {}
    for (const t of trainees) blocked[b.id][t.id] = clashFor(t, b, bookings, sessions, dayOff.get(t.id) ?? null)
  }
  return {
    horizonDays: ASSIGN_HORIZON_DAYS,
    bookings: open
      .sort((a, b) => a.inspection_date.localeCompare(b.inspection_date) || a.slot_time.localeCompare(b.slot_time))
      .map((b) => ({
        id: b.id,
        date: b.inspection_date,
        time: timeLabel(b.slot_time),
        car: [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' ') || 'Vehicle',
        area: areaLabel(b) ?? '',
        pkg: isB2B(b.customer_source) ? B2B_ACCOUNTS[b.customer_source].name : PKG_LABEL[pkgOf(b.package_id)],
        mainId: b.assigned_inspector!,
        mainName: nameOf.get(b.assigned_inspector!) ?? 'Inspector',
        started: !!b.report_id,
      })),
    trainees,
    blocked,
  }
}

/** Why `trainee` can't shadow booking `b` (null = free): day off, or another job / hold / session overlapping. */
function clashFor(
  trainee: { id: string; name: string },
  b: SessionBooking,
  all: SessionBooking[],
  sessions: SessionRow[],
  dayOff: number | null,
): string | null {
  const who = firstName(trainee.name)
  if (dayOff !== null && dayOff === weekdayOf(b.inspection_date)) return `${who} is off on ${WEEKDAYS[dayOff]}s`
  const span = jobSpan(b)
  const shadowed = new Set(sessions.filter((s) => !s.cancelled_at && s.trainee_id === trainee.id && s.booking_id).map((s) => s.booking_id!))
  const busy: BusyJob[] = all
    .filter((x) => x.id !== b.id && x.inspection_date === b.inspection_date)
    .filter(
      (x) =>
        (x.assigned_inspector === trainee.id && ACTIVE_JOB.includes(x.booking_status)) ||
        // v591: a pending payment reserves nothing, so it never makes a trainee busy.
        shadowed.has(x.id),
    )
    .map((x) => ({ ...jobSpan(x), label: `${shadowed.has(x.id) ? 'a training inspection' : x.booking_status === 'pending_payment' ? 'a payment hold' : 'a job'} at ${timeLabel(x.slot_time)}` }))
  const hit = busy.find((j) => j.start < span.end && span.start < j.end)
  return hit ? `${who} already has ${hit.label}` : null
}

async function upcomingBookings(from: string, to: string): Promise<SessionBooking[]> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    return demoBookingsState().bookings.filter((b) => b.inspection_date >= from && b.inspection_date <= to)
  }
  const db = isServiceConfigured() ? createServiceClient() : ((await createClient()) as unknown as Db)
  return readBookingRows((cols) =>
    db.from('bookings').select(cols).gte('inspection_date', from).lte('inspection_date', to).neq('booking_status', 'cancelled').order('inspection_date').limit(1000),
  )
}

async function readDaysOff(ids: string[]): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>()
  if (!ids.length) return out
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    for (const i of demoBookingsState().inspectors) if (ids.includes(i.id)) out.set(i.id, i.day_off ?? null)
    return out
  }
  const db = isServiceConfigured() ? createServiceClient() : ((await createClient()) as unknown as Db)
  const { data, error } = await db.from('inspector_profiles').select('id, day_off').in('id', ids)
  // Before migration 028 nobody has a day off.
  if (error) return out
  for (const r of (data as { id: string; day_off: number | null }[]) ?? []) out.set(r.id, r.day_off ?? null)
  return out
}

/**
 * Re-check (server side, at assign time) that `traineeId` can shadow `bookingId`.
 * Returns the booking, or why not.
 */
export async function checkAssignable(bookingId: string, traineeId: string): Promise<{ booking: SessionBooking; mainId: string } | { error: string }> {
  const src = await serviceSource()
  const [sessions, people, settings] = await Promise.all([src.sessions({ live: true }), src.people(), src.settings()])
  if (sessions === null) return { error: 'Training sessions need migration 037. Apply it first.' }
  const trainee = people.find((p) => p.id === traineeId)
  if (!trainee || !traineeToday(settings, traineeId)) return { error: 'Choose a trainee (pay role Trainee in Payroll).' }
  const today = dubaiToday()
  // The same window the dialog offers (plus a day, for a booking listed just before midnight).
  const bookings = await upcomingBookings(today, shiftDay(today, ASSIGN_HORIZON_DAYS + 1))
  const b = bookings.find((x) => x.id === bookingId)
  if (!b) return { error: 'Choose an upcoming booking.' }
  if (!ASSIGNABLE.includes(b.booking_status)) return { error: 'Only a confirmed booking that is not completed or cancelled can take a trainee.' }
  if (!b.assigned_inspector) return { error: 'Assign an inspector to the booking first.' }
  if (b.assigned_inspector === traineeId) return { error: `${firstName(trainee.full_name)} is the inspector on this booking.` }
  if (sessions.some((s) => s.booking_id === b.id)) return { error: 'This inspection already has a training session.' }
  if (b.report_id) {
    const rep = (await src.reports([b.report_id])).get(b.report_id)
    if (rep?.status === 'completed') return { error: 'The report for this inspection is already submitted.' }
  }
  const off = (await readDaysOff([traineeId])).get(traineeId) ?? null
  const clash = clashFor({ id: traineeId, name: trainee.full_name }, b, bookings, sessions, off)
  return clash ? { error: `${clash}.` } : { booking: b, mainId: b.assigned_inspector }
}

// ── One session (/training/session/[id]) ─────────────────────────────────────

export interface ReviewItem extends CompareItem {
  review: { decision: ReviewDecision; reason: string; updatedAt: string; by: string | null } | null
}

export interface ReviewSection {
  id: string
  title: string
  items: ReviewItem[]
  /** Items in the section that match on both. */
  matched: number
  /** Those matching items (v296 "N matching findings · Show"), without photos. */
  matches: CompareItem[]
}

export type SessionMode = 'admin' | 'main' | 'trainee'

export interface SessionDetail {
  mode: SessionMode
  summary: SessionSummary
  /** Both submitted (admin / main): the side-by-side. */
  cmp: PairComparison | null
  /** Differences grouped by section, with the trainer's decisions. */
  sections: ReviewSection[]
  score: SessionScore | null
  draft: { text: string; source: SummarySource | null; updatedAt: string | null }
  latest: ReleaseRow | null
  /** Trainee: the section keys already acknowledged on the latest release. */
  acked: string[]
}

/** null = not found / not allowed / 037 missing. */
export async function getSessionDetail(viewer: Viewer, id: string): Promise<SessionDetail | null> {
  if (!idOk(id)) return null
  const src = await sourceFor(viewer)
  const rows = await src.sessions({ ids: [id] })
  const row = rows?.[0]
  if (!row) return null
  const mode: SessionMode | null = viewer.admin ? 'admin' : row.main_inspector_id === viewer.id ? 'main' : row.trainee_id === viewer.id ? 'trainee' : null
  if (!mode) return null
  const [e] = await enrich(src, [row])
  const people = await src.people()
  const nameOf = new Map(people.map((p) => [p.id, p.full_name]))

  // The trainee reads only the frozen release.
  if (mode === 'trainee') {
    return {
      mode,
      summary: forViewer(viewer, e),
      cmp: null,
      sections: [],
      score: e.latest?.summary_snapshot?.score ?? null,
      draft: { text: '', source: null, updatedAt: null },
      latest: e.latest,
      acked: e.acks.map((a) => a.section_key),
    }
  }

  let cmp: PairComparison | null = null
  const sections: ReviewSection[] = []
  let score: SessionScore | null = null
  if (e.sections && e.main && e.trainee) {
    cmp = buildComparison(viewer, `session-${row.id}`, e.main as TrainingFullReport, e.trainee as TrainingFullReport, {
      ref: { id: row.main_inspector_id, name: e.summary.main.name, trainee: false },
      other: { id: row.trainee_id, name: e.summary.trainee.name, trainee: true },
    })
    const byKey = new Map(e.reviews.map((r) => [r.item_key, r]))
    for (const s of e.sections) {
      const diffs = s.items.filter(isDifference)
      sections.push({
        id: s.id,
        title: s.title,
        matched: s.matched,
        items: diffs.map((i) => {
          const r = byKey.get(i.key)
          return { ...i, review: r ? { decision: r.decision, reason: r.reason, updatedAt: r.updated_at, by: r.decided_by ? (nameOf.get(r.decided_by) ?? null) : null } : null }
        }),
        matches: s.items.filter((i) => i.verdict === 'match').map(withoutPhotos),
      })
    }
    score = scorePair(e.items!, byKey)
    // Each side's photos on every difference (v298 photo evidence).
    await signEvidence(sections.flatMap((s) => s.items))
  }
  return {
    mode,
    summary: e.summary,
    cmp,
    sections,
    score,
    draft: { text: mode === 'admin' ? (row.summary_draft ?? '') : '', source: row.summary_source, updatedAt: row.summary_updated_at },
    latest: e.latest,
    acked: e.acks.map((a) => a.section_key),
  }
}

/** Everything the review actions need about one session, read as the service role. */
export async function loadSessionForAction(id: string) {
  if (!idOk(id)) return null
  const src = await serviceSource()
  const rows = await src.sessions({ ids: [id] })
  const row = rows?.[0]
  if (!row) return null
  const [e] = await enrich(src, [row])
  return e
}

// ── Trainee report ↔ customer report (Reports ▸ Compare, client mockup v591) ─

export interface CompareParty {
  reportId: string
  reference: string | null
  name: string
  status: ReportStatus | null
}

export interface TraineeCompare {
  car: string
  date: string | null
  pkg: string
  tag: string | null
  location: string | null
  trainee: CompareParty
  /** The customer report of the same car / booking; null when none is found (yet). */
  customer: CompareParty | null
  /** Why there is nothing to compare yet; null when `cmp` is set. */
  pending: string | null
  /** ref = the customer report, other = the trainee's (both submitted). */
  cmp: PairComparison | null
}

/**
 * The read-only side-by-side behind "↔ Compare" on a trainee report (v591: the
 * Training page and its feedback workflow are gone). The pairing is the one
 * this module already uses: the report's training session (the booking's
 * customer report), else — a trainee report written outside a session — the
 * same car (VIN, else plate) inspected by a non-trainee within SAME_JOB_DAYS.
 * Only the CEO / Admin, the trainee who wrote it and the session's main
 * inspector may open it; null otherwise. Both reports must be submitted before
 * anything is compared.
 */
export async function getTraineeCompare(viewer: Viewer, report: InspectionReport): Promise<TraineeCompare | null> {
  const own = report.inspector_id === viewer.id
  const base = {
    car: vehicle(report),
    date: report.inspection_date ?? null,
    pkg: PKG_LABEL[pkgOf(report.package_type)],
    tag: tagOf(report),
    location: report.inspection_location ?? null,
  }
  const traineeSide = (name: string): CompareParty => ({ reportId: report.id, reference: report.report_reference, name, status: report.status })
  const notSubmitted = own ? 'Submit your report first — the comparison opens once both reports are in.' : 'The trainee report is still a draft.'

  // 1. Its training session.
  const sid = report.training_session_id
  if (sid && idOk(sid)) {
    const src = await sourceFor(viewer)
    const row = (await src.sessions({ ids: [sid] }))?.[0]
    if (row && (row.trainee_report_id === report.id || row.trainee_id === report.inspector_id)) {
      if (!viewer.admin && !own && row.main_inspector_id !== viewer.id) return null
      const [e] = await enrich(src, [row])
      const s = e.summary
      const customer: CompareParty | null = s.main.reportId ? { reportId: s.main.reportId, reference: s.main.reference, name: s.main.name, status: s.main.status } : null
      const out = { ...base, car: s.car, date: s.date, pkg: s.pkg, tag: s.tag ?? base.tag, location: s.area ?? base.location, trainee: traineeSide(s.trainee.name), customer }
      if (report.status !== 'completed') return { ...out, pending: notSubmitted, cmp: null }
      if (!customer) return { ...out, pending: `${firstName(s.main.name)} hasn’t started the customer report yet.`, cmp: null }
      if (!e.sections || !e.main || !e.trainee) return { ...out, pending: 'Customer report not submitted yet.', cmp: null }
      const cmp = buildComparison(viewer, `session-${row.id}`, e.main as TrainingFullReport, e.trainee as TrainingFullReport, {
        ref: { id: row.main_inspector_id, name: s.main.name, trainee: false },
        other: { id: row.trainee_id, name: s.trainee.name, trainee: true },
      })
      await signEvidence(cmp.sections.flatMap((x) => x.items))
      return { ...out, pending: null, cmp }
    }
  }

  // 2. No session (a trainee's own report, v591): the same car, inspected by someone who
  //    isn't a trainee, within the job window — re-resolved on every view, so a customer
  //    report written after the trainee's is picked up as soon as it's submitted.
  if (!viewer.admin && !own) return null
  const c = await client(viewer)
  const [people, settings] = await Promise.all([readPeople(c), readSettings(c)])
  const nameOf = new Map(people.map((p) => [p.id, p.full_name]))
  const traineeName = (report.inspector_id && nameOf.get(report.inspector_id)) || 'Trainee'
  const out = { ...base, trainee: traineeSide(traineeName) }
  const day = report.inspection_date
  if (!day || !carIdentity(report.vin, report.plate_number)) {
    const why = report.status === 'completed' ? 'No VIN or plate on this report, so its customer report can’t be matched.' : notSubmitted
    return { ...out, customer: null, pending: why, cmp: null }
  }
  const pool = await customerPool(c, shiftDay(day, -SAME_JOB_DAYS), shiftDay(day, SAME_JOB_DAYS + 1))
  const match = pickCustomer(report, pool, traineeTest(settings))
  const mainName = match ? (nameOf.get(match.inspector_id!) ?? 'Inspector') : ''
  const customer: CompareParty | null = match ? { reportId: match.id, reference: match.report_reference, name: mainName, status: 'completed' } : null
  if (report.status !== 'completed') return { ...out, customer, pending: notSubmitted, cmp: null }
  if (!match) return { ...out, customer: null, pending: 'No customer report for this car yet — it’s matched by VIN or plate within 2 days once one is submitted.', cmp: null }
  // The preview's pool rows are full reports already; live reads the checklist now.
  const detail = 'checklist' in match ? (match as TrainingFullReport) : (await readDetails(c, [match.id])).get(match.id)
  if (!detail) return { ...out, customer, pending: 'The customer report couldn’t be read.', cmp: null }
  const cmp = buildComparison(viewer, pairKey(match.id, report.id), { ...match, ...detail } as TrainingFullReport, asSessionReport(report) as TrainingFullReport, {
    ref: { id: match.inspector_id!, name: mainName, trainee: false },
    other: { id: report.inspector_id ?? '', name: traineeName, trainee: true },
  })
  await signEvidence(cmp.sections.flatMap((x) => x.items))
  return { ...out, customer, pending: null, cmp }
}

type CarFactsRow = Pick<InspectionReport, 'id' | 'inspector_id' | 'vin' | 'plate_number' | 'inspection_date'>

/**
 * Submitted customer reports dated in [start, end) that a trainee's own report can
 * pair with. Live: the completed reports outside sessions (readReports). Preview: the
 * demo report store, where the reports written in the preview live (full rows).
 */
async function customerPool(c: Db | null, start: string, end: string): Promise<TrainingReport[]> {
  if (c) return readReports(c, start, end)
  const { demoListReports } = await import('./demo')
  return demoListReports()
    .filter((r) => r.status === 'completed' && r.report_role !== 'training' && !!r.inspection_date && r.inspection_date >= start && r.inspection_date < end)
    .map((r) => asSessionReport(r))
}

/** The customer report a trainee report pairs with: same car, a non-trainee author, the closest day within SAME_JOB_DAYS. */
function pickCustomer(r: CarFactsRow, pool: TrainingReport[], isTrainee: (x: TrainingReport) => boolean): TrainingReport | null {
  const day = r.inspection_date
  if (!day || !carIdentity(r.vin, r.plate_number)) return null
  const lo = shiftDay(day, -SAME_JOB_DAYS)
  const hi = shiftDay(day, SAME_JOB_DAYS)
  const gap = (x: TrainingReport) => Math.abs(Date.parse(x.inspection_date) - Date.parse(day))
  return (
    pool
      .filter((x) => x.id !== r.id && x.inspector_id && x.inspector_id !== r.inspector_id && !isTrainee(x) && x.inspection_date >= lo && x.inspection_date <= hi)
      .filter((x) => sameCar({ vin: x.vin, plate: x.plate_number }, { vin: r.vin, plate: r.plate_number }))
      .sort((a, b) => gap(a) - gap(b) || byTime(a, b))[0] ?? null
  )
}

/**
 * The Reports list's trainee reports written outside a session: the customer report
 * each pairs with today (reference), by the same rule as Compare. One read for the list.
 */
export async function traineeReportMatches(viewer: Viewer, reports: CarFactsRow[]): Promise<Map<string, { reference: string | null }>> {
  const out = new Map<string, { reference: string | null }>()
  const want = reports.filter((r) => r.inspection_date && carIdentity(r.vin, r.plate_number))
  if (!want.length) return out
  const c = await client(viewer)
  const days = want.map((r) => r.inspection_date!).sort()
  const [settings, pool] = await Promise.all([readSettings(c), customerPool(c, shiftDay(days[0], -SAME_JOB_DAYS), shiftDay(days[days.length - 1], SAME_JOB_DAYS + 1))])
  const isTrainee = traineeTest(settings)
  for (const r of want) {
    const m = pickCustomer(r, pool, isTrainee)
    if (m) out.set(r.id, { reference: m.report_reference })
  }
  return out
}

/// ── AI performance summary ───────────────────────────────────────────────────

const answerText = (a: Answer | null) => (a ? a.label : 'not in package')

/** Everything the summary (AI or template) and the release snapshot are built from. */
export interface SummaryInput {
  mainName: string
  traineeName: string
  car: string
  pkg: string
  date: string
  items: CompareItem[]
  reviews: Pick<ReviewRow, 'item_key' | 'decision' | 'reason'>[]
  mainRecommendation: AnyRecommendation | null
  traineeRecommendation: AnyRecommendation | null
}

export function summaryInputOf(e: Enriched): SummaryInput {
  return {
    mainName: e.summary.main.name,
    traineeName: e.summary.trainee.name,
    car: e.summary.car,
    pkg: e.summary.pkg,
    date: e.summary.date,
    items: e.items ?? [],
    reviews: e.reviews,
    mainRecommendation: e.main?.buyer_recommendation ?? null,
    traineeRecommendation: e.trainee?.buyer_recommendation ?? null,
  }
}

const recText = (r: AnyRecommendation | null) => {
  const v = normalizeRecommendation(r)
  return v ? RECOMMENDATION_LABEL[v] : null
}
const pctOf = (v: number | null) => (v === null ? '–' : `${Math.round(v * 1000) / 10}%`)

/** The four headings every summary uses (the model is asked for the same). */
export const SUMMARY_HEADINGS = ['What you got right', 'What you missed', 'Where your grading differed', 'What to improve next time'] as const

/**
 * What the model may draw on: the scorecard and every difference with the
 * trainer's decision AND reason — the reasons are the coaching, not just the
 * raw diffs.
 */
export function summaryDigest(x: SummaryInput): string {
  const main = firstName(x.mainName)
  const trainee = firstName(x.traineeName)
  const byKey = new Map(x.reviews.map((r) => [r.item_key, r]))
  const score = scorePair(x.items, byKey)
  const lines: string[] = []
  lines.push(`Vehicle: ${x.car} (${x.pkg} package), inspected ${x.date}.`)
  lines.push(`Main inspector (the reference): ${main}. Trainee: ${trainee}.`)
  lines.push(`Checks compared: ${score.total}; matched exactly: ${score.exact} (${pctOf(score.similarity)}); differences: ${score.differences}.`)
  lines.push(
    `Missed Major: ${score.missedMajor}; missed Minor: ${score.missedMinor}; trainee-only findings: ${score.extra}; Minor graded Major: ${score.overgraded}; Major graded Minor: ${score.undergraded}.`,
  )
  lines.push(`Final recommendation — ${main}: ${recText(x.mainRecommendation) ?? 'not given'}; ${trainee}: ${recText(x.traineeRecommendation) ?? 'not given'}.`)
  const caught = x.items.filter((i) => i.verdict === 'match' && i.ref && flagged(i.ref)).map((i) => `${i.section} › ${i.title} (${i.ref!.label})`)
  if (caught.length) lines.push(`Findings both recorded the same: ${caught.slice(0, 12).join('; ')}${caught.length > 12 ? ` (+${caught.length - 12} more)` : ''}.`)
  lines.push('')
  lines.push('Every difference, with the trainer’s decision and reason:')
  for (const i of x.items.filter(isDifference)) {
    const r = byKey.get(i.key)
    const kind = i.verdict === 'missed' ? 'missed by the trainee' : i.verdict === 'over' ? 'trainee-only finding' : 'graded differently'
    const say = (a: Answer | null) => `${answerText(a)}${a?.note ? ` ("${a.note.slice(0, 200)}")` : ''}`
    lines.push(
      `- ${i.section} › ${i.title} [${kind}]: ${main} ${say(i.ref)}; ${trainee} ${say(i.other)}. Trainer: ${r ? `${DECISION_LABEL(r.decision, main, trainee)} — ${r.reason.trim()}` : 'not reviewed'}.`,
    )
  }
  if (!x.items.some(isDifference)) lines.push('- None: every check matched.')
  return lines.join('\n').slice(0, 16000)
}

/** The no-AI summary: the same four headings, built from the decisions and reasons. */
export function templateSummary(x: SummaryInput): string {
  const main = firstName(x.mainName)
  const byKey = new Map(x.reviews.map((r) => [r.item_key, r]))
  const s = scorePair(x.items, byKey)
  const diffs = x.items.filter(isDifference)
  const decisionOf = (i: CompareItem) => byKey.get(i.key)?.decision
  const accepted = (i: CompareItem) => decisionOf(i) === 'trainee' || decisionOf(i) === 'both'
  const why = (i: CompareItem) => {
    const r = byKey.get(i.key)
    const text = r?.reason.trim().replace(/[.\s]+$/, '')
    return text ? ` Trainer: ${text}.` : ''
  }
  const names = (list: CompareItem[], n = 6) => list.slice(0, n).map((i) => i.title).join(', ') + (list.length > n ? ` and ${list.length - n} more` : '')
  const recA = recText(x.mainRecommendation)
  const recB = recText(x.traineeRecommendation)

  const right: string[] = [`${s.exact} of ${s.total} checks matched ${main}'s report (${pctOf(s.similarity)}).`]
  const caught = x.items.filter((i) => i.verdict === 'match' && i.ref && flagged(i.ref))
  if (caught.length) right.push(`You found the same issues on ${names(caught)}.`)
  if (recA && recB && recA === recB) right.push(`Your final recommendation matched: ${recB}.`)
  for (const i of diffs.filter(accepted).slice(0, 4)) right.push(`${i.title}: the trainer accepted your call.${why(i)}`)

  const missed = diffs.filter((i) => i.verdict === 'missed' && !accepted(i))
  const missedLines = missed.length ? missed.slice(0, 8).map((i) => `${i.title} (${main}: ${answerText(i.ref)}).${why(i)}`) : ['Nothing the main inspector recorded was missed.']

  const graded = diffs.filter((i) => i.verdict !== 'missed' && !accepted(i))
  const differentLines = graded.length
    ? graded.slice(0, 8).map((i) => `${i.title}: ${main} ${answerText(i.ref)}, you ${answerText(i.other)}.${why(i)}`)
    : ['No grading differences the trainer disagreed with.']

  const improve: string[] = []
  const missedMajor = missed.filter((i) => i.ref?.tone === 'major')
  if (missedMajor.length) improve.push(`Prioritise Major faults: ${names(missedMajor, 4)}.`)
  const sections = [...new Set(missed.map((i) => i.section))]
  if (sections.length) improve.push(`Slow down in ${sections.slice(0, 3).join(', ')} and finish every check there before moving on.`)
  if (s.overgraded || s.undergraded) improve.push('Apply Major vs Minor consistently: Major is a safety, structural or costly mechanical fault.')
  if ((s.falseMajor ?? 0) + (s.falseMinor ?? 0) > 0) improve.push('Only record a finding when the evidence supports it, under the most specific checklist item.')
  const recheck = diffs.filter((i) => decisionOf(i) === 'recheck')
  if (recheck.length) improve.push(`Re-check these with your trainer: ${names(recheck, 4)}.`)
  if (!improve.length) improve.push('Keep the same checking order and evidence standard on the next paired inspection.')

  const block = (title: string, lines: string[]) => `${title}\n${lines.map((l) => `- ${l}`).join('\n')}`
  return [
    block(SUMMARY_HEADINGS[0], right),
    block(SUMMARY_HEADINGS[1], missedLines),
    block(SUMMARY_HEADINGS[2], differentLines),
    block(SUMMARY_HEADINGS[3], improve),
  ].join('\n\n')
}

/** The frozen release: summary, scorecard and every reviewed difference. */
export function buildSnapshot(x: SummaryInput, summary: string): { snapshot: ReleaseSnapshot; required: string[] } {
  const byKey = new Map(x.reviews.map((r) => [r.item_key, r]))
  const items: SnapshotItem[] = x.items.filter(isDifference).flatMap((i) => {
    const r = byKey.get(i.key)
    return r?.reason.trim()
      ? // Photos stay out of the frozen release: their signed urls expire.
        [{ key: i.key, sectionId: i.sectionId, section: i.section, title: i.title, verdict: i.verdict, main: bareAnswer(i.ref), trainee: bareAnswer(i.other), decision: r.decision, reason: r.reason.trim() }]
      : []
  })
  return {
    snapshot: {
      summary,
      score: scorePair(x.items, byKey),
      items,
      mainName: x.mainName,
      traineeName: x.traineeName,
      car: x.car,
      date: x.date,
      mainRecommendation: recText(x.mainRecommendation),
      traineeRecommendation: recText(x.traineeRecommendation),
    },
    required: requiredSections(items),
  }
}

export type EnrichedSession = Enriched

// ── For the lead's files (My Jobs, nav badge, booking → report) ──────────────

export interface TraineeSessionJob {
  sessionId: string
  bookingId: string
  date: string
  /** 'HH:mm' */
  slot: string
  /** '4:15 PM' */
  time: string
  minutes: number
  car: string
  area: string
  address: string
  /** The trainee drives there themselves (v338): the job's customer, numbers and pin. */
  customer: string
  packageName: string
  buyer: { shown: string | null; dial: string | null }
  seller: { shown: string | null; dial: string | null }
  /** Google Maps: the exact pin when the customer shared one, else the coordinates / address. */
  mapsUrl: string
  exactPin: boolean
  mainId: string
  mainName: string
  /** The trainee's own report, when started. */
  reportId: string | null
  reportStatus: ReportStatus | null
}

const shownPhone = (v: string | null | undefined) => v?.trim().replace(/\s+/g, ' ') || null
const dialPhone = (v: string | null | undefined) => (v ? normalizePhoneForWa(v) : '') || null

/**
 * The trainee's training inspections dated in [from, to] (YYYY-MM-DD,
 * inclusive) — their schedule reads sessions instead of shadow bookings.
 * For My Jobs / dispatch. Empty before migration 037.
 */
export async function getTraineeSessions(traineeId: string, from: string, to: string): Promise<TraineeSessionJob[]> {
  const src = await serviceSource()
  const rows = await src.sessions({ trainee: traineeId, live: true })
  if (!rows?.length) return []
  const withBooking = rows.filter((r) => r.booking_id)
  const [bookings, people, reports] = await Promise.all([
    src.bookings(withBooking.map((r) => r.booking_id!)),
    src.people(),
    src.reports(withBooking.map((r) => r.trainee_report_id).filter((x): x is string => !!x)),
  ])
  const nameOf = new Map(people.map((p) => [p.id, p.full_name]))
  const jobs = withBooking.flatMap((r) => {
    const b = bookings.get(r.booking_id!)
    if (!b || b.booking_status === 'cancelled' || b.inspection_date < from || b.inspection_date > to) return []
    const rep = r.trainee_report_id ? reports.get(r.trainee_report_id) : undefined
    return [
      {
        sessionId: r.id,
        bookingId: b.id,
        date: b.inspection_date,
        slot: b.slot_time,
        time: timeLabel(b.slot_time),
        minutes: JOB_MINUTES[jobTypeOf(b)],
        car: [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' ') || 'Vehicle',
        area: areaLabel(b) ?? '',
        address: b.address,
        customer: b.customer_name || 'Customer',
        packageName: b.package_name || PKG_LABEL[pkgOf(b.package_id)],
        buyer: { shown: shownPhone(b.customer_phone), dial: dialPhone(b.customer_phone) },
        seller: { shown: shownPhone(b.seller_phone), dial: dialPhone(b.seller_phone) },
        mapsUrl: b.location_url || googleMapsUrl({ location_lat: b.location_lat ?? null, location_lng: b.location_lng ?? null, address: b.address, emirate: b.emirate }),
        exactPin: Boolean(b.location_url || (b.location_lat != null && b.location_lng != null)),
        mainId: r.main_inspector_id,
        mainName: nameOf.get(r.main_inspector_id) ?? 'Inspector',
        reportId: rep?.id ?? null,
        reportStatus: (rep?.status as ReportStatus | undefined) ?? null,
      },
    ]
  })
  return jobs.sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot))
}

/** Every live session's trainee time in [from, to] — feed to dispatch so it never double-books a trainee. */
export async function getTrainingBusy(from: string, to: string): Promise<{ traineeId: string; bookingId: string; date: string; slot: string; minutes: number }[]> {
  const src = await serviceSource()
  const rows = await src.sessions({ live: true })
  if (!rows?.length) return []
  const bookings = await src.bookings(rows.map((r) => r.booking_id).filter((x): x is string => !!x))
  return rows.flatMap((r) => {
    const b = r.booking_id ? bookings.get(r.booking_id) : undefined
    if (!b || b.booking_status === 'cancelled' || b.inspection_date < from || b.inspection_date > to) return []
    return [{ traineeId: r.trainee_id, bookingId: b.id, date: b.inspection_date, slot: b.slot_time, minutes: JOB_MINUTES[jobTypeOf(b)] }]
  })
}

/** Released feedback the trainee hasn't marked read (nav badge). 0 before migration 037. */
export async function unreadFeedbackCount(traineeId: string): Promise<number> {
  try {
    const src = await serviceSource()
    const rows = await src.sessions({ trainee: traineeId, live: true })
    if (!rows?.length) return 0
    const releases = await src.releases(rows.map((r) => r.id))
    const latest = new Map<string, ReleaseRow>()
    for (const r of releases) if (!latest.has(r.session_id) || r.revision > latest.get(r.session_id)!.revision) latest.set(r.session_id, r)
    return [...latest.values()].filter((r) => !r.read_at).length
  } catch (e) {
    console.error('[unreadFeedbackCount]', e)
    return 0
  }
}

/**
 * The booking's customer report was just created or opened: tie it to the
 * booking's live training session, if any (report_role 'customer',
 * training_session_id, session.main_report_id). A still-untouched
 * default-pass draft is reset to blank so every item gets an explicit answer.
 * Best effort and idempotent; returns the session id, or null.
 */
export async function linkReportToSession(bookingId: string, reportId: string): Promise<string | null> {
  try {
    if (IS_DEMO) return (await demo()).demoLinkMainReport(bookingId, reportId)
    if (!isServiceConfigured()) return null
    const db = createServiceClient()
    const { data: s, error } = await db
      .from('training_sessions')
      .select('id, main_inspector_id, trainee_id, main_report_id, trainee_report_id')
      .eq('booking_id', bookingId)
      .is('cancelled_at', null)
      .maybeSingle()
    if (error || !s) return null
    if (s.main_report_id && s.main_report_id !== reportId) return null
    if (s.trainee_report_id === reportId) return null
    if (!s.main_report_id) {
      const { data: claimed, error: claimErr } = await db
        .from('training_sessions')
        .update({ main_report_id: reportId })
        .eq('id', s.id)
        .is('main_report_id', null)
        .select('id')
        .maybeSingle()
      if (claimErr) throw new Error(claimErr.message)
      // Another report took the slot first: leave this one alone.
      if (!claimed) return null
    }
    const { data: rep } = await db
      .from('inspection_reports')
      .select('id, inspector_id, status, package_type, checklist, training_session_id, report_role')
      .eq('id', reportId)
      .maybeSingle()
    if (!rep) return s.id
    // The booking was reassigned after the session was set up: the report's author is the main inspector now.
    if (rep.inspector_id && rep.inspector_id !== s.main_inspector_id && rep.inspector_id !== s.trainee_id) {
      await db.from('training_sessions').update({ main_inspector_id: rep.inspector_id }).eq('id', s.id)
    }
    const patch: Record<string, unknown> = {}
    if (rep.training_session_id !== s.id) patch.training_session_id = s.id
    if (rep.report_role !== 'customer') patch.report_role = 'customer'
    if (rep.status === 'draft' && isUntouchedSeed(rep.package_type as PackageType, rep.checklist as ChecklistData)) patch.checklist = blankSessionChecklist(rep.package_type as PackageType)
    if (Object.keys(patch).length) {
      const { error: upErr } = await db.from('inspection_reports').update(patch).eq('id', reportId)
      if (upErr) throw new Error(upErr.message)
    }
    return s.id
  } catch (e) {
    console.error('[linkReportToSession]', e)
    return null
  }
}

/** The booking whose customer report this is (bookings.report_id), if any. */
async function bookingOfReport(reportId: string): Promise<string | null> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    return demoBookingsState().bookings.find((b) => b.report_id === reportId)?.id ?? null
  }
  if (!isServiceConfigured()) return null
  const { data } = await createServiceClient().from('bookings').select('id').eq('report_id', reportId).maybeSingle()
  return (data?.id as string | undefined) ?? null
}

/**
 * The submit rules for a session report, checked by completeReport. Returns
 * an error message, or null when the report may be completed.
 *  • a training report needs a live session;
 *  • only the session's own people submit their side (the trainee theirs; the
 *    main inspector — or an admin — the customer report);
 *  • every scored checklist item is answered Pass / Minor / Major.
 */
export async function trainingCompletionError(
  report: Pick<InspectionReport, 'id' | 'package_type' | 'checklist' | 'inspector_id' | 'report_role' | 'training_session_id'>,
  user: { id: string; admin: boolean },
): Promise<string | null> {
  const training = report.report_role === 'training'
  let sessionId = report.training_session_id ?? null
  const src = await serviceSource()
  // A customer report started before it was linked: find its session through the booking.
  if (!sessionId && !training) {
    const bookingId = await bookingOfReport(report.id)
    if (bookingId) {
      const rows = await src.sessions({ bookingIds: [bookingId], live: true })
      if (rows?.[0]) sessionId = (await linkReportToSession(bookingId, report.id)) ?? null
    }
  }
  // v591: a trainee's own report (no session) is compared by car on Reports ▸ Compare — only its author submits it.
  if (!sessionId) return training && user.id !== report.inspector_id && !user.admin ? 'Only the trainee who wrote this report can submit it.' : null
  const rows = await src.sessions({ ids: [sessionId] })
  if (rows === null) return training ? 'Training sessions need migration 037.' : null
  const s = rows[0]
  if (!s || s.cancelled_at) return training ? 'This training session was cancelled, so the report can’t be submitted.' : null

  if (training) {
    if (s.trainee_report_id !== report.id || s.trainee_id !== report.inspector_id) return 'This report isn’t the trainee report of its session.'
    if (user.id !== s.trainee_id) return 'Only the trainee can submit their training report.'
  } else {
    if (s.main_report_id && s.main_report_id !== report.id) return null
    // The booking's own inspector (the report's author), or an admin, submits the customer report.
    if (user.id !== s.main_inspector_id && user.id !== report.inspector_id && !user.admin) return 'Only the main inspector can submit the customer report of a training session.'
  }
  const missing = unansweredItems(pkgOf(report.package_type), report.checklist)
  if (missing.length) {
    const list = missing.slice(0, 4).map((m) => `${m.section} › ${m.title}`).join(', ')
    return `Answer every checklist item (Pass, Minor or Major) before submitting — this is a training inspection. ${missing.length} still unanswered: ${list}${missing.length > 4 ? ` and ${missing.length - 4} more` : ''}.`
  }
  return null
}
