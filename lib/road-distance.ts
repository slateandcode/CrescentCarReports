import 'server-only'
import { allowAiCall } from '@/lib/ai-rate-limit'
import { estimateDrive, pointOf, type Place } from '@/lib/travel'

/**
 * Road distance for a trip an inspector starts: the real drive from Google's
 * Routes API when GOOGLE_MAPS_API_KEY is set, else (no key, over the limit, a
 * slow or failed lookup) the app's own estimate — so a trip can always start.
 * Server only: the key never reaches the browser.
 */
export interface RoadDistance {
  km: number
  minutes: number
  source: 'maps' | 'estimate'
}

const TIMEOUT_MS = 5000
const cache = new Map<string, RoadDistance>()
const CACHE_MAX = 500

export const hasMapsKey = () => Boolean(process.env.GOOGLE_MAPS_API_KEY?.trim())

export async function roadDistance(userId: string, from: Place, to: Place, departMin: number): Promise<RoadDistance | null> {
  const a = pointOf(from)
  const b = pointOf(to)
  if (!a || !b) return null
  const est = estimateDrive(from, to, departMin)
  const estimate: RoadDistance | null = est.km == null ? null : { km: est.km, minutes: est.minutes, source: 'estimate' }
  if (!hasMapsKey()) return estimate

  const key = [...a, ...b].map((n) => n.toFixed(4)).join(',')
  const hit = cache.get(key)
  if (hit) return hit
  if (!(await allowAiCall(userId, 'route'))) return estimate
  const road = await googleDrive(a, b)
  if (!road) return estimate
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!)
  cache.set(key, road)
  return road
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
