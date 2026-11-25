import { LATEST_START_MIN, earliestStartMin, estimateDrive, type Drive, type Place } from './travel'

/**
 * Scheduling engine — one engine, two stages (client mockup v456):
 *   Quick Availability = the preview ("can we do 2 PM?"),
 *   Dispatch           = the commit (who goes, once the job is paid/confirmed).
 * The team timeline and My Jobs use the same day plan, so everyone sees the
 * same drive / wait / home-break instructions.
 *
 * Priority order: the customer's timing → cost and wasted time (efficiency
 * minutes) → fairness, which only breaks ties inside a "similar" band (within
 * 10 minutes and AED 5 of fuel of the best option).
 *
 * Hard checks for an inspector to take a job:
 *   not a trainee (they only shadow) · working day · no overlap with their jobs / provisional paid work (pending
 *   payments never block — v591) · reachable from the previous job (or from
 *   home, from now, for today's first job) · leaves time to reach the next job
 *   · Alpha jobs only for Alpha inspectors · job 5–6 only when every adjacent
 *   leg is ≤ 25 min or ≤ 18 km · never a 7th job.
 *
 * Everything is minutes from midnight (Dubai) on a calendar date. Pure: no
 * I/O, safe on the server and the client.
 */

// ── Policy (mockup V342_DISPATCH_POLICY / v343Policy) ─────────────────────────

/** The hard blocker for a B2B job (Alpha, Cash & Cars) on anyone but the B2B inspector (Khalid, v456); AssignPanel matches it. */
export const B2B_BLOCKER = 'B2B jobs (Alpha, Cash & Cars) go to the admin'

/** Trainees only shadow (Ronit, 2026-11-23): never offered, held or dispatched for a customer job. */
export const TRAINEE_BLOCKER = 'Trainee — shadows only, no customer jobs'

export const POLICY = {
  /** A wait longer than this counts extra (×1.5 beyond it). */
  longWaitMin: 60,
  longWaitExtraWeight: 0.5,
  /** Home break: at least this long physically at home… */
  minHomeBreakMin: 120,
  /** …and no more than this much extra driving vs going direct. */
  maxHomeExtraDriveMin: 30,
  /** Cost of splitting the day with a home break. */
  splitDayMin: 20,
  /** The "similar" band fairness may choose within. */
  similarMin: 10,
  similarFuelAed: 5,
  /** Normal day; jobs 5–6 need tight routing; never 7. */
  dailyTarget: 4,
  extendedMaxLegMin: 25,
  extendedMaxLegKm: 18,
  hardDailyCap: 7,
  /** Default fuel cost per km (AED 200 tank / 500 km). */
  fuelAedPerKm: 0.4,
  /** Quick Availability grid. */
  gridMin: 15,
  /** "Any time" searches starts up to 6 PM (mockup v456 L27348). */
  anyTimeLatestMin: 18 * 60,
  /** Exact time: alternatives within ±2 h first. */
  alternativesWithinMin: 120,
  /** Any time: move later only for ≥ 30 min saved within 60 min. */
  anyTimeMaxDelayMin: 60,
  anyTimeMinSavingMin: 30,
  /** Window / Any time: a pending payment that moves to a colleague vs one that becomes First Paid Wins. */
  pendingMovedPenalty: 5,
  pendingConflictPenalty: 25,
  /** Meal allowance for a long gap without a home break (AED, once a day). */
  mealAllowanceAed: 15,
} as const

// ── Inputs ───────────────────────────────────────────────────────────────────

/** A member of the inspection team as the engine sees them. */
export interface Crew {
  id: string
  name: string
  /** 0 = Sunday … 6 = Saturday; null = works every day. */
  dayOff: number | null
  home: Place
  trainee: boolean
  /** May take B2B jobs (Alpha, Cash & Cars) — v456: Khalid only. */
  alpha: boolean
  /**
   * On the inspection team (profile role 'inspector', the manager included).
   * false = someone shown on the timeline only because they hold work in the
   * window (e.g. the CEO): never picked automatically — the database's
   * free_inspector_for() only picks inspectors too. Default true.
   */
  inspects?: boolean
  /** AED per car, for the fairness tie-break (optional). */
  commissionRate?: number
  /** AED per km of driving (their car), default POLICY.fuelAedPerKm. */
  fuelAedPerKm?: number
}

/**
 * Anything on the schedule:
 *  - job          an active job assigned to `inspectorId` (paid → done, or a confirmed cash / invoice job)
 *  - pending      an unpaid request (v591 Pending payment): never blocks; `inspectorId` = the tentative inspector it's drawn on
 *  - paid_waiting paid / confirmed, not yet assigned (`inspectorId` = provisional, blocks them)
 */
export type ItemKind = 'job' | 'pending' | 'paid_waiting'

export interface SchedItem {
  id: string
  date: string
  startMin: number
  durationMin: number
  place: Place
  /** Short area label for instructions ("Al Quoz"). */
  area: string
  kind: ItemKind
  inspectorId: string | null
  customer: string
  alpha: boolean
  /** A walk-in job (D1): the inspector was already there — no travel is planned to or from it. */
  onSite?: boolean
  /** Pending: when the request was made (ISO) — when two compete, the newest keeps its inspector. */
  since?: string
}

export interface EngineCtx {
  team: Crew[]
  /** Everything around the dates in question (a week either side is plenty). */
  items: SchedItem[]
  /** Dubai today and the minute of the day now. */
  today: string
  nowMin: number
}

