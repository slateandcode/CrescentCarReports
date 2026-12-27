import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { assertRead, fetchAll } from '@/lib/supabase/fetch-all'
import { JOB_MINUTES, jobTypeOf, type Booking } from './booking-types'
import { estimateDrive, haversineKm, pointOf } from './travel'
import type { LegType, TravelLeg } from './travel-legs-types'

/**
 * The day's drives, worked out from the jobs themselves: home → each inspected
 * car in time order → home, km from the same area model the report's Travel
 * questions used. The questions are gone from the report (client brief, Dec
 * 2026). Legs recorded back then still win, and so do the trips inspectors
 * started on My Jobs from 20 Dec 2026 until the day's journey replaced them: on
 * a day with those, only the drives nobody tapped are added. A day whose journey
 * was sent (lib/journeys.ts) uses that instead of anything here.
 * Server only.
 */

/** First day routes are worked out. Earlier days keep the figures they already had. */
export const AUTO_ROUTE_FROM = '2026-12-20'

interface Place {
  label: string
  lat: number | null
  lng: number | null
}

export interface RouteJob extends Place {
  bookingId: string
  reportId: string | null
  inspectorId: string
  date: string
  /** 'HH:MM' */
  slot: string
  /** How long the job holds the calendar, minutes (a Supercar is 150). */
  minutes: number
}

const minutes = (slot: string) => Number(slot.slice(0, 2)) * 60 + Number(slot.slice(3, 5))
const dayOf = (inspectorId: string, date: string) => `${inspectorId}|${date}`

/**
 * Legs for the jobs that have none recorded. `recorded` are the range's saved
 * legs: on a day with both, only the gaps are filled, so no drive counts twice.
 * A day with a place that can't be located is left out whole — it stays on the
 * 90 km-per-job estimate (lib/fuel.ts).
 */
export function routeLegs(jobs: RouteJob[], homes: ReadonlyMap<string, Place>, recorded: TravelLeg[]): TravelLeg[] {
  const days = new Map<string, RouteJob[]>()
  for (const j of jobs) days.set(dayOf(j.inspectorId, j.date), [...(days.get(dayOf(j.inspectorId, j.date)) ?? []), j])
  const saved = new Map<string, TravelLeg>()
  for (const l of recorded) if (l.booking_id) saved.set(`${l.inspector_id}|${l.booking_id}|${l.direction}`, l)

  // Days with a started trip: everything recorded that day, in driving order.
  const tapped = new Map<string, TravelLeg[]>()
  for (const l of recorded) if (l.direction === 'manual') tapped.set(dayOf(l.inspector_id, l.work_date), [])
  for (const l of recorded) tapped.get(dayOf(l.inspector_id, l.work_date))?.push(l)

  const out: TravelLeg[] = []
  for (const [day, list] of days) {
    const sorted = [...list].sort((a, b) => a.slot.localeCompare(b.slot) || a.bookingId.localeCompare(b.bookingId))
    const home = homes.get(sorted[0].inspectorId)
    if (!home) continue
    const trips = tapped.get(day)
    if (trips) {
      out.push(...aroundTrips(sorted, home, trips))
      continue
    }
    const of = (j: RouteJob | undefined, way: 'incoming' | 'outgoing') => (j ? saved.get(`${j.inspectorId}|${j.bookingId}|${way}`) : undefined)
    const legs: TravelLeg[] = []
    let placed = true
    const add = (i: number, way: 'incoming' | 'outgoing', type: LegType, from: Place, to: Place, depart: number, next: string | null = null) => {
      const km = estimateDrive(from, to, depart).km
      if (km == null) placed = false
      const j = sorted[i]
      legs.push({
        id: `auto-${j.inspectorId}-${j.bookingId}-${way}`,
        inspector_id: j.inspectorId,
        work_date: j.date,
        seq: i * 2 + (way === 'incoming' ? 1 : 2),
        direction: way,
        leg_type: type,
        from_label: from.label,
        from_lat: from.lat,
        from_lng: from.lng,
        to_label: to.label,
        to_lat: to.lat,
        to_lng: to.lng,
        distance_km: km ?? 0,
        distance_source: 'estimate',
        override_reason: null,
        booking_id: j.bookingId,
        report_id: j.reportId,
        next_booking_id: next,
      })
    }
    sorted.forEach((j, i) => {
      const prev = sorted[i - 1]
      const next = sorted[i + 1]
      const prevOut = of(prev, 'outgoing')
      if (!of(j, 'incoming')) {
        // From the last job: that job's own leg already covers the drive, unless it was recorded going elsewhere.
        if (!prev) add(i, 'incoming', 'inspection', home, j, minutes(j.slot) - 45)
        else if (prevOut && prevOut.next_booking_id !== j.bookingId) add(i, 'incoming', 'inspection', { label: prevOut.to_label, lat: prevOut.to_lat, lng: prevOut.to_lng }, j, minutes(j.slot) - 45)
      }
      if (!of(j, 'outgoing')) {
        const nextIn = of(next, 'incoming')
        if (!next) add(i, 'outgoing', 'home', j, home, minutes(j.slot) + j.minutes)
        // The next job recorded its own drive in: it came from here, or from home.
        else if (!nextIn) add(i, 'outgoing', 'next_job', j, next, minutes(j.slot) + j.minutes, next.bookingId)
        else if (nextIn.from_label === home.label) add(i, 'outgoing', 'home', j, home, minutes(j.slot) + j.minutes)
      }
    })
    if (placed) out.push(...legs)
  }
  return out
}

