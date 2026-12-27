import 'server-only'
import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { assertRead, fetchAll, isMissingSchema } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { allowAiCall } from '@/lib/ai-rate-limit'
import { addDaysISO, dubaiToday } from '@/lib/bookings-data'
import { hmToMinutes, timeLabel } from '@/lib/booking-types'
import { pointFor } from '@/lib/place-types'
import { resolvePlace } from '@/lib/place-ai'
import { roadDistances } from '@/lib/road-distance'
import { pointOf } from '@/lib/travel'
import { LEG_TYPE_LABELS, type LegType, type TravelLeg } from '@/lib/travel-legs-types'
import { MAX_REASON, STOP_TYPES, compareReadings, sendProblem, type Journey, type JourneyAnswer, type JourneyPoint, type Readings, type JourneyStatus, type StopType, type UnpaidJob } from '@/lib/journey-types'

/**
 * Today's journey (client brief, Dec 2026; tables in 060). The day's route fills
 * itself in — home, each job in time order, home — and the inspector adds the
 * stops, both odometer readings and sends it. A sent journey decides that day's
 * km everywhere fuel is counted (lib/fuel.ts): the odometer, or Maps + 10% when
 * it was over that and the CEO hasn't approved the reason.
 *
 * Km is money, so inspectors can't write these tables: everything here runs with
 * the service role for the signed-in person (`personId`), and every place and
 * distance is worked out on the server.
 */

/** First day with a journey. Earlier days keep the km they already had. */
export const JOURNEY_FROM = '2026-12-24'
const DEFAULT_LIMIT_PCT = 10
const MAX_STOPS = 20

interface Spot {
  label: string
  lat: number | null
  lng: number | null
}
interface Row {
  id: string
  start_km: number | null
  end_km: number | null
  first_km: number | null
  reason: string | null
  skips: string[]
  sent_at: string | null
  status: 'open' | JourneyStatus
  estimate_km: number | null
  limit_pct: number | null
  legs: SavedLeg[] | null
  updated_at: string
}
interface StopRow extends Spot {
  id: string
  after_min: number
  pos: number
  leg_type: StopType
}
/** One leg as it was when the journey was sent. */
interface SavedLeg {
  type: LegType
  from: Spot
  to: Spot
  km: number
  job: string | null
  next: string | null
}
interface Built {
  view: Journey
  row: Row | null
  legs: SavedLeg[]
}

const num = (v: unknown) => (v == null ? null : Number(v))
const r1 = (n: number) => Math.round(n * 10) / 10
const short = (label: string) => label.split(',')[0].trim() || label
const joined = (address: string | null, emirate: string | null) =>
  !emirate || (address ?? '').toLowerCase().includes(emirate.toLowerCase()) ? address || emirate || '' : `${address}, ${emirate}`
export const hasJourney = (date: string) => !IS_DEMO && isServiceConfigured() && date >= JOURNEY_FROM

/** The person's confirmed jobs on a day: their own, and the ones a trainee shadows (they drive their own car). */
async function readJobs(personId: string, date: string): Promise<UnpaidJob[]> {
  const db = createServiceClient()
  const cols = 'id, slot_time, address, emirate, location_lat, location_lng, car_make, car_model, car_year, booking_status'
  type B = { id: string; slot_time: string; address: string | null; emirate: string | null; location_lat: unknown; location_lng: unknown; car_make: string | null; car_model: string | null; car_year: unknown; booking_status: string }
  const [own, sessions] = await Promise.all([
    db.from('bookings').select(cols).eq('inspection_date', date).eq('assigned_inspector', personId),
    db.from('training_sessions').select('booking_id, bookings!inner(inspection_date)').eq('trainee_id', personId).is('cancelled_at', null).eq('bookings.inspection_date', date),
  ])
  assertRead('Your jobs', own.error)
  let rows = (own.data as B[] | null) ?? []
  const shadowed = ((sessions.data as { booking_id: string | null }[] | null) ?? []).flatMap((s) => (s.booking_id && !rows.some((r) => r.id === s.booking_id) ? [s.booking_id] : []))
  if (shadowed.length) {
    const more = await db.from('bookings').select(cols).in('id', shadowed)
    assertRead('Your jobs', more.error)
    rows = [...rows, ...((more.data as B[] | null) ?? [])]
  }
  return rows
    .filter((r) => r.booking_status !== 'cancelled' && r.booking_status !== 'pending_payment')
    .map((r) => ({
      id: r.id,
      slot: r.slot_time,
      car: [r.car_year, r.car_make, r.car_model].filter(Boolean).join(' ') || 'Vehicle to confirm',
      label: joined(r.address, r.emirate),
      lat: num(r.location_lat),
      lng: num(r.location_lng),
    }))
}