/** A job (or a time being tried) to place. */
export interface Probe {
  id: string
  date: string
  startMin: number
  durationMin: number
  place: Place
  area: string
  alpha: boolean
}

// ── Small helpers ───────────────────────────────────────────────────────────

export const endOf = (x: { startMin: number; durationMin: number }) => x.startMin + x.durationMin
const overlaps = (a: { startMin: number; durationMin: number }, b: { startMin: number; durationMin: number }) =>
  a.startMin < endOf(b) && b.startMin < endOf(a)

export function weekdayOf(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay()
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export const isOff = (c: Crew, date: string) => c.dayOff !== null && c.dayOff === weekdayOf(date)

/** Does this item take the inspector's time? (Pending payments never do.) */
export const occupies = (i: SchedItem) => i.kind !== 'pending' && Boolean(i.inspectorId)

export function formatMin(min: number): string {
  const h24 = Math.floor(min / 60) % 24
  const m = Math.round(min % 60)
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(m).padStart(2, '0')} ${h24 < 12 ? 'AM' : 'PM'}`
}

const ceilTo = (min: number, step: number) => Math.ceil(min / step) * step

/** One inspector's occupying items on a date (minus `excludeId`), by start. */
export function dayOf(ctx: Pick<EngineCtx, 'items'>, inspectorId: string, date: string, excludeId?: string): SchedItem[] {
  return ctx.items
    .filter((i) => i.date === date && i.inspectorId === inspectorId && i.id !== excludeId && occupies(i))
    .sort((a, b) => a.startMin - b.startMin)
}

// ── Gap plans (how an inspector gets from one place to the next) ─────────────

export interface GapPlan {
  /** start = first job of the day (from home); direct = drive then wait nearby; home = home break. */
  kind: 'start' | 'direct' | 'home'
  /** Total driving in this gap, minutes / km. */
  driveMin: number
  km: number | null
  /** Waiting near the next job (direct only). */
  waitMin: number
  /** Time physically at home (home break only). */
  homeMin: number
  /** Home break: drive home / drive out. */
  backMin: number
  outMin: number
  /** When to leave for the next place (start: leave home; home: leave home again). */
  leaveAt: number
  /** Extra driving a home break costs vs going direct. */
  extraDriveMin: number
  /** The planning cost of this gap (efficiency minutes). */
  burden: number
  /** False when a route couldn't be estimated ("travel needs checking"). */
  known: boolean
  /** The direct drive is longer than the gap — flag for dispatch. */
  tooTight: boolean
  /** ≥ 2 h gap, no home break, direct drive fits → meal allowance applies. */
  meal: boolean
  /** Why a home break is or isn't on (instructions). */
  homeReason: string
}

const waitBurden = (wait: number) => wait + Math.max(0, wait - POLICY.longWaitMin) * POLICY.longWaitExtraWeight

/** Drive leaving `home` so as to arrive at `to` by `arriveBy` (iterated: the speed depends on the hour). */
function driveArrivingBy(from: Place, to: Place, arriveBy: number): Drive {
  let d = estimateDrive(from, to, arriveBy - 30)
  for (let i = 0; i < 3 && d.known; i++) d = estimateDrive(from, to, arriveBy - d.minutes)
  return d
}

/** First job of the day: the drive from home. */
export function startPlan(home: Place, to: Place, startMin: number): GapPlan {
  const d = driveArrivingBy(home, to, startMin)
  return {
    kind: 'start',
    driveMin: d.minutes,
    km: d.km,
    waitMin: 0,
    homeMin: 0,
    backMin: 0,
    outMin: 0,
    leaveAt: startMin - d.minutes,
    extraDriveMin: 0,
    burden: d.minutes,
    known: d.known,
    tooTight: false,
    meal: false,
    homeReason: '',
  }
}

/**
 * Between two jobs (v343Policy): a home break only when the inspector would be
 * at home ≥ 120 min AND it costs ≤ 30 min of extra driving; otherwise drive to
 * the next job's area and wait nearby. Never ask the customer to start early.
 */
export function gapPlan(home: Place, from: Place, finish: number, to: Place, start: number): GapPlan {
  const gap = start - finish
  const direct = estimateDrive(from, to, finish)
  const back = estimateDrive(from, home, finish)
  const out = driveArrivingBy(home, to, start)
  const known = direct.known && back.known && out.known
  const rest = gap - back.minutes - out.minutes
  const extra = Math.max(0, back.minutes + out.minutes - direct.minutes)
  const homeOk = known && rest >= POLICY.minHomeBreakMin && extra <= POLICY.maxHomeExtraDriveMin
  const wait = Math.max(0, gap - direct.minutes)
  const homeReason = !known
    ? 'Travel needs checking'
    : rest < POLICY.minHomeBreakMin
      ? 'Less than 2 hours at home'
      : extra > POLICY.maxHomeExtraDriveMin
        ? 'More than 30 minutes extra driving'
        : 'At least 2 hours at home, little extra driving'
  if (homeOk) {
    return {
      kind: 'home',
      driveMin: back.minutes + out.minutes,
      km: back.km != null && out.km != null ? Math.round((back.km + out.km) * 10) / 10 : null,
      waitMin: 0,
      homeMin: rest,
      backMin: back.minutes,
      outMin: out.minutes,
      leaveAt: start - out.minutes,
      extraDriveMin: extra,
      burden: back.minutes + out.minutes + POLICY.splitDayMin,
      known: true,
      tooTight: false,
      meal: false,
      homeReason,
    }
  }
  return {
    kind: 'direct',
    driveMin: direct.minutes,
    km: direct.km,
    waitMin: wait,
    homeMin: 0,
    backMin: 0,
    outMin: 0,
    leaveAt: finish,
    extraDriveMin: 0,
    burden: direct.minutes + waitBurden(wait),
    known: direct.known,
    tooTight: direct.minutes > gap,
    meal: gap >= POLICY.minHomeBreakMin && direct.minutes <= gap,
    homeReason,
  }
}

// ── Candidates ─────────────────────────────────────────────────────────────

/** A pending payment the probe would be sold over (drawn on this inspector at that time). */
export interface PendingImpact {
  item: SchedItem
  /** Another inspector who could take it at the same time (null = the two become First Paid Wins). */
  movesTo: Crew | null
}

export interface Candidate {
  crew: Crew
  feasible: boolean
  /** Why not (hard checks), most important first. */
  blockers: string[]
  dayOff: boolean
  prev: SchedItem | null
  next: SchedItem | null
  before: GapPlan
  after: GapPlan | null
  /** Efficiency minutes — lower is better (before + after burden, + load). */
  efficiency: number
  routeKm: number | null
  fuelAed: number | null
  /** Jobs that day already (occupying), and this one's number. */
  dayJobs: number
  jobNumber: number
  history: { week: number; yesterday: number; commission: number }
  /** 0–1 tie-break inside the similar band (lower = lighter load). */
  fairness: number
  /** Inside the similar band of the best option. */
  similar: boolean
  /** Pending payments drawn on this inspector that overlap the probe. */
  pending: PendingImpact[]
  /** Short "why" chips for the recommendation. */
  why: string[]
}

function historyFor(ctx: EngineCtx, crew: Crew, date: string) {
  const from = addDays(date, -6)
  const yesterday = addDays(date, -1)
  let week = 0
  let y = 0
  for (const i of ctx.items) {
    if (i.kind !== 'job' || i.inspectorId !== crew.id) continue
    if (i.date >= from && i.date <= date) week++
    if (i.date === yesterday) y++
  }
  return { week, yesterday: y, commission: week * (crew.commissionRate ?? 1) }
}

/**
 * Can `crew` take `probe`? Every hard check, plus the efficiency measures the
 * ranking uses. `extra` adds hypothetical occupying items (used to test whether
 * a pending payment could move once the probe is placed).
 */
export function evaluate(ctx: EngineCtx, crew: Crew, probe: Probe, extra: SchedItem[] = []): Candidate {
  const blockers: string[] = []
  const dayOff = isOff(crew, probe.date)
  if (dayOff) blockers.push('Day off')
  if (crew.inspects === false) blockers.push('Not on the inspection team')
  if (crew.trainee) blockers.push(TRAINEE_BLOCKER)
  const anyAlpha = ctx.team.some((c) => c.alpha)
  if (probe.alpha && anyAlpha && !crew.alpha) blockers.push(B2B_BLOCKER)

  const mine = [...dayOf(ctx, crew.id, probe.date, probe.id), ...extra.filter((e) => e.inspectorId === crew.id && e.date === probe.date && e.id !== probe.id)].sort(
    (a, b) => a.startMin - b.startMin,
  )
  const clash = mine.find((i) => overlaps(i, probe)) ?? null
  if (clash) blockers.push(`Busy ${formatMin(clash.startMin)}–${formatMin(endOf(clash))}`)

  const prev = [...mine].reverse().find((i) => endOf(i) <= probe.startMin) ?? null
  const next = mine.find((i) => i.startMin >= endOf(probe)) ?? null

  const before = prev ? gapPlan(crew.home, prev.place, endOf(prev), probe.place, probe.startMin) : startPlan(crew.home, probe.place, probe.startMin)
  if (prev && before.kind === 'direct' && before.tooTight) blockers.push(`Can't reach from ${prev.area} by ${formatMin(probe.startMin)} (${before.driveMin} min drive)`)
  if (!prev && probe.date === ctx.today && ctx.nowMin + before.driveMin > probe.startMin) {
    blockers.push(`Can't get there by ${formatMin(probe.startMin)} — ${before.driveMin} min from ${crew.home.label || 'home'}`)
  }
  const after = next ? gapPlan(crew.home, probe.place, endOf(probe), next.place, next.startMin) : null
  if (next && after && after.kind === 'direct' && after.tooTight) blockers.push(`Wouldn't reach the ${formatMin(next.startMin)} job in ${next.area}`)

  const dayJobs = mine.length
  const jobNumber = dayJobs + 1
  if (jobNumber >= POLICY.hardDailyCap) blockers.push(`Already ${dayJobs} jobs that day`)
  else if (jobNumber > POLICY.dailyTarget) {
    const legs: { min: number; km: number | null }[] = []
    if (prev) legs.push({ min: before.driveMin, km: before.km })
    if (next && after) legs.push({ min: after.driveMin, km: after.km })
    const tight = legs.length > 0 && legs.every((l) => l.min <= POLICY.extendedMaxLegMin || (l.km != null && l.km <= POLICY.extendedMaxLegKm))
    if (!tight) blockers.push(`Job ${jobNumber} only fits when it's close to the jobs around it`)
  }

  const plans = [before, after].filter(Boolean) as GapPlan[]
  const known = plans.every((p) => p.known)
  const routeKm = known ? Math.round(plans.reduce((n, p) => n + (p.km ?? 0), 0) * 10) / 10 : null
  const rate = crew.fuelAedPerKm ?? POLICY.fuelAedPerKm
  const loadPenalty = jobNumber === 5 ? 10 : jobNumber === 6 ? 20 : 0
  const efficiency = plans.reduce((n, p) => n + p.burden, 0) + loadPenalty

  const pending: PendingImpact[] = ctx.items
    .filter((i) => i.kind === 'pending' && i.inspectorId === crew.id && i.date === probe.date && i.id !== probe.id && overlaps(i, probe))
    .map((item) => ({ item, movesTo: null }))

  return {
    crew,
    feasible: blockers.length === 0,
    blockers,
    dayOff,
    prev,
    next,
    before,
    after,
    efficiency,
    routeKm,
    fuelAed: routeKm != null ? Math.round(routeKm * rate * 100) / 100 : null,
    dayJobs,
    jobNumber,
    history: historyFor(ctx, crew, probe.date),
    fairness: 0,
    similar: false,
    pending,
    why: [],
  }
}

