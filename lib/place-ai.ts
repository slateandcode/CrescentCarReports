import 'server-only'
import { AREA_POINTS, areaKey, areaName, haversineKm, knownAreas, regionOf, type LatLng, type Region } from '@/lib/travel'
import { REGION_EMIRATE, groqJson } from '@/lib/booking-ai'
import { sanitizeModelText } from '@/lib/groq'
import type { ResolvedPlace } from '@/lib/place-types'
import { AREA_OUTLINES } from '@/lib/area-outlines'

/**
 * Where is the car? (Bookings → Quick availability, and the inquiry assistant.)
 *
 * The scheduling engine estimates drive times from a table of known areas (lib/travel.ts, lib/uae-areas.ts),
 * so anything else — a landmark, a building, a dealership, a street, Arabic, a
 * typo — used to fall back to a cautious 35-minute guess, and could land in
 * the wrong emirate (which changes the earliest start and the travel fee).
 * resolvePlace turns whatever the coordinator typed or pasted into a place the
 * engine can use, cheapest and most certain first:
 *   1. a Google Maps pin — a link (short links are expanded) or coordinates;
 *   2. one of our known areas;
 *   3. the AI works out what was meant (landmark → its area, Arabic → English,
 *      the emirate) and writes a map search; OpenStreetMap places it, and the
 *      point has to sit in the emirate the AI named;
 *   4. otherwise the AI's nearest known area, or only the emirate (rough
 *      guesses the UI flags, asking for the customer's pin).
 * Never throws. Successful answers are cached per server instance.
 */

const EMIRATE_KEYS = new Set(['dubai', 'sharjah', 'ajman', 'umm al quwain', 'uaq', 'ras al khaimah', 'rak', 'abu dhabi', 'fujairah', 'al ain'])

const CENTRE: Record<Region, LatLng> = {
  dubai: AREA_POINTS.dubai,
  sharjah: AREA_POINTS.sharjah,
  ajman: AREA_POINTS.ajman,
  uaq: AREA_POINTS['umm al quwain'],
  rak: AREA_POINTS['ras al khaimah'],
  abudhabi: AREA_POINTS['abu dhabi'],
  fujairah: AREA_POINTS.fujairah,
  alain: AREA_POINTS['al ain'],
}
/** How far from its emirate's centre a place can plausibly be (the Abu Dhabi emirate is huge). */
const REACH_KM: Record<Region, number> = { dubai: 45, sharjah: 40, ajman: 20, uaq: 35, rak: 55, abudhabi: 170, fujairah: 55, alain: 45 }
const REGION_OF_EMIRATE: Record<string, Region> = Object.fromEntries(Object.entries(REGION_EMIRATE).map(([r, e]) => [e.toLowerCase(), r as Region]))

const inUae = (p: LatLng) => p[0] > 22.4 && p[0] < 26.5 && p[1] > 51 && p[1] < 56.7
const round5 = (n: number) => Math.round(n * 1e5) / 1e5
const clean = (s: string, max = 120) => sanitizeModelText(s).replace(/\s+/g, ' ').trim().slice(0, max)

/** "Arjan" + "Dubai" → "Arjan, Dubai" (unless the name already says the emirate). */
const withEmirate = (name: string, emirate: string) => (name.toLowerCase().includes(emirate.toLowerCase()) ? name : `${name}, ${emirate}`)

/** Is the point inside the ring (lat, lng, lat, lng…)? */
function inRing([lat, lng]: LatLng, r: number[]): boolean {
  let inside = false
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    if (r[i] > lat !== r[j] > lat && lng < ((r[j + 1] - r[i + 1]) * (lat - r[i])) / (r[j] - r[i]) + r[i + 1]) inside = !inside
  }
  return inside
}
const ringSize = (r: number[]) => {
  let s = 0
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) s += (r[j + 1] - r[i + 1]) * (r[j] + r[i])
  return Math.abs(s)
}
/** Smallest first, so Al Quoz Industrial Area 3 wins over a wider area around it. */
const OUTLINES = Object.entries(AREA_OUTLINES)
  .map(([key, rings]) => ({ key, rings, size: rings.reduce((n, r) => n + ringSize(r), 0) }))
  .sort((a, b) => a.size - b.size)

/**
 * The known area the point is in (km 0), else the nearest one (not an emirate
 * centre). An area without a border of its own (JLT) still wins over a wider
 * one drawn around it when its middle point is within a kilometre.
 */