/** Two ends of a drive count as the same stop this close: the car park two streets away isn't a drive of its own. */
const samePlace = (a: Place, b: Place) => {
  if (a.label === b.label) return true
  const [p, q] = [pointOf(a), pointOf(b)]
  if (!p || !q) return true // can't tell: never invent a drive
  // One exact pin and one area's middle can be streets apart and still be the same stop.
  const mixed = (a.lat != null) !== (b.lat != null)
  return haversineKm(p, q) <= (mixed ? 5 : 1)
}

/**
 * The drives nobody tapped on a day with started trips: walk the day from home
 * through each trip and each finished job no trip touches, and add a leg only
 * where one stop doesn't lead to the next (a forgotten start, the way home).
 */
function aroundTrips(jobs: RouteJob[], home: Place, trips: TravelLeg[]): TravelLeg[] {
  const { inspectorId, date } = jobs[0]
  const startOf = (l: TravelLeg): Place => ({ label: l.from_label, lat: l.from_lat, lng: l.from_lng })
  // Driven to, or left from, by a trip (a fuel stop only carries a job's id for its cost).
  const touched = (j: RouteJob) =>
    trips.some((l) => l.next_booking_id === j.bookingId || (l.booking_id === j.bookingId && (l.leg_type === 'inspection' || samePlace(startOf(l), j))))
  const stops = [
    ...trips.map((l) => ({
      at: l.seq,
      start: startOf(l),
      end: { label: l.to_label, lat: l.to_lat, lng: l.to_lng } as Place,
      // The job this trip was for, so a drive filled in next to it is costed on that job.
      job: jobs.find((j) => j.bookingId === l.booking_id),
    })),
    ...jobs.filter((j) => !touched(j)).map((j) => ({ at: minutes(j.slot), start: j as Place, end: j as Place, job: j as RouteJob | undefined })),
  ].sort((a, b) => a.at - b.at)

  const out: TravelLeg[] = []
  const fill = (from: Place, to: Place, at: number, job: RouteJob) => {
    if (samePlace(from, to)) return
    const km = estimateDrive(from, to, at).km
    if (km == null) return
    out.push({
      id: `auto-${inspectorId}-${date}-${out.length}`,
      inspector_id: inspectorId,
      work_date: date,
      seq: at,
      direction: 'manual',
      leg_type: samePlace(to, home) ? 'home' : samePlace(to, job) ? 'inspection' : 'other',
      from_label: from.label,
      from_lat: from.lat,
      from_lng: from.lng,
      to_label: to.label,
      to_lat: to.lat,
      to_lng: to.lng,
      distance_km: km,
      distance_source: 'estimate',
      override_reason: null,
      booking_id: job.bookingId,
      report_id: job.reportId,
      next_booking_id: null,
    })
  }
  let here = home
  let last = jobs[0]
  for (const s of stops) {
    // Half a minute before: sorted just ahead of the drive it leads to.
    fill(here, s.start, s.at - 0.5, s.job ?? last)
    here = s.end
    if (s.job) last = s.job
  }
  fill(here, home, (stops[stops.length - 1]?.at ?? 0) + 0.5, last)
  return out
}