/** Could a pending payment move to someone else once `c` has the probe? (No → First Paid Wins.) */
function resolvePendingImpact(ctx: EngineCtx, c: Candidate, probe: Probe): void {
  if (!c.pending.length) return
  const placed: SchedItem = { ...probe, kind: 'job', inspectorId: c.crew.id, customer: '' }
  for (const s of c.pending) {
    const alt = ctx.team.filter((o) => o.id !== c.crew.id).map((o) => evaluate(ctx, o, probeOf(s.item), [placed])).filter((x) => x.feasible)
    s.movesTo = alt.sort((a, b) => a.efficiency - b.efficiency)[0]?.crew ?? null
  }
}

export type RankMode = 'exact' | 'asap' | 'window' | 'any' | 'dispatch'

/**
 * Rank the team for a probe (mockup v342RankCandidates): feasible first; the
 * best efficiency sets a similar band (≤ +10 min and ≤ +AED 5 fuel); inside
 * the band the lightest load wins (0.55 today · 0.25 week · 0.10 yesterday ·
 * 0.10 commission, each normalised across the band). Window / Any time also
 * weigh pending payments (+5 when one would move to a colleague, +25 when the
 * two would become First Paid Wins); Exact and ASAP may compete with them.
 */
export function rank(ctx: EngineCtx, probe: Probe, mode: RankMode = 'exact'): Candidate[] {
  const all = ctx.team.map((c) => evaluate(ctx, c, probe))
  const feasible = all.filter((c) => c.feasible)
  for (const c of feasible) {
    resolvePendingImpact(ctx, c, probe)
    if (mode === 'window' || mode === 'any') {
      for (const s of c.pending) c.efficiency += s.movesTo ? POLICY.pendingMovedPenalty : POLICY.pendingConflictPenalty
    }
  }
  const cost = (c: Candidate) => c.efficiency
  const fuel = (c: Candidate) => c.fuelAed ?? 9999
  const raw = [...feasible].sort((a, b) => cost(a) - cost(b) || fuel(a) - fuel(b) || a.crew.name.localeCompare(b.crew.name))
  const best = raw[0]
  const similar = best ? raw.filter((c) => cost(c) <= cost(best) + POLICY.similarMin && fuel(c) <= fuel(best) + POLICY.similarFuelAed) : []
  const norm = (c: Candidate, pick: (x: Candidate) => number) => {
    const vals = similar.map(pick)
    const lo = Math.min(...vals)
    const hi = Math.max(...vals)
    return hi > lo ? (pick(c) - lo) / (hi - lo) : 0
  }
  for (const c of similar) {
    c.similar = true
    c.fairness = 0.55 * norm(c, (x) => x.dayJobs) + 0.25 * norm(c, (x) => x.history.week) + 0.1 * norm(c, (x) => x.history.yesterday) + 0.1 * norm(c, (x) => x.history.commission)
  }
  similar.sort((a, b) => a.fairness - b.fairness || cost(a) - cost(b) || fuel(a) - fuel(b) || a.crew.name.localeCompare(b.crew.name))
  const ranked = [...similar, ...raw.filter((c) => !similar.includes(c))]
  const blocked = all.filter((c) => !c.feasible).sort((a, b) => Number(a.dayOff) - Number(b.dayOff) || a.crew.name.localeCompare(b.crew.name))
  if (ranked[0]) ranked[0].why = whyChips(ranked[0], ranked, probe)
  return [...ranked, ...blocked]
}

