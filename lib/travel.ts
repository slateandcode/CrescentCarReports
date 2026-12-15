/**
 * Travel model — distances and drive times between places in the UAE.
 *
 * Ported from the client's mockup v456 (cccPrototypeDrivingKm /
 * dispatchDriveMinutes): an area-point table, straight-line distance times a
 * road factor (1.28 in town, 1.15 on highways, minimum 2 km), and an average
 * speed that drops at peak hours. It is an ESTIMATE: production should swap
 * `estimateDrive` for the Google Routes API (live traffic) behind the same
 * signature — every caller (dispatch, the team timeline, travel legs, fuel)
 * goes through this file.
 *
 * Pure functions, safe on the server and the client.
 */

import { MORE_AREAS } from './uae-areas'

export type LatLng = [number, number]

/** A place: a free-text label, optionally with an exact pin. */
export interface Place {
  label: string
  lat?: number | null
  lng?: number | null
}

/** Area points (lat, lng). Matching prefers the longest key, so aliases are fine. */
export const AREA_POINTS: Record<string, LatLng> = {
  'al quoz': [25.1358, 55.2384],
  'business bay': [25.186, 55.2631],
  'downtown dubai': [25.1972, 55.2744],
  'dubai marina': [25.08, 55.1403],
  jvc: [25.0552, 55.2094],
  'jumeirah village circle': [25.0552, 55.2094],
  'ras al khor': [25.1804, 55.335],
  'dubai hills': [25.1131, 55.2476],
  'al barsha': [25.1124, 55.198],
  mirdif: [25.2194, 55.419],
  deira: [25.2697, 55.3095],
  'bur dubai': [25.252, 55.2962],
  jumeirah: [25.2048, 55.2388],
  'palm jumeirah': [25.1124, 55.139],
  'motor city': [25.0464, 55.238],
  'dubai investment park': [24.9857, 55.1685],
  dip: [24.9857, 55.1685],
  'arabian ranches': [25.0514, 55.2671],
  'silicon oasis': [25.1251, 55.3817],
  'dubai silicon oasis': [25.1251, 55.3817],
  'international city': [25.1577, 55.4056],
  'al nahda dubai': [25.2893, 55.3665],
  'jebel ali': [24.9857, 55.0272],
  'souq al haraj': [25.3209, 55.4615],
  'souk al haraj': [25.3209, 55.4615],
  'al haraj': [25.3209, 55.4615],
  'industrial area 2 sharjah': [25.3138, 55.4194],
  'industrial area 4 sharjah': [25.3026, 55.4215],
  'industrial area sharjah': [25.3055, 55.423],
  'sharjah industrial area': [25.3055, 55.423],
  'sharjah industrial': [25.3055, 55.423],
  'muwaileh commercial': [25.2984, 55.4562],
  'muweilah commercial': [25.2984, 55.4562],
  muwaileh: [25.3034, 55.4479],
  muweilah: [25.3034, 55.4479],
  'al majaz': [25.3276, 55.3884],
  'al taawun': [25.3121, 55.3745],
  'al khan': [25.3297, 55.3617],
  'al nahda sharjah': [25.3048, 55.3748],
  'al sajaa': [25.3561, 55.619],
  'al zahia': [25.301, 55.4804],
  'al jurf': [25.3985, 55.4864],
  'al nuaimiya': [25.4029, 55.4674],
  'al rawda ajman': [25.3897, 55.4693],
  'al rashidiya ajman': [25.4057, 55.4464],
  'umm al quwain': [25.5647, 55.5552],
  uaq: [25.5647, 55.5552],
  'ras al khaimah': [25.7895, 55.9432],
  rak: [25.7895, 55.9432],
  'abu dhabi': [24.4539, 54.3773],
  fujairah: [25.1288, 56.3265],
  sharjah: [25.3463, 55.4209],
  ajman: [25.4052, 55.5136],
  dubai: [25.2048, 55.2708],
  // Added for the app (not in the mockup's table): other common Crescent areas.
  'al ain': [24.2075, 55.7447],
  jlt: [25.0693, 55.1413],
  'jumeirah lake towers': [25.0693, 55.1413],
  'dubai sports city': [25.0397, 55.2214],
  'al qusais': [25.2774, 55.379],
  'al karama': [25.246, 55.303],
  'umm suqeim': [25.148, 55.21],
  'dubai festival city': [25.2218, 55.3524],
  meydan: [25.159, 55.297],
  // Every other area we know, by emirate (lib/uae-areas.ts).
  ...Object.assign({}, ...Object.values(MORE_AREAS)),
}

