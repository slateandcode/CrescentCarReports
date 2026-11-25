import {
  DAILY_JOB_TARGET,
  JOB_MINUTES,
  WEEKDAYS,
  areaOf,
  formatMinutes,
  jobStartMin,
  jobTypeOf,
  weekdayOf,
  type Booking,
  type InspectorLite,
} from './booking-types'
import { EMIRATES } from './options'

/**
 * Bookings v2 — rule-based dispatch (recommendation v1). Pure functions, safe
 * to import on the server or the client.
 *
 * Rules, in order (EXPANSION_PLAN "Bookings v2", client dispatch logic):
 *   1. Exclude: day off, or already holding a job that overlaps this one.
 *   2. Fewest jobs that day (balance the team).
 *   3. Already working the same area (or emirate) that day — keeps routes
 *      together. There is no Maps routing yet, so this stands in for travel
 *      time; travel minutes render as "–".
 *   4. Lowest 7-day workload (the job's date ±3 days).
 * At capacity (DAILY_JOB_TARGET jobs) is shown as a badge; rule 2 already
 * ranks those inspectors last.
 *
 * Everything is in minutes from midnight + a duration, so it keeps working
 * when the fixed slots become free times.
 */

export interface DispatchJob {
  id: string
  date: string
  startMin: number
  durationMin: number
  area: string
  emirate: string
  inspectorId: string | null
  customer: string
}

export function toDispatchJob(b: Booking): DispatchJob {
  return {
    id: b.id,
    date: b.inspection_date,
    startMin: jobStartMin(b),
    durationMin: JOB_MINUTES[jobTypeOf(b)],
    area: areaOf(b),
    emirate: b.emirate,
    inspectorId: b.assigned_inspector,
    customer: b.customer_name,
  }
}

export interface Candidate {
  inspector: InspectorLite
  /** Not off and no overlapping job — can be recommended. */
  eligible: boolean
  dayOff: boolean
  /** Start (minutes) of an overlapping job this inspector already holds. */
  clashAt: number | null
  atCapacity: boolean
  jobsThatDay: number
  weekLoad: number
  nearby: 'area' | 'emirate' | null
  /** That inspector's job before / after this one on the same day. */
  prev: DispatchJob | null
  next: DispatchJob | null
  /** ✓ reasons (eligible) — the deciding rule first for the best fit. */
  reasons: string[]
  best: boolean
}

export function addDaysISO(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

const areaKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .join(' ')

const overlaps = (a: Pick<DispatchJob, 'startMin' | 'durationMin'>, b: Pick<DispatchJob, 'startMin' | 'durationMin'>) =>
  a.startMin < b.startMin + b.durationMin && b.startMin < a.startMin + a.durationMin

export const isDayOff = (i: InspectorLite, date: string) => i.day_off !== null && i.day_off === weekdayOf(date)

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/**
 * Rank every inspector for `job`. `jobs` = active, assigned jobs around the
 * date (the job itself is ignored if present). Best fit first.
 */
export function rankInspectors(job: DispatchJob, inspectors: InspectorLite[], jobs: DispatchJob[]): Candidate[] {
  const others = jobs.filter((j) => j.id !== job.id && j.inspectorId)
  const from = addDaysISO(job.date, -3)
  const to = addDaysISO(job.date, 3)
  const key = areaKey(job.area)

  const list: Candidate[] = inspectors.map((inspector) => {
    const mine = others.filter((j) => j.inspectorId === inspector.id)
    const sameDay = mine.filter((j) => j.date === job.date).sort((a, b) => a.startMin - b.startMin)
    const clash = sameDay.find((j) => overlaps(j, job)) ?? null
    const dayOff = isDayOff(inspector, job.date)
    const nearby = sameDay.some((j) => key && areaKey(j.area) === key)
      ? 'area'
      : sameDay.some((j) => j.emirate === job.emirate)
        ? 'emirate'
        : null
    return {
      inspector,
      eligible: !dayOff && !clash,
      dayOff,
      clashAt: clash ? clash.startMin : null,
      atCapacity: sameDay.length >= DAILY_JOB_TARGET,
      jobsThatDay: sameDay.length,
      weekLoad: mine.filter((j) => j.date >= from && j.date <= to).length,
      nearby,
      prev: [...sameDay].reverse().find((j) => j.startMin < job.startMin && j.id !== clash?.id) ?? null,
      next: sameDay.find((j) => j.startMin > job.startMin && j.id !== clash?.id) ?? null,
      reasons: [],
      best: false,
    }
  })

  const nearScore = (c: Candidate) => (c.nearby === 'area' ? 2 : c.nearby === 'emirate' ? 1 : 0)
  list.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1
    if (!a.eligible) return Number(a.dayOff) - Number(b.dayOff) || a.inspector.full_name.localeCompare(b.inspector.full_name)
    return (
      a.jobsThatDay - b.jobsThatDay ||
      nearScore(b) - nearScore(a) ||
      a.weekLoad - b.weekLoad ||
      a.inspector.full_name.localeCompare(b.inspector.full_name)
    )
  })

  const eligible = list.filter((c) => c.eligible)
  for (const c of eligible) c.reasons = factReasons(c, job)
  const best = eligible[0]
  if (best) {
    best.best = true
    const runner = eligible[1]
    let decisive: string | null = null
    if (!runner) decisive = `Only inspector free at ${formatMinutes(job.startMin)}`
    else if (best.jobsThatDay < runner.jobsThatDay)
      decisive = best.jobsThatDay === 0 ? 'Free all day — balances the team' : `Lightest day — ${plural(best.jobsThatDay, 'job')} already`
    else if (nearScore(best) > nearScore(runner)) decisive = null // the nearby fact below is the reason
    else if (best.weekLoad < runner.weekLoad) decisive = `Lowest load this week (${plural(best.weekLoad, 'job')})`
    if (decisive) best.reasons = [decisive, ...best.reasons.filter((r) => !decisive.startsWith(r))]
    best.reasons = best.reasons.slice(0, 3)
  }
  return list
}

