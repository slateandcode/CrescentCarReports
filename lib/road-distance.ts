import 'server-only'
import { allowAiCall } from '@/lib/ai-rate-limit'
import { estimateDrive, pointOf, type LatLng, type Place } from '@/lib/travel'
import { createServiceClient, isServiceConfigured } from '@/lib/supabase/server'

/**
 * Road distance between two places: the real drive from Google's Routes API
 * when GOOGLE_MAPS_API_KEY is set, else (no key, over the limit, a slow or
 * failed lookup) the app's own estimate. Google charges per request, so every
 * answer is kept for good (road_distances, 060): the same drive is only ever
 * asked for once, whoever opens whichever page. Estimates aren't kept, so they
 * become real distances once Google can answer.
 * Server only: the key never reaches the browser.
 */
export interface RoadDistance {
  km: number
  minutes: number
  source: 'maps' | 'estimate'
}

const TIMEOUT_MS = 5000

export const hasMapsKey = () => Boolean(process.env.GOOGLE_MAPS_API_KEY?.trim())

export interface Drive {
  from: Place
  to: Place
  departMin: number
}
/** Four decimals (about 10 m): the precision a drive is saved under. */
const r4 = (n: number) => Math.round(n * 1e4) / 1e4
const keyOf = (a: LatLng, b: LatLng) => [...a, ...b].map((n) => n.toFixed(4)).join(',')

/** One answer per drive, in order; null when a place isn't on the map. */
export async function roadDistances(userId: string, drives: Drive[]): Promise<(RoadDistance | null)[]> {
  const ends = drives.map((d) => {
    const a = pointOf(d.from)
    const b = pointOf(d.to)
    return a && b ? { a: a.map(r4) as LatLng, b: b.map(r4) as LatLng } : null
  })
  const known = new Map<string, RoadDistance | null>()
  const wanted = ends.filter((e) => e !== null)
  const save = isServiceConfigured()
  if (save && wanted.length) {
    const { data, error } = await createServiceClient()
      .from('road_distances')
      .select('from_lat, from_lng, to_lat, to_lng, km, minutes')
      .in('from_lat', [...new Set(wanted.map((e) => e.a[0]))])
      .in('to_lat', [...new Set(wanted.map((e) => e.b[0]))])
    if (error) console.error('[roadDistances] saved ones not read', error.message)
    for (const r of data ?? []) known.set(keyOf([Number(r.from_lat), Number(r.from_lng)], [Number(r.to_lat), Number(r.to_lng)]), { km: Number(r.km), minutes: r.minutes, source: 'maps' })
  }
  if (hasMapsKey()) {
    const missing = new Map(wanted.filter((e) => !known.has(keyOf(e.a, e.b)) && keyOf(e.a, e.a) !== keyOf(e.b, e.b)).map((e) => [keyOf(e.a, e.b), e]))
    await Promise.all(
      [...missing].map(async ([key, e]) => {
        const road = (await allowAiCall(userId, 'route')) ? await googleDrive(e.a, e.b) : null
        if (!road) return
        known.set(key, road)
        if (!save) return
        const { error } = await createServiceClient()
          .from('road_distances')
          .upsert({ from_lat: e.a[0], from_lng: e.a[1], to_lat: e.b[0], to_lng: e.b[1], km: road.km, minutes: road.minutes }, { ignoreDuplicates: true })
        if (error) console.error('[roadDistances] not saved', error.message)
      }),
    )
  }
  return drives.map((d, i) => {
    const e = ends[i]
    if (!e) return null
    const est = estimateDrive(d.from, d.to, d.departMin)
    return known.get(keyOf(e.a, e.b)) ?? (est.km == null ? null : { km: est.km, minutes: est.minutes, source: 'estimate' })
  })
}

/** Compute Routes, its cheapest tier (no live traffic, distance and time only). Null on any failure. */
async function googleDrive(a: readonly [number, number], b: readonly [number, number]): Promise<RoadDistance | null> {
  const at = (p: readonly [number, number]) => ({ location: { latLng: { latitude: p[0], longitude: p[1] } } })
  try {
    const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': process.env.GOOGLE_MAPS_API_KEY!.trim(),
        'x-goog-fieldmask': 'routes.distanceMeters,routes.duration',
      },
      body: JSON.stringify({ origin: at(a), destination: at(b), travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE', units: 'METRIC' }),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) {
      console.error('[roadDistance] Google answered', res.status)
      return null
    }
    const route = ((await res.json()) as { routes?: { distanceMeters?: number; duration?: string }[] }).routes?.[0]
    const metres = Number(route?.distanceMeters)
    if (!Number.isFinite(metres) || metres <= 0 || metres > 1_000_000) return null
    return { km: Math.max(0.1, Math.round(metres / 100) / 10), minutes: Math.max(1, Math.round((parseInt(route?.duration ?? '', 10) || 0) / 60)), source: 'maps' }
  } catch (e) {
    console.error('[roadDistance] lookup failed', e instanceof Error ? e.name : e)
    return null
  }
}