function whyChips(best: Candidate, ranked: Candidate[], probe: Probe): string[] {
  const out: string[] = []
  const runner = ranked[1]
  if (!runner) out.push(`Only one free at ${formatMin(probe.startMin)}`)
  if (best.prev && best.before.kind === 'direct') out.push(`${best.before.driveMin} min from ${best.prev.area}`)
  else if (best.before.kind === 'start') out.push(`${best.before.driveMin} min from ${best.crew.home.label || 'home'}`)
  else if (best.before.kind === 'home') out.push('Fits after a home break')
  if (best.next && best.after) out.push(`${best.after.driveMin} min on to ${best.next.area}`)
  if (best.before.kind === 'direct' && best.before.waitMin <= 15 && best.prev) out.push('Almost no waiting')
  if (runner && best.similar && runner.similar && best.dayJobs < runner.dayJobs) out.push(best.dayJobs === 0 ? 'Free all day — balances the team' : `Lighter day (${best.dayJobs} jobs)`)
  const left = POLICY.dailyTarget - best.jobNumber
  out.push(left >= 0 ? `${left} of ${POLICY.dailyTarget} left after this` : `Job ${best.jobNumber} of the day`)
  for (const s of best.pending) out.push(s.movesTo ? `${s.item.customer || 'A pending payment'} moves to ${s.movesTo.name}` : `First Paid Wins with ${s.item.customer || 'a pending payment'}`)
  return out.slice(0, 4)
}