/** A place our area list can't put on the map (a street, a tower) is looked up once and kept. */
async function locate<T extends Spot>(places: T[], personId: string): Promise<T[]> {
  const lost = [...new Set(places.filter((p) => !pointOf(p) && p.label.trim()).map((p) => p.label.trim().toLowerCase().slice(0, 300)))]
  if (!lost.length) return places
  const db = createServiceClient()
  const { data } = await db.from('saved_places').select('key, lat, lng').in('key', lost)
  const at = new Map((data ?? []).map((r) => [r.key as string, { lat: r.lat as number, lng: r.lng as number }]))
  await Promise.all(
    lost
      .filter((k) => !at.has(k))
      .map(async (key) => {
        const p = pointFor(await resolvePlace(key, { allowAi: () => allowAiCall(personId, 'place') }).catch(() => null))
        if (p.lat == null || p.lng == null) return
        at.set(key, { lat: p.lat, lng: p.lng })
        await db.from('saved_places').upsert({ key, lat: p.lat, lng: p.lng }, { ignoreDuplicates: true })
      }),
  )
  return places.map((p) => (pointOf(p) ? p : { ...p, ...at.get(p.label.trim().toLowerCase().slice(0, 300)) }))
}

export async function readLimitPct(): Promise<number> {
  const { data } = await createServiceClient().from('app_settings').select('value').eq('key', 'journey_limit_pct').maybeSingle()
  const n = Number(data?.value)
  return data && Number.isFinite(n) && n >= 0 && n <= 100 ? n : DEFAULT_LIMIT_PCT
}

