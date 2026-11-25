/**
 * Where an inspection is, as the booking check understood it (client-safe).
 * Built by resolvePlace (lib/place-ai.ts) from whatever the coordinator typed
 * or pasted: a Google Maps pin or link, one of our known areas, or — for
 * anything else (a landmark, building, dealership, Arabic, a typo) — the AI
 * reading it and OpenStreetMap placing it.
 */
export interface ResolvedPlace {
  /** The text it was resolved from — the UI drops the place once the field changes. */
  input: string
  /** The name the engine and the booking use: "Arjan, Dubai". */
  label: string
  /** One of EMIRATES. */
  emirate: string
  lat: number | null
  lng: number | null
  /** pin = a map pin or link · area = one of our known areas · ai = the AI read it, the map placed it · map = the map placed it alone (AI unavailable) · emirate = only the emirate is known. */
  how: 'pin' | 'area' | 'ai' | 'map' | 'emirate'
  /** exact = a map pin; close = within a couple of km; rough = only roughly (travel is a guess until you get the pin). */
  precision: 'exact' | 'close' | 'rough'
  /** The nearest of our known areas and how far ("Dubai Hills", 3.2) — context for the coordinator. */
  near: string | null
  nearKm: number | null
}

/**
 * The pin to save on a booking: only a real map pin. The inspector navigates
 * to a booking's pin, and the customer is asked for one when none is saved —
 * an estimate (a known area, the AI) must never pass for it.
 */
export function pinOf(p: ResolvedPlace | null | undefined): { lat: number; lng: number } | null {
  if (!p || p.lat == null || p.lng == null || p.precision !== 'exact') return null
  return { lat: p.lat, lng: p.lng }
}

/** The coordinates the engine estimates travel from (any placed point, rough included). */
export function pointFor(p: ResolvedPlace | null | undefined): { lat: number | null; lng: number | null } {
  return p && p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : { lat: null, lng: null }
}