/** Short why-not for a time nobody can take ("Khalid — busy 1:00–2:30 PM"). */
export function whyNot(cands: Candidate[]): string[] {
  return cands.filter((c) => !c.feasible).map((c) => `${c.crew.name} — ${c.blockers[0] ?? 'not available'}`)
}

// ── Quick Availability ─────────────────────────────────────────────────────

export type Timing =
  | { mode: 'exact'; time: number }
  | { mode: 'asap' }
  | { mode: 'window'; from: number; to: number }
  | { mode: 'any' }

export interface AvailabilityQuery {
  date: string
  place: Place
  area: string
  durationMin: number
  alpha: boolean
  timing: Timing
  /** A booking to ignore (re-checking its own time). */
  excludeId?: string
}

export interface Option {
  date: string
  startMin: number
  best: Candidate
  /** Everyone, best first (feasible, then blocked). */
  candidates: Candidate[]
}

export interface AvailabilityAnswer {
  query: AvailabilityQuery
  /** Exact: the requested time, and whether it works. */
  requested: { date: string; startMin: number; available: boolean; whyNot: string[] } | null
  /** The time to offer the customer (null = nothing found). */
  recommended: Option | null
  /** Up to 3 other times, nearest / best first. */
  alternatives: Option[]
  /** Any time: a later option worth offering too (e.g. no other customer is waiting to pay for it). */
  laterChoice: { option: Option; note: string } | null
  /** Exact: an earlier time that saves a long idle wait. */
  betterFit: { option: Option; note: string } | null
  /** One-line summary for the result header. */
  note: string
}

/** Start times on the 15-minute grid for a date and place. */
export function gridFor(ctx: EngineCtx, q: AvailabilityQuery, date: string, latest: number): number[] {
  const first = Math.max(earliestStartMin(q.place.label), date === ctx.today ? ceilTo(ctx.nowMin + 1, POLICY.gridMin) : 0)
  const out: number[] = []
  for (let t = first; t <= latest; t += POLICY.gridMin) out.push(t)
  return out
}

function optionAt(ctx: EngineCtx, q: AvailabilityQuery, date: string, startMin: number, mode: RankMode): Option | null {
  const probe: Probe = { id: q.excludeId ?? '__probe__', date, startMin, durationMin: q.durationMin, place: q.place, area: q.area, alpha: q.alpha }
  const candidates = rank(ctx, probe, mode)
  return candidates[0]?.feasible ? { date, startMin, best: candidates[0], candidates } : null
}

/** Every feasible option on a day (in time order). */
export function optionsOn(ctx: EngineCtx, q: AvailabilityQuery, date: string, mode: RankMode, latest = LATEST_START_MIN): Option[] {
  if (date < ctx.today) return []
  return gridFor(ctx, q, date, latest)
    .map((t) => optionAt(ctx, q, date, t, mode))
    .filter((o): o is Option => Boolean(o))
}

/** Selling this option would put a customer who is waiting to pay into First Paid Wins. */
const competes = (o: Option) => o.best.pending.some((s) => !s.movesTo)

/** The next days (after `date`) with anything free, earliest option each, up to `n`. */
function laterDays(ctx: EngineCtx, q: AvailabilityQuery, date: string, n: number, mode: RankMode): Option[] {
  const out: Option[] = []
  for (let d = 1; d <= 7 && out.length < n; d++) {
    const opts = optionsOn(ctx, q, addDays(date, d), mode)
    if (opts[0]) out.push(opts[0])
  }
  return out
}