function factReasons(c: Candidate, job: DispatchJob): string[] {
  const out: string[] = []
  if (c.prev && c.next) out.push(`Fits the gap between ${c.prev.area} and ${c.next.area}`)
  if (c.nearby === 'area') out.push(`Already working in ${job.area} that day`)
  else if (c.nearby === 'emirate') out.push(`Keeps the day's ${job.emirate} route together`)
  if (!(c.prev && c.next)) {
    if (c.prev) out.push(`Continues on from ${c.prev.area}`)
    else if (c.next) out.push(`On the way before ${c.next.area}`)
  }
  if (c.jobsThatDay === 0) out.push('Free all day')
  const left = DAILY_JOB_TARGET - c.jobsThatDay - 1
  out.push(left >= 0 ? `${left} of ${DAILY_JOB_TARGET} left after this job` : `Over the ${DAILY_JOB_TARGET}-job target that day`)
  return out
}

/** Why `chosen` is a worse pick than `best` — shown before an override is confirmed. */
export function whyWorse(best: Candidate, chosen: Candidate, job: DispatchJob): string[] {
  const n = chosen.inspector.full_name.split(' ')[0]
  const b = best.inspector.full_name.split(' ')[0]
  const out: string[] = []
  if (chosen.dayOff) out.push(`${n} is off on ${WEEKDAYS[chosen.inspector.day_off ?? 0]}s`)
  if (chosen.clashAt !== null) out.push(`${n} already has a job at ${formatMinutes(chosen.clashAt)}`)
  if (chosen.atCapacity) out.push(`${n} already has ${chosen.jobsThatDay} jobs that day (target ${DAILY_JOB_TARGET})`)
  if (best.inspector.id === chosen.inspector.id) return out
  if (chosen.jobsThatDay > best.jobsThatDay && !chosen.atCapacity)
    out.push(`${n} has more jobs that day (${chosen.jobsThatDay} vs ${best.jobsThatDay} for ${b})`)
  if (best.nearby && !chosen.nearby) out.push(`${b} is already working near ${job.area}`)
  if (chosen.weekLoad > best.weekLoad) out.push(`${n} has a busier week (${chosen.weekLoad} vs ${best.weekLoad})`)
  return out
}

/** "Khalid 2 of 4 left" / "Abdullah Day off" for one day. */
export interface CapacityInfo {
  inspector: InspectorLite
  dayOff: boolean
  jobs: number
  left: number
}

export function capacityFor(inspectors: InspectorLite[], date: string, jobs: DispatchJob[]): CapacityInfo[] {
  return inspectors.map((inspector) => {
    const n = jobs.filter((j) => j.inspectorId === inspector.id && j.date === date).length
    return { inspector, dayOff: isDayOff(inspector, date), jobs: n, left: Math.max(0, DAILY_JOB_TARGET - n) }
  })
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name
export const initialOf = (name: string) => (name.trim()[0] ?? '?').toUpperCase()

/** Best-guess emirate from a free-text address ("Al Nahda, Sharjah" → Sharjah); Dubai otherwise. */
export function guessEmirate(address: string): string {
  const a = address.toLowerCase()
  // Longest names first so "Al Ain" / "Abu Dhabi" win over shorter matches.
  const hit = [...EMIRATES].sort((x, y) => y.length - x.length).find((e) => a.includes(e.toLowerCase()))
  return hit ?? 'Dubai'
}