/** The emirate of each area in lib/uae-areas.ts (the table above is read by keywordRegion). */
const REGION_OF_AREA = new Map(Object.entries(MORE_AREAS).flatMap(([region, areas]) => Object.keys(areas).map((k) => [k, region as Region] as const)))

const GENERIC = new Set(['dubai', 'sharjah', 'ajman', 'umm al quwain', 'uaq', 'ras al khaimah', 'rak', 'abu dhabi', 'fujairah', 'al ain'])
const KEYS_LONGEST_FIRST = Object.keys(AREA_POINTS).sort((a, b) => b.length - a.length)

const normalise = (raw: string) => ` ${String(raw || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `

/**
 * The area a free-text location resolves to. A neighbourhood wins over its
 * emirate ("JVC, Dubai" is JVC — mockup v330); null when nothing matches.
 */
export function areaKey(raw: string): string | null {
  const q = normalise(raw)
  if (!q.trim()) return null
  const hit = (k: string) => q.includes(` ${k} `)
  const known = KEYS_LONGEST_FIRST.find((k) => !GENERIC.has(k) && hit(k))
  if (known) return known
  // "Industrial Area 10, Sharjah": a numbered one we have no point for is still in the industrial area, not the city centre.
  const industrial = q.match(/ industrial area \d+ (sharjah|ajman) /)
  return industrial ? `industrial area ${industrial[1]}` : (KEYS_LONGEST_FIRST.find(hit) ?? null)
}

/** Display name for an area key ("al quoz" → "Al Quoz", "jvc" → "JVC"). */
export function areaName(key: string): string {
  if (key.length <= 3) return key.toUpperCase()
  return key.replace(/\b\w/g, (c) => c.toUpperCase())
}

/** Areas for pickers (one name per point, the longest alias), A–Z. */
export function knownAreas(): string[] {
  const byPoint = new Map<string, string>()
  for (const [k, p] of Object.entries(AREA_POINTS)) {
    const id = p.join(',')
    const prev = byPoint.get(id)
    if (!prev || k.length > prev.length) byPoint.set(id, k)
  }
  return [...byPoint.values()].map(areaName).sort((a, b) => a.localeCompare(b))
}

export function pointOf(place: Place | string): LatLng | null {
  const p = typeof place === 'string' ? { label: place } : place
  if (p.lat != null && p.lng != null && Number.isFinite(p.lat) && Number.isFinite(p.lng)) return [p.lat, p.lng]
  const k = areaKey(p.label)
  return k ? AREA_POINTS[k] : null
}

export type Region = 'dubai' | 'sharjah' | 'ajman' | 'uaq' | 'rak' | 'abudhabi' | 'fujairah' | 'alain'

/** The mockup's keyword rules (Dubai when nothing matches). */
function keywordRegion(v: string): Region {
  if (/\b(ajman|al jurf|al nuaimiya|al rawda ajman|al rashidiya ajman)\b/.test(v)) return 'ajman'
  if (/\b(sharjah|souq al haraj|souk al haraj|al haraj|al majaz|al nahda sharjah|muwaileh|muweilah|al taawun|al khan|industrial area|al sajaa|al zahia)\b/.test(v)) return 'sharjah'
  if (/\b(umm al quwain|uaq)\b/.test(v)) return 'uaq'
  if (/\b(ras al khaimah|rak)\b/.test(v)) return 'rak'
  if (/\bal ain\b/.test(v)) return 'alain'
  if (/\babu dhabi\b/.test(v)) return 'abudhabi'
  if (/\bfujairah\b/.test(v)) return 'fujairah'
  return 'dubai'
}

const EMIRATE_REGION: Record<string, Region> = {
  dubai: 'dubai',
  sharjah: 'sharjah',
  ajman: 'ajman',
  'umm al quwain': 'uaq',
  uaq: 'uaq',
  'ras al khaimah': 'rak',
  rak: 'rak',
  'abu dhabi': 'abudhabi',
  'al ain': 'alain',
  fujairah: 'fujairah',
}

/**
 * Which emirate a free-text location is in (Dubai when unsure, like the mockup).
 * A known neighbourhood decides first (its own name carries no stray words);
 * then the emirate the text names — the LAST one, as places read "address,
 * emirate"; only then the keyword rules on the whole text. Matching the whole
 * text first read "Al Quoz Industrial Area 3, Dubai" as Sharjah (its "industrial
 * area"), giving Dubai jobs the north's 9:30 earliest start.
 */