export function quickAvailability(ctx: EngineCtx, q: AvailabilityQuery): AvailabilityAnswer {
  const base: AvailabilityAnswer = { query: q, requested: null, recommended: null, alternatives: [], laterChoice: null, betterFit: null, note: '' }
  const t = q.timing

  if (t.mode === 'exact') {
    const probe: Probe = { id: q.excludeId ?? '__probe__', date: q.date, startMin: t.time, durationMin: q.durationMin, place: q.place, area: q.area, alpha: q.alpha }
    const cands = rank(ctx, probe, 'exact')
    const earliest = earliestStartMin(q.place.label)
    const tooEarly = t.time < earliest
    const tooLate = t.time > LATEST_START_MIN
    const past = q.date < ctx.today || (q.date === ctx.today && t.time <= ctx.nowMin)
    const ok = !tooEarly && !tooLate && !past && Boolean(cands[0]?.feasible)
    const whyNotList = past
      ? ['That time has passed']
      : tooEarly
        ? [`Earliest start for ${q.area || 'this area'} is ${formatMin(earliest)}`]
        : tooLate
          ? [`Latest start is ${formatMin(LATEST_START_MIN)}`]
          : whyNot(cands)
    const day = optionsOn(ctx, q, q.date, 'exact').filter((o) => o.startMin !== t.time)
    const near = day
      .filter((o) => Math.abs(o.startMin - t.time) <= POLICY.alternativesWithinMin)
      .sort((a, b) => Math.abs(a.startMin - t.time) - Math.abs(b.startMin - t.time) || b.startMin - a.startMin)
    const rest = day.filter((o) => !near.includes(o)).sort((a, b) => Math.abs(a.startMin - t.time) - Math.abs(b.startMin - t.time))
    let alternatives = [...near, ...rest].slice(0, 3)
    if (alternatives.length < 3) alternatives = [...alternatives, ...laterDays(ctx, q, q.date, 3 - alternatives.length, 'exact')]
    const recommended = ok ? { date: q.date, startMin: t.time, best: cands[0], candidates: cands } : null
    let betterFit: AvailabilityAnswer['betterFit'] = null
    if (recommended && recommended.best.prev && recommended.best.before.kind === 'direct' && recommended.best.before.waitMin >= POLICY.longWaitMin) {
      // The inspector would sit idle an hour or more: an earlier start (≥ 45 min earlier) saves it.
      const earliestFit = ceilTo(endOf(recommended.best.prev) + recommended.best.before.driveMin, POLICY.gridMin)
      const fit = day.find((o) => o.startMin === earliestFit && o.best.crew.id === recommended.best.crew.id)
      if (fit && t.time - fit.startMin >= 45) {
        betterFit = { option: fit, note: `${recommended.best.crew.name} would wait ${recommended.best.before.waitMin} min — ${formatMin(fit.startMin)} saves it, if the customer can do earlier` }
      }
    }
    return {
      ...base,
      requested: { date: q.date, startMin: t.time, available: ok, whyNot: ok ? [] : whyNotList },
      recommended,
      alternatives: ok ? [] : alternatives,
      betterFit,
      note: ok ? `${formatMin(t.time)} works` : `${formatMin(t.time)} isn't available`,
    }
  }

  if (t.mode === 'asap') {
    const today = optionsOn(ctx, q, ctx.today, 'asap')
    if (today[0]) return { ...base, recommended: today[0], alternatives: today.slice(1, 4), note: `First realistic arrival today: ${formatMin(today[0].startMin)}` }
    const later = laterDays(ctx, q, ctx.today, 3, 'asap')
    return { ...base, alternatives: later, note: 'Nothing left today — the next free times are below' }
  }

  if (t.mode === 'window') {
    const inWindow = optionsOn(ctx, q, q.date, 'window').filter((o) => o.startMin >= t.from && o.startMin <= t.to)
    if (!inWindow.length) {
      const day = optionsOn(ctx, q, q.date, 'window').sort((a, b) => Math.abs(a.startMin - t.from) - Math.abs(b.startMin - t.from)).slice(0, 3)
      const more = day.length < 3 ? laterDays(ctx, q, q.date, 3 - day.length, 'window') : []
      return { ...base, alternatives: [...day, ...more], note: `Nothing free between ${formatMin(t.from)} and ${formatMin(t.to)}` }
    }
    const byRoute = [...inWindow].sort((a, b) => a.best.efficiency - b.best.efficiency || a.startMin - b.startMin)
    return { ...base, recommended: byRoute[0], alternatives: byRoute.slice(1, 4), note: `Cleanest route in the window: ${formatMin(byRoute[0].startMin)}` }
  }

  // Any time: optimise the day (this is not ASAP). Take the earliest workable
  // time, unless a time up to 60 min later saves ≥ 30 operational minutes.
  const opts = optionsOn(ctx, q, q.date, 'any', POLICY.anyTimeLatestMin)
  if (!opts.length) {
    const later = laterDays(ctx, q, q.date, 3, 'any')
    return { ...base, alternatives: later, note: 'Nothing free that day — the next free days are below' }
  }
  const first = opts[0]
  let pick = first
  for (const o of opts) {
    if (o.startMin - first.startMin > POLICY.anyTimeMaxDelayMin) break
    if (first.best.efficiency - o.best.efficiency >= POLICY.anyTimeMinSavingMin && o.best.efficiency < pick.best.efficiency) pick = o
  }
  let laterChoice: AvailabilityAnswer['laterChoice'] = null
  if (competes(pick)) {
    const clean = opts.find((o) => o.startMin > pick.startMin && !competes(o))
    if (clean) {
      if (clean.startMin - pick.startMin <= 30) {
        laterChoice = { option: pick, note: `${formatMin(pick.startMin)} is earlier, but another customer is waiting to pay for it` }
        pick = clean
      } else {
        laterChoice = { option: clean, note: `${formatMin(clean.startMin)} competes with nobody, but it's ${clean.startMin - pick.startMin} min later` }
      }
    }
  }
  const note =
    pick === first
      ? `Earliest workable time: ${formatMin(pick.startMin)}`
      : `${formatMin(pick.startMin)} — ${first.best.efficiency - pick.best.efficiency >= POLICY.anyTimeMinSavingMin ? `saves ${Math.round(first.best.efficiency - pick.best.efficiency)} min of driving and waiting` : 'no other customer is waiting to pay for it'}`

  return { ...base, recommended: pick, alternatives: opts.filter((o) => o !== pick && o !== laterChoice?.option).slice(0, 3), laterChoice, note }
}

// ── Pending payments, First Paid Wins and dispatch ─────────────────────────

/**
 * Where a pending payment stands right now (v591, derived — nothing stored):
 *  - pending  its time is still sellable; `inspector` is who it's drawn on
 *  - fpw      First Paid Wins: it competes with other unpaid requests for the
 *             same capacity (`rivals`); whoever pays first gets the time
 *  - taken    confirmed work has the time now (`takenBy`) — the customer is
 *             offered another time; their card was never charged
 */
export interface PendingStatus {
  state: 'pending' | 'fpw' | 'taken'
  inspector: Crew | null
  rivals: SchedItem[]
  takenBy: SchedItem[]
}

