/** Start trip (client-safe types). The reads and writes are in lib/trips.ts. */

/** Where a trip starts or ends, as the phone names it; the server looks each one up itself. */
export type TripPlaceRef =
  | { kind: 'home' }
  | { kind: 'job'; bookingId: string }
  /** Where the last trip ended, when that was neither home nor a job. */
  | { kind: 'last' }
  | { kind: 'here'; lat: number; lng: number }
  | { kind: 'text'; text: string }

/** A place offered in the From / To lists. */
export interface TripOption {
  ref: TripPlaceRef
  label: string
  sub: string
}

export interface Trip {
  id: string
  /** '9:05 AM' — when it was started. */
  time: string
  from: string
  to: string
  km: number
  /** Google's road distance, or the app's estimate. */
  source: 'maps' | 'estimate' | 'manual'
  /** AED of fuel at this month's rate. */
  aed: number
  /** Google Maps directions to where it ends. */
  mapsUrl: string
}

/** What fuel costs this person per km, and how that was set. */
export interface TripRate {
  perKm: number
  /** Null until the car's km per litre is set. */
  kmPerLitre: number | null
  pricePerLitre: number | null
  carLabel: string | null
  isDefault: boolean
}

export interface TripContext {
  options: TripOption[]
  /** The likely drive now: from where they are to the next job, else home. */
  from: TripPlaceRef | null
  to: TripPlaceRef | null
  trips: Trip[]
}

export interface TripQuote {
  from: string
  to: string
  km: number
  minutes: number
  source: 'maps' | 'estimate'
  aed: number
  litres: number | null
  rate: TripRate
}

export const sameRef = (a: TripPlaceRef | null, b: TripPlaceRef | null) => Boolean(a && b) && JSON.stringify(a) === JSON.stringify(b)