/** The day as it stands now. Null when it has no jobs (or journeys aren't in use yet). */
async function build(personId: string, date: string, unpaid: UnpaidJob[]): Promise<Built | null> {
  const db = createServiceClient()
  const [jobs, homeRead, dayRead, pct] = await Promise.all([
    readJobs(personId, date),
    db.from('inspector_profiles').select('home_label, home_lat, home_lng').eq('id', personId).maybeSingle(),
    db.from('journeys').select('id, start_km, end_km, first_km, reason, skips, sent_at, status, estimate_km, limit_pct, legs, updated_at, journey_stops(id, after_min, pos, leg_type, label, lat, lng)').eq('inspector_id', personId).eq('work_date', date).maybeSingle(),
    readLimitPct(),
  ])
  if (isMissingSchema(dayRead.error)) return null
  assertRead('Your journey', dayRead.error)
  const day = dayRead.data as unknown as (Row & { journey_stops: StopRow[] }) | null
  const sent = day?.sent_at ? day : null
  if (!jobs.length && !unpaid.length && !sent) return null

  const h = homeRead.data as { home_label: string | null; home_lat: unknown; home_lng: unknown } | null
  const pinned = h?.home_lat != null && h.home_lng != null
  const homeMissing = !pinned && !h?.home_label?.trim()
  const home: Spot = { label: h?.home_label?.trim() || 'Home', lat: pinned ? num(h!.home_lat) : null, lng: pinned ? num(h!.home_lng) : null }
  const homeName = homeMissing || home.label === 'Home' ? 'Home' : `Home · ${short(home.label)}`

  const shown = {
    date,
    startKm: day?.start_km ?? null,
    endKm: day?.end_km ?? null,
    reason: day?.reason ?? '',
    homeMissing,
  }
  // A sent journey shows what was sent, even when a booking changed since.
  if (sent) {
    const legs = sent.legs ?? []
    const jobOf = new Map(jobs.map((j) => [j.id, j]))
    const nameOf = (l: SavedLeg): JourneyPoint => {
      const j = l.next ? jobOf.get(l.next) : undefined
      if (l.next) return { kind: 'job', id: l.next, title: short(l.to.label), sub: j ? `${j.car} · ${timeLabel(j.slot)}` : l.next }
      return { kind: 'stop', id: l.to.label, title: short(l.to.label), sub: LEG_TYPE_LABELS[l.type] }
    }
    const points: JourneyPoint[] = [{ kind: 'home', id: 'start', title: homeName, sub: 'Start of day' }, ...legs.slice(0, -1).map(nameOf), { kind: 'home', id: 'end', title: homeName, sub: 'End of day' }]
    return {
      row: day,
      legs,
      view: { ...shown, points, legs: legs.map((l) => ({ km: l.km, after: 0, pos: 0, pending: false })), estimate: Number(sent.estimate_km ?? 0), limitPct: Number(sent.limit_pct ?? pct), unpaid: [], skipped: [], sent: sent.status as JourneyStatus },
    }
  }

  const skips = new Set(day?.skips ?? [])
  const waiting = unpaid.filter((u) => !skips.has(u.id) && !jobs.some((j) => j.id === u.id))
  const stops = [...(day?.journey_stops ?? [])].sort((a, b) => a.after_min - b.after_min || a.pos - b.pos)
  const visits = [...jobs.map((j) => ({ ...j, pending: false })), ...waiting.map((j) => ({ ...j, pending: true }))]
    .map((j) => ({ ...j, min: hmToMinutes(j.slot) }))
    .sort((a, b) => a.min - b.min || a.id.localeCompare(b.id))

  type Point = JourneyPoint & { spot: Spot; after: number; pos: number | null; min: number; type: LegType }
  const points: Point[] = [{ kind: 'home', id: 'start', title: homeName, sub: 'Start of day', spot: home, after: 0, pos: null, min: (visits[0]?.min ?? 540) - 60, type: 'home' }]
  const addStops = (until: number) => {
    while (stops.length && stops[0].after_min < until) {
      const s = stops.shift()!
      const last = points[points.length - 1]
      points.push({ kind: 'stop', id: s.id, title: short(s.label), sub: LEG_TYPE_LABELS[s.leg_type], spot: { label: s.label, lat: s.lat, lng: s.lng }, after: s.after_min, pos: s.pos, min: last.min, type: s.leg_type })
    }
  }
  for (const v of visits) {
    addStops(v.min)
    points.push({ kind: v.pending ? 'pending' : 'job', id: v.id, title: short(v.label), sub: `${v.car} · ${timeLabel(v.slot)}`, spot: { label: v.label, lat: v.lat, lng: v.lng }, after: v.min, pos: null, min: v.min, type: 'inspection' })
  }
  addStops(Infinity)
  points.push({ kind: 'home', id: 'end', title: homeName, sub: 'End of day', spot: home, after: 0, pos: null, min: points[points.length - 1].min + 90, type: 'home' })

  const placed = await locate(points.map((p) => p.spot), personId)
  const roads = await roadDistances(personId, placed.slice(1).map((to, i) => ({ from: placed[i], to, departMin: points[i].min + (points[i].kind === 'job' ? 90 : 0) })))
  let job: string | null = null
  const legs: SavedLeg[] = []
  const viewLegs = roads.map((road, i) => {
    const [a, b] = [points[i], points[i + 1]]
    // Its cost belongs to the job just left, else the one ahead.
    if (a.kind === 'job') job = a.id
    const ahead = points.slice(i + 1).find((p) => p.kind === 'job')?.id ?? null
    legs.push({ type: b.kind === 'job' && a.kind === 'job' ? 'next_job' : b.type, from: placed[i], to: placed[i + 1], km: road?.km ?? 0, job: job ?? ahead, next: b.kind === 'job' ? b.id : null })
    // A stop added here goes after `a`, before a stop already between the two.
    const pos = b.kind === 'stop' && b.after === a.after ? (a.pos === null ? b.pos! - 1 : (a.pos + b.pos!) / 2) : (a.pos ?? -1) + 1
    return { km: road?.km ?? null, after: a.after, pos, pending: a.kind === 'pending' || b.kind === 'pending' }
  })
  return {
    row: day,
    legs,
    view: {
      ...shown,
      points: points.map(({ kind, id, title, sub }) => ({ kind, id, title, sub })),
      legs: viewLegs,
      estimate: r1(legs.reduce((s, l) => s + l.km, 0)),
      limitPct: pct,
      unpaid: waiting.map((w) => ({ id: w.id, time: timeLabel(w.slot) })),
      skipped: unpaid.filter((u) => skips.has(u.id) && !jobs.some((j) => j.id === u.id)).map((u) => ({ id: u.id, time: timeLabel(u.slot), car: u.car })),
      sent: null,
    },
  }
}