export function probeOf(i: SchedItem): Probe {
  return { id: i.id, date: i.date, startMin: i.startMin, durationMin: i.durationMin, place: i.place, area: i.area, alpha: i.alpha }
}

/**
 * Place every pending payment as if each one were confirmed, newest first (the
 * newest keeps the inspector it was sold on; an older one moves to a colleague
 * at the same time when it can — v591 "re-delegated"). One that fits nowhere
 * beside the others, but would fit on its own, is First Paid Wins with the
 * requests it overlaps there. One that wouldn't fit even alone lost its time to
 * confirmed work. Unpaid requests never block anybody, so this is only ever a
 * picture — the calendar and Awaiting payment draw it; payment decides.
 */
export function pendingStatuses(ctx: EngineCtx): Map<string, PendingStatus> {
  const out = new Map<string, PendingStatus>()
  const pend = ctx.items
    .filter((i) => i.kind === 'pending')
    .sort((a, b) => (b.since ?? '').localeCompare(a.since ?? '') || a.id.localeCompare(b.id))
  if (!pend.length) return out
  const base = ctx.items.filter((i) => i.kind !== 'pending')
  const placed: SchedItem[] = []
  const pickFrom = (cands: Candidate[], own: string | null) => cands.find((c) => c.crew.id === own && c.feasible) ?? (cands[0]?.feasible ? cands[0] : null)
  for (const p of pend) {
    const withPlaced = pickFrom(rank({ ...ctx, items: [...base, ...placed] }, probeOf(p), 'dispatch'), p.inspectorId)
    if (withPlaced) {
      out.set(p.id, { state: 'pending', inspector: withPlaced.crew, rivals: [], takenBy: [] })
      placed.push({ ...p, kind: 'paid_waiting', inspectorId: withPlaced.crew.id })
      continue
    }
    const alone = pickFrom(rank({ ...ctx, items: base }, probeOf(p), 'dispatch'), p.inspectorId)
    if (alone) {
      const rivals = placed.filter((r) => r.inspectorId === alone.crew.id && r.date === p.date && overlaps(r, p))
      out.set(p.id, { state: 'fpw', inspector: alone.crew, rivals: rivals.map((r) => ({ ...r, kind: 'pending' as const })), takenBy: [] })
      // The rivals are First Paid Wins too, with this one.
      for (const r of rivals) {
        const st = out.get(r.id)
        if (st) out.set(r.id, { ...st, state: 'fpw', rivals: [...st.rivals, p] })
      }
      continue
    }
    const takenBy = base.filter((i) => i.date === p.date && occupies(i) && overlaps(i, p) && (!p.inspectorId || i.inspectorId === p.inspectorId))
    out.set(p.id, { state: 'taken', inspector: null, rivals: [], takenBy: takenBy.length ? takenBy : base.filter((i) => i.date === p.date && occupies(i) && overlaps(i, p)) })
  }
  return out
}

/**
 * Manager moves (v591 drag / Change time): can `crew` do the job at this place
 * and time? Every hard check — working hours for the area, day off, Alpha,
 * confirmed work in the way, travel from the job before and on to the next,
 * the daily cap — as plain reasons, most important first. Unpaid requests
 * never block (landing on one makes them First Paid Wins).
 */
export function moveBlockers(ctx: EngineCtx, crew: Crew, probe: Probe): string[] {
  const out: string[] = []
  const earliest = earliestStartMin(probe.place.label)
  if (probe.date < ctx.today || (probe.date === ctx.today && probe.startMin <= ctx.nowMin)) out.push('That time has already passed')
  if (probe.startMin < earliest) out.push(`Earliest start in ${probe.area || 'this area'} is ${formatMin(earliest)}`)
  if (probe.startMin > LATEST_START_MIN) out.push(`Latest start is ${formatMin(LATEST_START_MIN)}`)
  if (endOf(probe) > WORKDAY_END_MIN) out.push(`It would end after ${formatMin(WORKDAY_END_MIN)}`)
  const c = evaluate(ctx, crew, probe)
  return [...out, ...c.blockers]
}

/** The latest a job may run to (the team calendar's last line). */
export const WORKDAY_END_MIN = 22 * 60 + 30

/**
 * Automatic dispatch for a paid / confirmed job: the provisional (protected)
 * inspector while they're still feasible, else the best feasible one. Null →
 * Dispatch review, with the reasons.
 */
export function dispatchChoice(ctx: EngineCtx, job: SchedItem): { pick: Candidate | null; candidates: Candidate[]; reason: string | null } {
  const candidates = rank(ctx, probeOf(job), 'dispatch')
  const own = job.inspectorId ? candidates.find((c) => c.crew.id === job.inspectorId && c.feasible) : undefined
  const pick = own ?? (candidates[0]?.feasible ? candidates[0] : null)
  return {
    pick,
    candidates,
    reason: pick ? null : `Nobody can take ${formatMin(job.startMin)}: ${whyNot(candidates).join('; ') || 'no inspectors'}`,
  }
}

// ── The day plan (team timeline + My Jobs instructions) ──────────────────────

export interface DayBlock {
  kind: 'leave' | 'drive' | 'wait' | 'home' | 'job' | 'pending' | 'paid_waiting' | 'drive_home'
  startMin: number
  endMin: number
  /** One-line instruction ("Drive to Al Quoz, then wait nearby"). */
  label: string
  /** Extra line ("12:30–12:55 drive · 12:55–2:00 wait"). */
  detail?: string
  item?: SchedItem
  /** Travel needs checking / can't make it. */
  warn?: boolean
}