function nearestArea(p: LatLng): { key: string; km: number; inside?: true } | null {
  let best: { key: string; km: number } | null = null
  for (const [k, pt] of Object.entries(AREA_POINTS)) {
    if (EMIRATE_KEYS.has(k)) continue
    const km = haversineKm(p, pt)
    if (!best || km < best.km - 0.01 || (Math.abs(km - best.km) <= 0.01 && k.length > best.key.length)) best = { key: k, km }
  }
  const within = OUTLINES.find((o) => o.rings.some((r) => inRing(p, r)))
  if (within && !(best && best.km <= 1 && !AREA_OUTLINES[best.key])) return { key: within.key, km: 0, inside: true }
  return best ? { key: best.key, km: Math.round(best.km * 10) / 10 } : null
}

function nearestCentre(p: LatLng): Region {
  return (Object.entries(CENTRE) as [Region, LatLng][]).reduce((a, b) => (haversineKm(p, b[1]) < haversineKm(p, a[1]) ? b : a))[0]
}

// ── 1. Google Maps pins ──────────────────────────────────────────────────────

const URL_RE = /https?:\/\/[^\s<>"']+/i
/** Hosts whose links we follow (one redirect each, never the page itself). */
const SHORT_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl', 'g.co'])

/** Coordinates in a Maps URL or plain text ("25.1124, 55.198", "25.1124° N, 55.198° E"). */
export function coordsIn(text: string): LatLng | null {
  let s = text
  try {
    s = decodeURIComponent(text)
  } catch {
    // keep the raw text
  }
  // "25.11,+55.19" — iPhone shares write the space as a plus.
  s = s.replace(/\+/g, ' ')
  const patterns = [
    /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/, // the place's own pin in a /maps/place/ link
    /[?&](?:q|query|ll|destination|daddr|center)=(?:loc:)?\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/,
    /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/, // the map's centre
    /(?:^|[^\d.])(2[2-6]\.\d{3,})\s*°?\s*N?\s*[,\s]\s*(5[1-6]\.\d{3,})\s*°?\s*E?(?![\d.])/,
  ]
  for (const re of patterns) {
    const m = s.match(re)
    if (!m) continue
    const p: LatLng = [Number(m[1]), Number(m[2])]
    if (inUae(p)) return [round5(p[0]), round5(p[1])]
  }
  return null
}

/** A place name inside a Maps URL (/maps/place/Name/… or ?q=Name). */
function placeNameIn(url: string): string | null {
  const m = url.match(/\/maps\/place\/([^/@?]+)/) ?? url.match(/[?&]q=([^&]+)/)
  if (!m) return null
  let n = m[1].replace(/\+/g, ' ')
  try {
    n = decodeURIComponent(n)
  } catch {
    // keep it encoded
  }
  n = clean(n)
  return n && !/^-?\d/.test(n) ? n : null
}

/** A short Maps link → the full URL it points at (reads the redirect; never fetches Google's pages). */
async function expand(url: string): Promise<string | null> {
  let current = url
  for (let hop = 0; hop < 3; hop++) {
    let u: URL
    try {
      u = new URL(current)
    } catch {
      return null
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    if (!SHORT_HOSTS.has(u.hostname)) return current
    if (u.hostname === 'goo.gl' && !u.pathname.startsWith('/maps')) return null
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 4000)
    try {
      const res = await fetch(u.toString(), { redirect: 'manual', signal: controller.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CrescentReports/1.0)' } })
      res.body?.cancel().catch(() => {})
      const loc = res.headers.get('location')
      if (!loc) return null
      current = new URL(loc, u).toString()
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }
  return current
}

/** The exact point a Maps link names, or null when the link only names a place. */
export async function pinFromLink(url: string): Promise<{ lat: number; lng: number } | null> {
  const full = await expand(url)
  const p = full ? coordsIn(full) : null
  return p ? { lat: p[0], lng: p[1] } : null
}

/** A Maps link or coordinates anywhere in a customer's message (for the inquiry assistant). */
export function pinTextIn(message: string): string | null {
  const url = message.match(URL_RE)?.[0]
  if (url && /google\.|goo\.gl|g\.co/i.test(url)) return url
  return coordsIn(message) ? message : null
}

/**
 * A pin outside every area's border is named after one only this close. The
 * table doesn't have them all, so further out the nearest one is often the wrong
 * neighbourhood (a pin in Al Furjan read "Near Jumeirah Lake Towers", 3.8 km
 * away — Ronit, 2026-12-15). The distance is still shown to staff (PlaceLine).
 */
const NAME_PIN_WITHIN_KM = 2

function fromPin(p: LatLng, name: string | null): Omit<ResolvedPlace, 'input'> {
  const near = nearestArea(p)
  const region = near && near.km <= 8 ? regionOf(near.key) : nearestCentre(p)
  const emirate = REGION_EMIRATE[region]
  const label = name ? withEmirate(name, emirate) : near && near.km <= NAME_PIN_WITHIN_KM ? withEmirate(`${near.inside ? '' : 'Near '}${areaName(near.key)}`, emirate) : `Map pin, ${emirate}`
  return { label, emirate, lat: p[0], lng: p[1], how: 'pin', precision: 'exact', near: near ? areaName(near.key) : null, nearKm: near?.km ?? null }
}

// ── 3. The AI reads it, the map finds it ─────────────────────────────────────
//
// The model is good at knowing WHAT a place is (a mall's area, an Arabic or
// misspelt name, which emirate) and poor at WHERE it is: tested on Arjan,
// Damac Hills, Discovery Gardens and Al Warqa its coordinates were 5–25 km
// off. So it only writes the search; OpenStreetMap's geocoder places it.

const PLACE_SYSTEM = `You help a car-inspection team in the UAE find where a car is. A booking coordinator typed a location: an area, a landmark, a mall, a tower, a dealership or showroom, a street, an Arabic name, or something with typos. Work out which place they mean and write map searches for it.

Emirates: Dubai, Sharjah, Ajman, Umm Al Quwain, Ras Al Khaimah, Abu Dhabi, Fujairah, Al Ain (treat Al Ain as its own).
Known areas: ${knownAreas().join(', ')}.

Return ONLY a JSON object:
{"place": string|null (the place's usual English name, e.g. "Arjan", "Mall of the Emirates", "Al Nahda"),
 "emirate": one of the emirates above|null,
 "search": string|null (an OpenStreetMap search in English: the place, then its emirate, e.g. "Arjan, Dubai" or "Mall of the Emirates, Dubai"),
 "broader": string|null (a search for the wider area it is in, in case the first finds nothing, e.g. "Al Barsha, Dubai"),
 "nearest": one of the known areas above|null (the one closest to the place),
 "confidence": "high"|"medium"|"low" (low if you don't know this place)}
Never invent a place. If the text is not a UAE location, return confidence "low" and nulls.`

interface AiRead {
  place: string
  region: Region | null
  searches: string[]
  nearKey: string | null
  sure: boolean
}

function readAi(o: Record<string, unknown>, text: string): AiRead | null {
  const sure = o.confidence === 'high' || o.confidence === 'medium'
  const emirateKey = typeof o.emirate === 'string' ? o.emirate.trim().toLowerCase() : ''
  const nearKey = typeof o.nearest === 'string' ? areaKey(o.nearest) : null
  const searches = [o.search, o.broader].filter((x): x is string => typeof x === 'string').map((x) => clean(x, 160)).filter(Boolean)
  if (!sure && !searches.length) return null
  return {
    place: (typeof o.place === 'string' && clean(o.place)) || clean(text),
    region: REGION_OF_EMIRATE[emirateKey] ?? null,
    searches,
    nearKey: nearKey && !EMIRATE_KEYS.has(nearKey) ? nearKey : null,
    sure,
  }
}

// OpenStreetMap Nominatim: free, no key; its policy asks for at most one
// request a second, an identifying User-Agent and caching — all done here.
const GEO_UA = 'CrescentCarReports/1.0 (booking travel estimates; +https://crescentcarcheck.com)'
/** A map hit: the point, and the emirate the map files it under (null when it doesn't say). */
type Hit = { p: LatLng; region: Region | null }
const geoCache = new Map<string, Hit | null>()
let geoQueue: Promise<unknown> = Promise.resolve()
let geoLast = 0

/** The map's address → our region ("Dubai", "Sharjah Emirate", Al Ain as its own). */
function regionOfAddress(a: Record<string, string> | undefined): Region | null {
  if (!a) return null
  const city = `${a.city ?? ''} ${a.town ?? ''} ${a.county ?? ''}`.toLowerCase()
  const state = `${a.state ?? ''} ${a['ISO3166-2-lvl4'] ?? ''}`.toLowerCase()
  if (/\bal ain\b/.test(city)) return 'alain'
  if (/dubai|ae-du/.test(state)) return 'dubai'
  if (/sharjah|ae-sh/.test(state)) return 'sharjah'
  if (/ajman|ae-aj/.test(state)) return 'ajman'
  if (/umm al|ae-uq/.test(state)) return 'uaq'
  if (/ras al|ae-rk/.test(state)) return 'rak'
  if (/fujairah|ae-fu/.test(state)) return 'fujairah'
  if (/abu dhabi|ae-az/.test(state)) return 'abudhabi'
  return null
}

async function geocode(query: string): Promise<Hit | null> {
  const q = query.trim().slice(0, 200)
  if (!q) return null
  const k = q.toLowerCase()
  if (geoCache.has(k)) return geoCache.get(k) ?? null
  const run = async (): Promise<{ ok: boolean; hit: Hit | null }> => {
    const wait = geoLast + 1100 - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    geoLast = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    try {
      const url = `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q, format: 'jsonv2', limit: '1', countrycodes: 'ae', addressdetails: '1', 'accept-language': 'en' })}`
      const res = await fetch(url, { headers: { 'User-Agent': GEO_UA, Accept: 'application/json' }, signal: controller.signal })
      if (!res.ok) return { ok: false, hit: null }
      const rows = (await res.json()) as { lat?: string; lon?: string; address?: Record<string, string> }[]
      const row = Array.isArray(rows) ? rows[0] : undefined
      const p: LatLng = [Number(row?.lat), Number(row?.lon)]
      return { ok: true, hit: row && inUae(p) ? { p: [round5(p[0]), round5(p[1])], region: regionOfAddress(row.address) } : null }
    } catch {
      return { ok: false, hit: null }
    } finally {
      clearTimeout(timer)
    }
  }
  const task = geoQueue.then(run, run)
  geoQueue = task.catch(() => null)
  const out = await task.catch(() => ({ ok: false, hit: null }))
  // Only a real answer is cached ("not found" included); an outage is retried next time.
  if (out.ok) {
    if (geoCache.size >= CACHE_MAX) geoCache.delete(geoCache.keys().next().value!)
    geoCache.set(k, out.hit)
  }
  return out.hit
}

/** Does the text itself name an emirate (English or Arabic)? Then the AI's emirate is the coordinator's, not a guess. */
const NAMES_EMIRATE = /\b(dubai|sharjah|ajman|umm al quwain|uaq|ras al khaimah|rak|abu dhabi|fujairah|al ain)\b|دبي|الشارقة|شارقة|عجمان|القيوين|الخيمة|أبوظبي|ابوظبي|أبو ظبي|ابو ظبي|الفجيرة|العين/i
/** A search that is nothing but an emirate ("Abu Dhabi, Abu Dhabi") would only find the emirate's centre. */
const onlyEmirateWords = (q: string) =>
  !q.toLowerCase().replace(/\b(dubai|sharjah|ajman|umm al quwain|uaq|ras al khaimah|rak|abu dhabi|fujairah|al ain|uae|united arab emirates|emirate|city)\b/g, '').replace(/[^a-z0-9\u0600-\u06ff]+/g, '')

/** Which emirate a point is in: a known area right next to it decides, else the nearest emirate centre. */
function regionAt(p: LatLng): { region: Region; sure: boolean } {
  const near = nearestArea(p)
  if (near && near.km <= 3) return { region: regionOf(near.key), sure: true }
  return { region: nearestCentre(p), sure: false }
}

/** A place the map found. The label names the nearest known area when it's close — the engine reads that later. */
function fromMap(p: LatLng, name: string, region: Region, how: 'ai' | 'map'): Omit<ResolvedPlace, 'input'> {
  const emirate = REGION_EMIRATE[region]
  const near = nearestArea(p)
  const nearName = near ? areaName(near.key) : null
  const sameEmirate = near && regionOf(near.key) === region
  const nearText = nearName && sameEmirate && (near.inside || near.km >= 0.5) && near.km <= 3 && !name.toLowerCase().includes(nearName.toLowerCase()) ? `, ${near.inside ? '' : 'near '}${nearName}` : ''
  return { label: withEmirate(`${name}${nearText}`, emirate), emirate, lat: p[0], lng: p[1], how, precision: 'close', near: nearName, nearKm: near?.km ?? null }
}

// ── Putting it together ──────────────────────────────────────────────────────

function onlyEmirate(text: string, region: Region = regionOf(text)): Omit<ResolvedPlace, 'input'> {
  const emirate = REGION_EMIRATE[region]
  return { label: withEmirate(clean(text) || emirate, emirate), emirate, lat: null, lng: null, how: 'emirate', precision: 'rough', near: null, nearKm: null }
}

async function resolveUncached(input: string, allowAi: () => Promise<boolean>): Promise<Omit<ResolvedPlace, 'input'>> {
  let text = input
  const url = input.match(URL_RE)?.[0]
  if (url) {
    const full = await expand(url)
    const pin = full ? coordsIn(full) : null
    const name = full ? placeNameIn(full) : null
    const rest = clean(input.replace(url, ' '))
    if (pin) return fromPin(pin, name ?? (rest || null))
    text = [name, rest].filter(Boolean).join(', ')
    if (!text) return onlyEmirate('Dubai')
  }
  const pin = coordsIn(text)
  if (pin) return fromPin(pin, clean(text.replace(/-?\d{1,2}\.\d{3,}\s*°?\s*N?\s*[,\s]\s*-?\d{1,3}\.\d{3,}\s*°?\s*E?/, ' ')) || null)

  const key = areaKey(text)
  if (key && !EMIRATE_KEYS.has(key)) {
    const emirate = REGION_EMIRATE[regionOf(text)]
    const p = AREA_POINTS[key]
    return { label: withEmirate(clean(text), emirate), emirate, lat: p[0], lng: p[1], how: 'area', precision: 'close', near: areaName(key), nearKm: 0 }
  }

  // Just an emirate's name — nothing more to place.
  const bare = text.toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim()
  if (EMIRATE_KEYS.has(bare)) return onlyEmirate(text)

  // The AI reads what was meant; without it (busy, down, no key) the map gets the raw text.
  const ai = (await allowAi()) ? await groqJson(PLACE_SYSTEM, text.slice(0, 300), 700) : null
  const read = ai ? readAi(ai, text) : null
  // When the coordinator named the emirate, the AI's emirate is theirs and the
  // point must be in it. When they didn't, the AI's emirate is only a guess (it
  // put Al Warqa in Abu Dhabi), so the map searches the place's name alone and
  // the point decides the emirate.
  const named = NAMES_EMIRATE.test(text)
  const want = named ? (read?.region ?? null) : null
  // Unnamed: the AI's own search minus its emirate guess first ("Nissan Showroom,
  // Al Ittihad Road" finds that showroom; the bare name finds any Nissan showroom).
  const unguessed = (q: string) => q.split(',').filter((part) => !onlyEmirateWords(part)).join(',').trim()
  const tries = read
    ? named
      ? read.searches
      : [unguessed(read.searches[0] ?? ''), read.place, ...read.searches.slice(1).map(unguessed)]
    : [`${clean(text, 160)}, UAE`]
  const searches = [...new Set(tries.filter((q) => q && !onlyEmirateWords(q)))]
  for (const q of searches) {
    const hit = await geocode(q)
    if (!hit) continue
    // The map says which emirate it filed the place under; failing that, a known area next to it.
    const at = regionAt(hit.p)
    // (Al Ain is a city of the Abu Dhabi emirate — the map may file it under either.)
    const mapped = hit.region ?? (at.sure ? at.region : (want ?? at.region))
    const region = want === 'alain' && mapped === 'abudhabi' ? 'alain' : mapped
    // A same-named place in another emirate isn't the one they meant (nor one far outside it, when the map doesn't say).
    if (want && region !== want) continue
    if (want && !hit.region && !at.sure && haversineKm(hit.p, CENTRE[want]) > REACH_KM[want]) continue
    return fromMap(hit.p, read?.place ?? clean(text), region, read ? 'ai' : 'map')
  }
  // The map doesn't know it: the AI's nearest known area, as a rough guess.
  if (read?.sure && read.nearKey) {
    const region = read.region ?? regionOf(read.nearKey)
    const p = AREA_POINTS[read.nearKey]
    return { label: withEmirate(read.place, REGION_EMIRATE[region]), emirate: REGION_EMIRATE[region], lat: p[0], lng: p[1], how: 'ai', precision: 'rough', near: areaName(read.nearKey), nearKm: null }
  }
  return read ? onlyEmirate(read.place, read.region ?? regionOf(text)) : onlyEmirate(text)
}

const cache = new Map<string, Omit<ResolvedPlace, 'input'>>()
const CACHE_MAX = 500

/**
 * Whatever the coordinator typed → a place the engine can use. `allowAi` is
 * asked only when the AI is actually needed (so a pin or a known area never
 * spends the AI rate limit).
 */
export async function resolvePlace(raw: string, opts: { allowAi?: () => Promise<boolean> } = {}): Promise<ResolvedPlace | null> {
  const input = String(raw ?? '').trim().slice(0, 600)
  if (!input) return null
  const key = input.toLowerCase().replace(/\s+/g, ' ')
  const hit = cache.get(key)
  if (hit) return { ...hit, input }
  const out = await resolveUncached(input, opts.allowAi ?? (async () => true))
  // A rough answer isn't cached: it may only be rough because the AI was busy.
  if (out.precision !== 'rough') {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!)
    cache.set(key, out)
  }
  return { ...out, input }
}
