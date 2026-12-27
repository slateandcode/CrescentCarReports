/** Today's journey (My Jobs): the shapes and rules the page and the server share. Reads and writes: lib/journeys.ts. */
import type { LegType } from './travel-legs-types'

/** The stops an inspector can add, in the order they are offered. */
export const STOP_TYPES = ['fuel', 'meal', 'prayer', 'waiting', 'home', 'other'] as const satisfies readonly LegType[]
export type StopType = (typeof STOP_TYPES)[number]

/** An unpaid booking drawn on this person's day (lib/my-day.ts). */
export interface UnpaidJob {
  id: string
  slot: string
  car: string
  label: string
  lat: number | null
  lng: number | null
}

export interface JourneyPoint {
  kind: 'home' | 'job' | 'pending' | 'stop'
  /** Booking id, stop id, or 'start' / 'end'. */
  id: string
  title: string
  sub: string
}
export interface JourneyLeg {
  /** Google Maps km (the app's own estimate without it); null when a place can't be found. */
  km: number | null
  /** Where a stop added on this arrow goes. */
  after: number
  pos: number
  /** To or from an unpaid booking. */
  pending: boolean
}
export type JourneyStatus = 'ok' | 'waiting' | 'approved' | 'rejected'

export interface Journey {
  date: string
  points: JourneyPoint[]
  /** legs[i] joins points[i] to points[i + 1]. */
  legs: JourneyLeg[]
  startKm: number | null
  endKm: number | null
  reason: string
  /** Km of every leg together, and how far over it still needs no reason. */
  estimate: number
  limitPct: number
  /** Unpaid bookings still in the journey: it can't be sent until each is paid or skipped. */
  unpaid: { id: string; time: string }[]
  /** Unpaid bookings taken out of it. */
  skipped: { id: string; time: string; car: string }[]
  homeMissing: boolean
  sent: JourneyStatus | null
}

export const MAX_REASON = 500
/** Estimate + pct, to one decimal, rounded the way the database does. */
export const limitOf = (estimate: number, pct: number) => Math.round((Math.round(estimate * 10) * (100 + pct)) / 100) / 10

/** What the two readings say against the estimate. Null while one is missing. */
export function compareReadings(j: Pick<Journey, 'estimate' | 'limitPct'>, start: number | null, end: number | null): { driven: number; lower: boolean; over: boolean } | null {
  if (start === null || end === null) return null
  const driven = end - start
  return { driven, lower: driven < 0, over: driven > limitOf(j.estimate, j.limitPct) }
}

/** Why the journey can't be sent yet; null when it can. The server checks the same. */
export function sendProblem(j: Pick<Journey, 'estimate' | 'limitPct' | 'unpaid' | 'homeMissing'>, start: number | null, end: number | null, reason: string): string | null {
  const c = compareReadings(j, start, end)
  if (!c) return 'Enter the morning and evening odometer readings.'
  if (c.lower) return 'Check the odometer readings.'
  if (j.unpaid.length) return `The ${j.unpaid[0].time} job is still not paid. Skip it before sending.`
  if (j.homeMissing) return 'Your home isn’t set, so the route can’t be measured. Ask an admin to add it.'
  if (c.over && !reason.trim()) return 'Please explain why it is higher.'
  return null
}

// ── Saving (lib/journey-client.ts → app/api/journey → lib/journeys.ts) ───────

export type JourneyAnswer = { ok: true; journey: Journey | null } | { ok: false; error: string; journey?: Journey | null }
export interface Readings {
  start: number | null
  end: number | null
  reason: string
}
export type JourneyOp =
  | ({ op: 'readings' } & Readings)
  | ({ op: 'send' } & Readings)
  | { op: 'skip'; booking: string; skip: boolean }
  | { op: 'remove'; id: string }
  | { op: 'add'; id: string; type: StopType; after: number; pos: number; here: { lat: number; lng: number } | null; text: string }