export async function getJourney(personId: string, date: string, unpaid: UnpaidJob[]): Promise<Journey | null> {
  return hasJourney(date) ? ((await build(personId, date, unpaid))?.view ?? null) : null
}

// ── Saving ───────────────────────────────────────────────────────────────────

const FAILED = 'Could not save. Try again.'
const WORDS: [string, string][] = [
  ['JOURNEY_SENT', 'This journey was already sent.'],
  ['MONTH_FINALIZED', 'That month is finalized. Ask the CEO to reopen it.'],
  ['JOURNEY_READINGS', 'Enter the morning and evening odometer readings.'],
  ['JOURNEY_LOWER', 'Check the odometer readings.'],
  ['JOURNEY_REASON', 'Please explain why it is higher.'],
]
const wordsFor = (message: string) => WORDS.find(([k]) => message.includes(k))?.[1]

const cleanKm = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 3_000_000 ? v : null)
export const cleanReadings = (r: Record<string, unknown>): Readings => ({
  start: cleanKm(r.start),
  end: cleanKm(r.end),
  reason: typeof r.reason === 'string' ? r.reason.trim().slice(0, MAX_REASON) : '',
})

/** The day's row, made on the first save. */
async function rowFor(personId: string, date: string): Promise<string> {
  const db = createServiceClient()
  const made = await db.from('journeys').upsert({ inspector_id: personId, work_date: date }, { onConflict: 'inspector_id,work_date', ignoreDuplicates: true })
  if (made.error) throw new Error(made.error.message)
  const { data, error } = await db.from('journeys').select('id').eq('inspector_id', personId).eq('work_date', date).single()
  if (error) throw new Error(error.message)
  return data.id as string
}

/** The first distance over the limit is kept, so the CEO sees what changed after being asked why. */
const firstOver = (b: Built, r: Readings) => {
  const c = compareReadings(b.view, r.start, r.end)
  // A reading saved half-typed can look like thousands of km: that isn't what they first entered.
  return b.row?.first_km ?? (c?.over && c.driven <= 1000 ? c.driven : null)
}

/** Runs one change, then answers with the day as it now stands. */
async function change(personId: string, date: string, unpaid: UnpaidJob[], apply: (b: Built) => Promise<{ message: string } | null>): Promise<JourneyAnswer> {
  if (!hasJourney(date)) return { ok: false, error: FAILED }
  const before = await build(personId, date, unpaid)
  if (!before) return { ok: false, error: 'You have no jobs on this day any more. Reload the page.' }
  if (before.view.sent) return { ok: false, error: WORDS[0][1], journey: before.view }
  const error = await apply(before)
  const journey = (await build(personId, date, unpaid))?.view ?? null
  if (!error) return { ok: true, journey }
  const said = wordsFor(error.message)
  if (!said) console.error('[journey]', error.message)
  return { ok: false, error: said ?? FAILED, journey }
}

export async function saveReadings(personId: string, date: string, unpaid: UnpaidJob[], r: Readings): Promise<JourneyAnswer> {
  return change(personId, date, unpaid, async (b) => {
    const id = await rowFor(personId, date)
    return (await createServiceClient().from('journeys').update({ start_km: r.start, end_km: r.end, reason: r.reason || null, first_km: firstOver(b, r) }).eq('id', id)).error
  })
}