type Opts = { from: string; to: string; inspectorId?: string; service?: boolean }

/** Worked-out legs for every car inspected in [from, to]: the job's inspector, and a trainee's own drive to a training inspection. */
export async function readRouteLegs(opts: Opts, recorded: TravelLeg[]): Promise<TravelLeg[]> {
  const from = opts.from > AUTO_ROUTE_FROM ? opts.from : AUTO_ROUTE_FROM
  if (from > opts.to) return []
  const db = opts.service && isServiceConfigured() ? createServiceClient() : await createClient()

  type Rep = { id: string; inspector_id: string; inspection_date: string; report_role: string | null; training_session_id: string | null }
  const reports = await fetchAll<Rep>((a, b) => {
    let q = db
      .from('inspection_reports')
      .select('id, inspector_id, inspection_date, report_role, training_session_id')
      .eq('status', 'completed')
      .not('inspector_id', 'is', null)
      .gte('inspection_date', from)
      .lte('inspection_date', opts.to)
      .order('id')
    if (opts.inspectorId) q = q.eq('inspector_id', opts.inspectorId)
    return q.range(a, b) as unknown as PromiseLike<{ data: Rep[] | null; error: { message: string } | null }>
  })
  assertRead('Inspections', reports.error)
  if (!reports.data.length) return []

  type Job = { id: string; report_id: string | null; inspection_date: string; slot_time: string; package_id: Booking['package_id']; customer_source: Booking['customer_source']; address: string | null; emirate: string | null; location_lat: number | null; location_lng: number | null }
  const read = async <T>(table: string, cols: string, key: string, ids: string[]): Promise<T[]> => {
    const chunks: string[][] = []
    for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150))
    const parts = await Promise.all(
      chunks.map(async (c) => {
        const { data, error } = await db.from(table).select(cols).in(key, c)
        assertRead('Routes', error)
        return (data as unknown as T[] | null) ?? []
      }),
    )
    return parts.flat()
  }
  const jobCols = 'id, report_id, inspection_date, slot_time, package_id, customer_source, address, emirate, location_lat, location_lng'
  const trainees = reports.data.filter((r) => r.report_role === 'training' && r.training_session_id)
  const people = [...new Set(reports.data.map((r) => r.inspector_id))]
  const [own, sessions, homesRead] = await Promise.all([
    read<Job>('bookings', jobCols, 'report_id', reports.data.map((r) => r.id)),
    read<{ id: string; booking_id: string | null }>('training_sessions', 'id, booking_id', 'id', [...new Set(trainees.map((r) => r.training_session_id!))]),
    read<{ id: string; home_label: string | null; home_lat: number | null; home_lng: number | null }>('inspector_profiles', 'id, home_label, home_lat, home_lng', 'id', people),
  ])
  const sessionJob = new Map(sessions.map((s) => [s.id, s.booking_id]))
  const shared = await read<Job>('bookings', jobCols, 'id', [...new Set(sessions.flatMap((s) => (s.booking_id ? [s.booking_id] : [])))])

  const byReport = new Map(own.map((b) => [b.report_id, b]))
  const byId = new Map(shared.map((b) => [b.id, b]))
  const jobs = reports.data.flatMap((r): RouteJob[] => {
    const b = byReport.get(r.id) ?? (r.report_role === 'training' ? byId.get(sessionJob.get(r.training_session_id ?? '') ?? '') : undefined)
    if (!b?.slot_time) return []
    return [
      {
        bookingId: b.id,
        reportId: r.id,
        inspectorId: r.inspector_id,
        date: r.inspection_date,
        slot: b.slot_time,
        minutes: JOB_MINUTES[jobTypeOf(b)],
        label: [b.address, b.emirate].filter(Boolean).join(', '),
        lat: b.location_lat,
        lng: b.location_lng,
      },
    ]
  })
  const homes = new Map(
    homesRead.flatMap((h): [string, Place][] => {
      const pinned = h.home_lat != null && h.home_lng != null
      if (!pinned && !h.home_label?.trim()) return []
      return [[h.id, { label: h.home_label?.trim() || 'Home', lat: pinned ? Number(h.home_lat) : null, lng: pinned ? Number(h.home_lng) : null }]]
    }),
  )
  return routeLegs(jobs, homes, recorded)
}