export interface DayPlan {
  crew: Crew
  date: string
  dayOff: boolean
  blocks: DayBlock[]
  /** Confirmed jobs that day. */
  jobs: number
  /** Gaps that earn the meal allowance (≥ 2 h, no home break). */
  mealGaps: number
  warnings: string[]
  /** Total km driven between confirmed jobs + to/from home. */
  km: number | null
}

const span = (a: number, b: number) => `${formatMin(a)}–${formatMin(b)}`

/**
 * One inspector's day: confirmed jobs with the drive / wait / home-break
 * between them (travel only ever goes to the next CONFIRMED job — pending
 * payments and paid jobs awaiting dispatch are shown, but nobody drives to them), plus the
 * drive home at the end of the day.
 */
export function planDay(ctx: EngineCtx, crew: Crew, date: string): DayPlan {
  const items = ctx.items.filter((i) => i.date === date && i.inspectorId === crew.id).sort((a, b) => a.startMin - b.startMin)
  const jobs = items.filter((i) => i.kind === 'job')
  const blocks: DayBlock[] = []
  const warnings: string[] = []
  let mealGaps = 0
  let km = 0
  let kmKnown = true

  jobs.forEach((job, idx) => {
    // A walk-in has no known place: draw the job, plan no drive into it (or out of it to the next job).
    if (job.onSite || (idx > 0 && jobs[idx - 1].onSite)) {
      blocks.push({ kind: 'job', startMin: job.startMin, endMin: endOf(job), label: job.customer, item: job })
      return
    }
    if (idx === 0) {
      const p = startPlan(crew.home, job.place, job.startMin)
      blocks.push({
        kind: 'leave',
        startMin: p.leaveAt,
        endMin: job.startMin,
        label: `Leave ${crew.home.label || 'home'} at ${formatMin(p.leaveAt)}`,
        detail: `${p.driveMin} min to ${job.area}${p.km != null ? ` · ${p.km} km` : ''}`,
        warn: !p.known,
      })
      if (p.km != null) km += p.km
      else kmKnown = false
    } else {
      const prev = jobs[idx - 1]
      const p = gapPlan(crew.home, prev.place, endOf(prev), job.place, job.startMin)
      if (p.km != null) km += p.km
      else kmKnown = false
      if (!p.known) warnings.push(`Travel needs checking: ${prev.area} → ${job.area}`)
      if (p.kind === 'home') {
        const home = endOf(prev) + p.backMin
        blocks.push({ kind: 'drive_home', startMin: endOf(prev), endMin: home, label: `Drive home (${p.backMin} min)` })
        blocks.push({ kind: 'home', startMin: home, endMin: p.leaveAt, label: `Home break · ${p.homeMin} min`, detail: `Leave home at ${formatMin(p.leaveAt)} for ${job.area}` })
        blocks.push({ kind: 'drive', startMin: p.leaveAt, endMin: job.startMin, label: `Drive to ${job.area} (${p.outMin} min)` })
      } else {
        const arrive = endOf(prev) + p.driveMin
        if (p.tooTight) warnings.push(`${formatMin(job.startMin)} in ${job.area} can't be reached in time from ${prev.area} — flag for dispatch`)
        if (p.meal) mealGaps++
        blocks.push({
          kind: 'drive',
          startMin: endOf(prev),
          endMin: Math.min(arrive, job.startMin),
          label: p.waitMin > 0 ? `Drive to ${job.area}, then wait nearby` : `Drive to ${job.area}`,
          detail: p.waitMin > 0 ? `${span(endOf(prev), arrive)} drive · ${span(arrive, job.startMin)} wait` : `${p.driveMin} min`,
          warn: p.tooTight || !p.known,
        })
        if (p.waitMin > 0) blocks.push({ kind: 'wait', startMin: arrive, endMin: job.startMin, label: `Wait near ${job.area} · ${p.waitMin} min`, detail: p.homeReason ? `No home break: ${p.homeReason.toLowerCase()}` : undefined })
      }
    }
    blocks.push({ kind: 'job', startMin: job.startMin, endMin: endOf(job), label: job.customer, item: job })
  })

  const last = jobs[jobs.length - 1]
  if (last && !last.onSite) {
    const back = estimateDrive(last.place, crew.home, endOf(last))
    if (back.km != null) km += back.km
    else kmKnown = false
    const home = endOf(last) + back.minutes
    blocks.push({
      kind: 'drive_home',
      startMin: endOf(last),
      endMin: home,
      label: `Drive home (${back.minutes} min)`,
      detail: home >= 21 * 60 ? 'Off duty on arrival' : undefined,
      warn: !back.known,
    })
  }

  // Pending payments and paid-awaiting-dispatch: shown, never travelled to — unpaid work means "confirm with the manager".
  for (const i of items) {
    if (i.kind === 'job') continue
    blocks.push({
      kind: i.kind,
      startMin: i.startMin,
      endMin: endOf(i),
      label: i.customer,
      detail: i.kind === 'paid_waiting' ? 'Paid — waiting for dispatch' : 'Pending payment — confirm with manager',
      item: i,
    })
  }

  blocks.sort((a, b) => a.startMin - b.startMin || Number(a.kind !== 'job') - Number(b.kind !== 'job'))
  return { crew, date, dayOff: isOff(crew, date), blocks, jobs: jobs.length, mealGaps: Math.min(mealGaps, 1), warnings, km: jobs.length ? (kmKnown ? Math.round(km * 10) / 10 : null) : 0 }
}