export function regionOf(location: string): Region {
  const v = String(location || '').toLowerCase()
  const k = areaKey(v)
  if (k && !GENERIC.has(k)) return REGION_OF_AREA.get(k) ?? keywordRegion(k)
  const named = v.match(/\b(dubai|sharjah|ajman|umm al quwain|uaq|ras al khaimah|rak|abu dhabi|al ain|fujairah)\b/g)
  if (named?.length) return EMIRATE_REGION[named[named.length - 1]] ?? 'dubai'
  return keywordRegion(v)
}

const LONG_REGIONS = new Set<Region>(['rak', 'abudhabi', 'fujairah', 'uaq', 'alain'])

/** 'north-local' = Ajman / Sharjah / UAQ; long-distance = Abu Dhabi, RAK, Fujairah, Al Ain. */
export function zoneOf(location: string): 'dubai' | 'north-local' | 'long-distance' {
  const r = regionOf(location)
  if (r === 'ajman' || r === 'sharjah' || r === 'uaq') return 'north-local'
  if (r === 'dubai') return 'dubai'
  return 'long-distance'
}

/** Earliest inspection start: 9:30 AM in the north, 10:00 AM in Dubai and further out (v456). */
export function earliestStartMin(location: string): number {
  return zoneOf(location) === 'north-local' ? 570 : 600
}

/** Latest inspection start (v456: 9:00 PM). */
export const LATEST_START_MIN = 21 * 60

/** Straight-line km between two points. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371
  const rad = (x: number) => (x * Math.PI) / 180
  const dLat = rad(b[0] - a[0])
  const dLon = rad(b[1] - a[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

const labelOf = (p: Place | string) => (typeof p === 'string' ? p : p.label)
const isHighway = (km: number, from: Place | string, to: Place | string) =>
  km >= 55 || LONG_REGIONS.has(regionOf(labelOf(from))) || LONG_REGIONS.has(regionOf(labelOf(to)))

/** Road km between two places, or null when either can't be placed. */
export function drivingKm(from: Place | string, to: Place | string): number | null {
  const a = pointOf(from)
  const b = pointOf(to)
  if (!a || !b) return null
  const straight = haversineKm(a, b)
  const highway = straight >= 70 || LONG_REGIONS.has(regionOf(labelOf(from))) || LONG_REGIONS.has(regionOf(labelOf(to)))
  return Math.max(2, Math.round(straight * (highway ? 1.15 : 1.28) * 10) / 10)
}

/** Peak windows (Dubai): 7:00–10:00 and 16:00–19:30. */
const isEveningPeak = (min: number) => min >= 960 && min <= 1170
const isMorningPeak = (min: number) => min >= 420 && min <= 600

/** Minutes to drive `km` leaving at `departMin` (minutes from midnight, Dubai). */
export function driveMinutesFor(km: number, departMin: number, highway: boolean): number {
  if (highway) {
    const kph = isEveningPeak(departMin) ? 78 : isMorningPeak(departMin) ? 80 : 85
    return Math.max(20, Math.round((km / kph) * 60 + 5))
  }
  const kph = isEveningPeak(departMin) ? 38 : isMorningPeak(departMin) ? 40 : 45
  return Math.max(8, Math.round((km / kph) * 60 + 4))
}

export interface Drive {
  km: number | null
  minutes: number
  /** False when a place couldn't be placed — the time is a cautious guess ("travel needs checking"). */
  known: boolean
}

/** Used when a route can't be estimated: a cautious cross-town drive. */
export const UNKNOWN_DRIVE_MIN = 35

/**
 * Estimated drive from → to, leaving at `departMin`. The one place every caller
 * gets a drive time from — swap in the Routes API here later.
 */
export function estimateDrive(from: Place | string, to: Place | string, departMin: number): Drive {
  const a = pointOf(from)
  const b = pointOf(to)
  if (a && b && a[0] === b[0] && a[1] === b[1]) return { km: 2, minutes: 8, known: true }
  const km = drivingKm(from, to)
  if (km == null) return { km: null, minutes: UNKNOWN_DRIVE_MIN, known: false }
  return { km, minutes: driveMinutesFor(km, departMin, isHighway(km, from, to)), known: true }
}
