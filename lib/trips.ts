import 'server-only'
import { createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { assertRead } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { allowAiCall } from '@/lib/ai-rate-limit'
import { dubaiNowMinutes, dubaiToday } from '@/lib/bookings-data'
import { formatMinutes, hmToMinutes, timeLabel } from '@/lib/booking-types'
import { fuelRate } from '@/lib/fuel'
import { readFuelPrices } from '@/lib/fuel-prices'
import { pointFor } from '@/lib/place-types'
import { resolvePlace } from '@/lib/place-ai'
import { roadDistance } from '@/lib/road-distance'
import { areaKey, pointOf } from '@/lib/travel'
import type { LegType, TravelLeg } from '@/lib/travel-legs-types'
import { sameRef, type Trip, type TripContext, type TripPlaceRef, type TripQuote, type TripRate } from '@/lib/trip-types'
import { normCar, type InspectorCar } from '@/components/operating-costs/categories'

/**
 * Start trip (Fahad, 2026-12-19): the inspector says where they are and where
 * they're going, and the app works out the road distance and the fuel, like a
 * taxi meter. Each trip is one `travel_legs` row (034) with direction 'manual',
 * so Payroll, My salary and Operating costs count it like any other drive;
 * drives nobody tapped are still filled in from the day's jobs
 * (lib/auto-routes.ts).
 *
 * Inspectors can't write travel_legs themselves (km is money), so these run
 * with the service role, always for the signed-in person (`personId`), always
 * today, and the server works out every place and every km itself.
 */

/** Plenty for a real day; stops a stuck button or a padded day. */
const MAX_TRIPS_A_DAY = 25

interface Point {
  label: string
  /** Set only for a real point (a pin, a home pin, a place found on the map); null = known by its area. */
  lat: number | null
  lng: number | null
}
interface DayJob extends Point {
  id: string
  slot: string
  area: string
  car: string
  done: boolean
}
interface Day {
  date: string
  now: number
  home: Point | null
  jobs: DayJob[]
  /** Trips started here today. */
  legs: TravelLeg[]
  /** Today's drives were already saved in a report's old Travel questions (the day this went live): a trip on top could count one twice. */
  answered: boolean
  rate: TripRate
}

const num = (v: unknown) => (v == null ? null : Number(v))
const joined = (address: string | null, emirate: string | null) =>
  !emirate || (address ?? '').toLowerCase().includes(emirate.toLowerCase()) ? address || emirate || '' : `${address}, ${emirate}`
const short = (label: string) => label.split(',')[0].trim() || label

async function readDay(personId: string): Promise<Day> {
  const db = createServiceClient()
  const date = dubaiToday()
  const cols = 'id, slot_time, address, emirate, location_lat, location_lng, car_make, car_model, booking_status, report_id, inspection_date'
  const [own, sessions, profile, car, legs, prices] = await Promise.all([
    db.from('bookings').select(cols).eq('inspection_date', date).eq('assigned_inspector', personId),
    // A trainee drives their own car to the jobs they shadow.
    db.from('training_sessions').select('booking_id').eq('trainee_id', personId).is('cancelled_at', null).not('booking_id', 'is', null).order('created_at', { ascending: false }).limit(60),
    db.from('inspector_profiles').select('home_label, home_lat, home_lng').eq('id', personId).maybeSingle(),
    db.from('inspector_cars').select('*').eq('inspector_id', personId).maybeSingle(),
    db.from('travel_legs').select('*').eq('inspector_id', personId).eq('work_date', date).order('seq').order('created_at'),
    readFuelPrices(db),
  ])
  assertRead('Your jobs', own.error)
  assertRead('Your trips', legs.error)

  type Row = { id: string; slot_time: string; address: string | null; emirate: string | null; location_lat: unknown; location_lng: unknown; car_make: string | null; car_model: string | null; booking_status: string; report_id: string | null }
  let rows = (own.data as Row[] | null) ?? []
  const shadowed = ((sessions.data as { booking_id: string }[] | null) ?? []).map((s) => s.booking_id).filter((id) => !rows.some((r) => r.id === id))
  if (shadowed.length) {
    const { data } = await db.from('bookings').select(cols).in('id', shadowed).eq('inspection_date', date)
    rows = [...rows, ...((data as Row[] | null) ?? [])]
  }
  rows = rows.filter((r) => r.booking_status !== 'cancelled' && r.booking_status !== 'pending_payment')
  const reportIds = rows.flatMap((r) => (r.report_id ? [r.report_id] : []))
  const { data: reps } = reportIds.length ? await db.from('inspection_reports').select('id, status').in('id', reportIds) : { data: [] }
  const completed = new Set(((reps as { id: string; status: string }[] | null) ?? []).filter((r) => r.status === 'completed').map((r) => r.id))

  const all = ((legs.data as TravelLeg[] | null) ?? []).map((l) => ({ ...l, distance_km: Number(l.distance_km) }))
  const h = profile.data as { home_label: string | null; home_lat: unknown; home_lng: unknown } | null
  const homePinned = h?.home_lat != null && h.home_lng != null
  const rate = fuelRate(car.data ? normCar(car.data as InspectorCar) : null, { ym: date.slice(0, 7), prices })
  return {
    date,
    now: dubaiNowMinutes(),
    home: h && (homePinned || h.home_label?.trim()) ? { label: h.home_label?.trim() || 'Home', lat: homePinned ? num(h.home_lat) : null, lng: homePinned ? num(h.home_lng) : null } : null,
    jobs: rows
      .map((r) => {
        const pinned = r.location_lat != null && r.location_lng != null
        const label = joined(r.address, r.emirate)
        return {
          id: r.id,
          slot: r.slot_time,
          area: short(label),
          car: [r.car_make, r.car_model].filter(Boolean).join(' '),
          label,
          lat: pinned ? num(r.location_lat) : null,
          lng: pinned ? num(r.location_lng) : null,
          done: r.report_id ? completed.has(r.report_id) : r.booking_status === 'report_sent',
        }
      })
      .sort((a, b) => a.slot.localeCompare(b.slot)),
    legs: all.filter((l) => l.direction === 'manual'),
    answered: all.some((l) => l.direction !== 'manual'),
    rate: { perKm: rate.perKm, kmPerLitre: rate.basis === 'price' ? rate.kmPerLitre : null, pricePerLitre: rate.pricePerLitre, carLabel: rate.carLabel, isDefault: rate.isDefault },
  }
}

const money = (km: number, rate: TripRate) => Math.round(km * rate.perKm * 100) / 100
/** The job a trip went to: the next one when it left a job, else its own. */
const jobReached = (l: TravelLeg) => l.next_booking_id ?? (l.leg_type === 'inspection' ? l.booking_id : null)

function toTrip(l: TravelLeg, rate: TripRate, home: string | undefined): Trip {
  const dest = l.to_lat != null && l.to_lng != null ? `${l.to_lat},${l.to_lng}` : l.to_label
  return {
    id: l.id,
    time: formatMinutes(l.seq),
    from: l.from_label === home ? 'Home' : short(l.from_label),
    to: l.leg_type === 'home' ? 'Home' : short(l.to_label),
    km: l.distance_km,
    source: l.distance_source,
    aed: money(l.distance_km, rate),
    mapsUrl: `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${encodeURIComponent(dest)}`,
  }
}

/** What the Start trip card shows, or null when it has no place today (no jobs and no trips, or preview mode). */
export async function getTripContext(personId: string): Promise<TripContext | null> {
  if (IS_DEMO || !isServiceConfigured()) return null
  const day = await readDay(personId)
  if (day.answered || (!day.jobs.length && !day.legs.length)) return null

  const options: TripContext['options'] = []
  if (day.home) options.push({ ref: { kind: 'home' }, label: 'Home', sub: short(day.home.label) })
  for (const j of day.jobs) options.push({ ref: { kind: 'job', bookingId: j.id }, label: j.area, sub: [timeLabel(j.slot), j.car].filter(Boolean).join(' · ') })

  // Where they are: the end of the last trip, else the last finished job, else home.
  const last = day.legs[day.legs.length - 1]
  const reached = last ? jobReached(last) : null
  let from: TripPlaceRef | null = null
  if (last) {
    if (last.leg_type === 'home' && day.home) from = { kind: 'home' }
    else if (reached && day.jobs.some((j) => j.id === reached)) from = { kind: 'job', bookingId: reached }
    else {
      from = { kind: 'last' }
      options.unshift({ ref: from, label: short(last.to_label), sub: 'Where your last trip ended' })
    }
  } else {
    const done = [...day.jobs].reverse().find((j) => j.done)
    from = done ? { kind: 'job', bookingId: done.id } : day.home ? { kind: 'home' } : null
  }

  // Where they're going: the next job still to do that they haven't driven to, else home.
  const been = new Set(day.legs.map(jobReached))
  const next = day.jobs.find((j) => !j.done && !been.has(j.id) && !sameRef(from, { kind: 'job', bookingId: j.id }))
  const to: TripPlaceRef | null = next ? { kind: 'job', bookingId: next.id } : day.home && from?.kind !== 'home' ? { kind: 'home' } : null

  return { options, from, to, trips: day.legs.map((l) => toTrip(l, day.rate, day.home?.label)) }
}

type Found = Point & { ref: TripPlaceRef }

/** A place the phone named, looked up here: never a label or km the phone sent. */
async function placeOf(ref: TripPlaceRef, day: Day, personId: string): Promise<Found | { error: string }> {
  switch (ref?.kind) {
    case 'home':
      return day.home ? { ...day.home, ref } : { error: 'Your home isn’t set yet. Ask an admin to add it.' }
    case 'job': {
      const j = day.jobs.find((x) => x.id === ref.bookingId)
      return j ? { label: j.label, lat: j.lat, lng: j.lng, ref } : { error: 'That job isn’t on your day any more. Reload the page.' }
    }
    case 'last': {
      const l = day.legs[day.legs.length - 1]
      return l ? { label: l.to_label, lat: num(l.to_lat), lng: num(l.to_lng), ref } : { error: 'Pick where you are.' }
    }
    case 'here':
    case 'text': {
      const typed = ref.kind === 'text'
      if (!typed && !(Number.isFinite(ref.lat) && Number.isFinite(ref.lng))) return { error: 'We couldn’t read your location. Pick a place instead.' }
      const p = await resolvePlace(typed ? String(ref.text ?? '').slice(0, 300) : `${ref.lat.toFixed(5)}, ${ref.lng.toFixed(5)}`, { allowAi: () => allowAiCall(personId, 'place') })
      const point = pointFor(p)
      if (!p || point.lat == null || point.lng == null || (!typed && p.how !== 'pin')) {
        return { error: typed ? `We can’t find “${String(ref.text ?? '').trim().slice(0, 60)}”. Try the area’s name or a Google Maps link.` : 'Your location looks outside the UAE. Pick a place instead.' }
      }
      // A known area keeps its name only: its point is the area's middle, not where they are.
      const exact = p.how !== 'area' || !areaKey(p.label)
      return { label: p.label.slice(0, 200), lat: exact ? point.lat : null, lng: exact ? point.lng : null, ref }
    }
    default:
      return { error: 'Pick a place.' }
  }
}

/** A saved place our area list can't place (a street, a tower) is looked up once, so the distance still works. */
async function locate(p: Found, personId: string): Promise<Found> {
  if (pointOf(p)) return p
  const r = pointFor(await resolvePlace(p.label, { allowAi: () => allowAiCall(personId, 'place') }).catch(() => null))
  return r.lat == null ? p : { ...p, lat: r.lat, lng: r.lng }
}

async function work(personId: string, fromRef: TripPlaceRef, toRef: TripPlaceRef) {
  const day = await readDay(personId)
  if (day.answered) return { error: 'Today’s drives are already saved in your reports.' } as const
  if (!day.jobs.length && !day.legs.length) return { error: 'Trips are for days with a job.' } as const
  const [a, b] = await Promise.all([placeOf(fromRef, day, personId), placeOf(toRef, day, personId)])
  if ('error' in a) return a
  if ('error' in b) return b
  const [from, to] = await Promise.all([locate(a, personId), locate(b, personId)])
  if (sameRef(from.ref, to.ref) || (from.label === to.label && from.lat === to.lat && from.lng === to.lng)) return { error: 'You’re already there. Pick a different place.' } as const
  const road = await roadDistance(personId, from, to, day.now)
  if (!road) {
    const lost = pointOf(from) ? to : from
    return { error: `We can’t find “${short(lost.label)}” on the map. Use “Another place” with its area or a Google Maps link.` } as const
  }
  return { day, from, to, road }
}

const shown = (p: Found) => (p.ref.kind === 'home' ? 'Home' : short(p.label))

export async function quoteTripFor(personId: string, from: TripPlaceRef, to: TripPlaceRef): Promise<{ ok: true; quote: TripQuote } | { ok: false; error: string }> {
  const w = await work(personId, from, to)
  if ('error' in w) return { ok: false, error: w.error! }
  const { rate } = w.day
  return {
    ok: true,
    quote: {
      from: shown(w.from),
      to: shown(w.to),
      ...w.road,
      aed: money(w.road.km, rate),
      litres: rate.kmPerLitre ? Math.round((w.road.km / rate.kmPerLitre) * 10) / 10 : null,
      rate,
    },
  }
}

/** Save the trip. `id` comes from the phone, so sending it again on a weak signal never saves it twice. */
export async function startTripFor(personId: string, id: string, from: TripPlaceRef, to: TripPlaceRef): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = createServiceClient()
  // A retry whose first try did arrive: it's saved, and "from" may have moved on since.
  const { data: before } = await db.from('travel_legs').select('id').eq('id', id).eq('inspector_id', personId).maybeSingle()
  if (before) return { ok: true }
  const w = await work(personId, from, to)
  if ('error' in w) return { ok: false, error: w.error! }
  if (w.day.legs.length >= MAX_TRIPS_A_DAY) return { ok: false, error: `That’s ${MAX_TRIPS_A_DAY} trips today. Ask an admin to add more.` }

  const jobOf = (r: TripPlaceRef) => (r.kind === 'job' ? r.bookingId : null)
  // From "last": the job it belongs to is the one the last trip was for.
  const fromJob = jobOf(w.from.ref)
  const toJob = jobOf(w.to.ref)
  const lastLeg = w.day.legs[w.day.legs.length - 1]
  const type: LegType = toJob ? (fromJob ? 'next_job' : 'inspection') : w.to.ref.kind === 'home' ? 'home' : 'other'
  const row = {
    id,
    inspector_id: personId,
    work_date: w.day.date,
    // The minute it was started: the day's order (lib/auto-routes.ts).
    seq: Math.max(w.day.now, lastLeg?.seq ?? 0),
    direction: 'manual',
    leg_type: type,
    from_label: w.from.label.slice(0, 200),
    from_lat: w.from.lat,
    from_lng: w.from.lng,
    to_label: w.to.label.slice(0, 200),
    to_lat: w.to.lat,
    to_lng: w.to.lng,
    distance_km: w.road.km,
    distance_source: w.road.source,
    // The job its fuel is costed on: the one they're leaving, else the one they're going to.
    booking_id: fromJob ?? toJob ?? (w.from.ref.kind === 'last' ? (lastLeg ? (jobReached(lastLeg) ?? lastLeg.booking_id) : null) : null) ?? lastJob(w.day),
    next_booking_id: fromJob ? toJob : null,
    created_by: personId,
  }
  const { error } = await db.from('travel_legs').insert(row)
  if (error && error.code !== '23505') {
    console.error('[startTrip]', error.message)
    return { ok: false, error: 'The trip wasn’t saved. Try again.' }
  }
  return { ok: true }
}

/** A trip between two other places (fuel, then home) still belongs to a job: the last one done, else the first of the day. */
const lastJob = (day: Day) => ([...day.jobs].reverse().find((j) => j.done || hmToMinutes(j.slot) <= day.now) ?? day.jobs[0])?.id ?? null

/** Take back one of today's own trips (tapped by mistake). Older days are for an admin. */
export async function removeTripFor(personId: string, id: string): Promise<{ ok: boolean; error?: string }> {
  const { error } = await createServiceClient().from('travel_legs').delete().eq('id', id).eq('inspector_id', personId).eq('direction', 'manual').eq('work_date', dubaiToday())
  if (error) console.error('[removeTrip]', error.message)
  return error ? { ok: false, error: 'Couldn’t delete the trip. Try again.' } : { ok: true }
}