export async function setSkipped(personId: string, date: string, unpaid: UnpaidJob[], bookingId: string, skip: boolean): Promise<JourneyAnswer> {
  if (!unpaid.some((u) => u.id === bookingId)) return { ok: false, error: 'That booking has changed. Reload the page.' }
  return change(personId, date, unpaid, async (b) => {
    const id = await rowFor(personId, date)
    const skips = (b.row?.skips ?? []).filter((x) => x !== bookingId)
    return (await createServiceClient().from('journeys').update({ skips: skip ? [...skips, bookingId] : skips }).eq('id', id)).error
  })
}

export interface NewStop {
  /** Made on the phone, so sending it again on a weak signal never adds it twice. */
  id: string
  type: StopType
  after: number
  pos: number
  /** Where they are standing (today only), or … */
  here?: { lat: number; lng: number } | null
  /** … a Google Maps link or an area. */
  text?: string | null
}
export async function addStop(personId: string, date: string, unpaid: UnpaidJob[], s: NewStop): Promise<JourneyAnswer> {
  if (!STOP_TYPES.includes(s.type) || !Number.isFinite(s.after) || s.after < 0 || s.after > 1440 || !Number.isFinite(s.pos)) return { ok: false, error: FAILED }
  const here = s.here && date === dubaiToday() && Number.isFinite(s.here.lat) && Number.isFinite(s.here.lng) ? s.here : null
  const text = String(s.text ?? '').trim().slice(0, 500)
  if (!here && !text) return { ok: false, error: 'Paste a link or type the area.' }
  const p = await resolvePlace(here ? `${here.lat.toFixed(5)}, ${here.lng.toFixed(5)}` : text, { allowAi: () => allowAiCall(personId, 'place') })
  const at = pointFor(p)
  if (!p || at.lat == null || at.lng == null || (here && p.how !== 'pin'))
    return { ok: false, error: here ? 'Your location looks outside the UAE. Paste a link or type the area.' : `We can’t find “${text.slice(0, 60)}”. Try the area’s name or a Google Maps link.` }
  return change(personId, date, unpaid, async (b) => {
    if (b.view.points.filter((x) => x.kind === 'stop').length >= MAX_STOPS) return { message: 'too many stops' }
    const id = await rowFor(personId, date)
    const { error } = await createServiceClient().from('journey_stops').insert({ id: s.id, journey_id: id, after_min: Math.round(s.after), pos: s.pos, leg_type: s.type, label: p.label.slice(0, 200), lat: at.lat, lng: at.lng })
    return error?.code === '23505' ? null : error
  })
}

export async function removeStop(personId: string, date: string, unpaid: UnpaidJob[], stopId: string): Promise<JourneyAnswer> {
  return change(personId, date, unpaid, async (b) => (b.row ? (await createServiceClient().from('journey_stops').delete().eq('id', stopId).eq('journey_id', b.row.id)).error : null))
}

export async function sendJourney(personId: string, date: string, unpaid: UnpaidJob[], r: Readings): Promise<JourneyAnswer> {
  if (!hasJourney(date)) return { ok: false, error: FAILED }
  if (date > dubaiToday()) return { ok: false, error: 'You can send this journey on the day.' }
  const db = createServiceClient()
  const id = await rowFor(personId, date)
  // Twice: a stop added on another phone in between is measured too.
  for (let go = 0; go < 2; go++) {
    const b = await build(personId, date, unpaid)
    if (!b?.row) return { ok: false, error: 'You have no jobs on this day any more. Reload the page.' }
    // A retry whose first try did arrive.
    if (b.view.sent) return { ok: true, journey: b.view }
    if (!b.legs.some((l) => l.next)) return { ok: false, error: 'You have no jobs on this day.', journey: b.view }
    const problem = sendProblem(b.view, r.start, r.end, r.reason)
    if (problem) return { ok: false, error: problem, journey: b.view }
    const { data, error } = await db
      .from('journeys')
      .update({ start_km: r.start, end_km: r.end, reason: r.reason || null, first_km: firstOver(b, r), sent_at: new Date().toISOString(), estimate_km: b.view.estimate, limit_pct: b.view.limitPct, legs: b.legs })
      .eq('id', id)
      .eq('updated_at', b.row.updated_at)
      .select('id')
    if (error) return { ok: false, error: wordsFor(error.message) ?? (console.error('[sendJourney]', error.message), FAILED), journey: b.view }
    if (data?.length) return { ok: true, journey: (await build(personId, date, unpaid))?.view ?? null }
  }
  return { ok: false, error: FAILED }
}

/** Yesterday, when it had jobs and its journey wasn't sent. Never throws: it only drives a reminder. */
export async function unsentYesterday(personId: string): Promise<string | null> {
  const day = addDaysISO(dubaiToday(), -1)
  if (!hasJourney(day)) return null
  try {
    const { data, error } = await createServiceClient().from('journeys').select('sent_at').eq('inspector_id', personId).eq('work_date', day).maybeSingle()
    if (error || data?.sent_at) return null
    return (await readJobs(personId, day)).length ? day : null
  } catch {
    return null
  }
}

// ── What a sent journey pays ─────────────────────────────────────────────────

export interface SentJourney {
  id: string
  inspectorId: string
  date: string
  startKm: number
  endKm: number
  /** What was first entered, when that was over the limit. */
  firstKm: number | null
  reason: string | null
  mapsKm: number
  limitPct: number
  limitKm: number
  drivenKm: number
  paidKm: number
  status: JourneyStatus
  legs: SavedLeg[]
}

/** Sent journeys dated [from, to]. `service` = only for a person's own figures, as in lib/fuel.ts. */
export async function readSentJourneys(opts: { from: string; to: string; inspectorId?: string; service?: boolean }): Promise<SentJourney[]> {
  const from = opts.from > JOURNEY_FROM ? opts.from : JOURNEY_FROM
  if (IS_DEMO || from > opts.to) return []
  const db = opts.service && isServiceConfigured() ? createServiceClient() : await createClient()
  type Sent = Row & { inspector_id: string; work_date: string; limit_km: number; driven_km: number; paid_km: number }
  const { data, error } = await fetchAll<Sent>((a, b) => {
    let q = db.from('journeys').select('*').not('sent_at', 'is', null).gte('work_date', from).lte('work_date', opts.to).order('work_date').order('id')
    if (opts.inspectorId) q = q.eq('inspector_id', opts.inspectorId)
    return q.range(a, b) as unknown as PromiseLike<{ data: Sent[] | null; error: { message: string } | null }>
  })
  assertRead('Journeys', error)
  return data.map((j) => ({
    id: j.id,
    inspectorId: j.inspector_id,
    date: j.work_date,
    startKm: j.start_km ?? 0,
    endKm: j.end_km ?? 0,
    firstKm: j.first_km,
    reason: j.reason,
    mapsKm: Number(j.estimate_km),
    limitPct: Number(j.limit_pct),
    limitKm: Number(j.limit_km),
    drivenKm: j.driven_km,
    paidKm: Number(j.paid_km),
    status: j.status as JourneyStatus,
    legs: j.legs ?? [],
  }))
}

/** The journey as travel legs that add up to exactly the km paid, each keeping its share of the route. */
export function paidLegs(j: SentJourney): TravelLeg[] {
  const all = j.legs.reduce((s, l) => s + l.km, 0)
  let left = j.paidKm
  return j.legs.map((l, i) => {
    const last = i === j.legs.length - 1
    const km = last ? Math.max(0, r1(left)) : all > 0 ? Math.min(left, r1((l.km * j.paidKm) / all)) : 0
    left -= km
    return {
      id: `journey-${j.id}-${i}`,
      inspector_id: j.inspectorId,
      work_date: j.date,
      seq: i + 1,
      direction: 'manual',
      leg_type: l.type,
      from_label: l.from.label,
      from_lat: l.from.lat,
      from_lng: l.from.lng,
      to_label: l.to.label,
      to_lat: l.to.lat,
      to_lng: l.to.lng,
      distance_km: km,
      distance_source: 'maps',
      override_reason: null,
      booking_id: l.job,
      report_id: null,
      next_booking_id: l.next,
    }
  })
}
