'use server'

import { getSessionUser } from '@/lib/auth'
import { allowAiCall } from '@/lib/ai-rate-limit'
import { adviseInquiry, checkInputOf, cleanDraft, dubaiToday, optionsOf, readInquiry } from '@/lib/booking-ai'
import { getInspectorsLite, quickCheck, type AvailabilityView } from '@/lib/bookings-data'
import { hmToMinutes, type BookingJobType } from '@/lib/booking-types'
import type { InquiryAdvice, InquiryDraft, InquiryOption } from '@/lib/booking-ai-types'
import type { Timing } from '@/lib/scheduling'
import { pinTextIn, resolvePlace } from '@/lib/place-ai'
import { pointFor, type ResolvedPlace } from '@/lib/place-types'

/**
 * AI inquiry assistant — two short calls (each well inside a serverless
 * function's time limit): read the message + check the schedule, then advise.
 * Admins only (the CEO and the manager run bookings).
 */

export interface InquiryRead {
  ok: boolean
  error?: string
  draft?: InquiryDraft
  by?: 'ai' | 'rules'
  /** The engine's answer for what the customer asked (null when there's nothing to check yet). */
  result?: AvailabilityView | null
  options?: InquiryOption[]
  /** Where the car is: a Maps pin in the message, a known area, or placed by the AI. */
  place?: ResolvedPlace | null
}

async function gate(): Promise<{ id: string } | { error: string }> {
  const session = await getSessionUser()
  if (!session || session.profile.role !== 'admin') return { error: 'Only the booking team can use the inquiry assistant.' }
  if (!(await allowAiCall(session.id, 'inquiry'))) return { error: 'Too many AI requests — wait a few minutes and try again.' }
  return { id: session.id }
}

/** Where the car is — a Maps link or pin in the message wins over the place the reader picked out. */
async function placeOf(userId: string, message: string, draft: InquiryDraft): Promise<ResolvedPlace | null> {
  const text = pinTextIn(message) ?? draft.location ?? draft.area ?? ''
  return resolvePlace(text, { allowAi: () => allowAiCall(userId, 'place') }).catch(() => null)
}

/**
 * The draft once the place is resolved. `location` stays as the customer said
 * it (the reply quotes it, and the advise step resolves the same text again —
 * a cache hit); only whether we know where it is changes.
 */
const placed = (draft: InquiryDraft, place: ResolvedPlace | null): InquiryDraft => (place ? { ...draft, areaKnown: place.precision !== 'rough' } : draft)

/** The engine's answer for a draft (the same check as Quick availability). */
async function engineCheck(draft: InquiryDraft, place: ResolvedPlace | null): Promise<AvailabilityView> {
  const today = dubaiToday()
  const q = checkInputOf(draft, today)
  const timing: Timing =
    q.timing === 'exact' && q.time
      ? { mode: 'exact', time: hmToMinutes(q.time) }
      : q.timing === 'window' && q.from && q.to
        ? { mode: 'window', from: hmToMinutes(q.from), to: hmToMinutes(q.to) }
        : { mode: q.timing === 'asap' ? 'asap' : 'any' }
  const date = q.date < today ? today : q.date
  const point = pointFor(place)
  return quickCheck({ date, address: place?.label ?? q.address, emirate: place?.emirate ?? q.emirate, lat: point.lat, lng: point.lng, jobType: q.jobType as BookingJobType, timing })
}

/** 1. Read the customer's message and check the schedule for what they asked. */
export async function readInquiryAction(message: string): Promise<InquiryRead> {
  const g = await gate()
  if ('error' in g) return { ok: false, error: g.error }
  const text = String(message ?? '').trim()
  if (text.length < 6) return { ok: false, error: 'Paste the customer’s message first.' }
  const { draft: read, by } = await readInquiry(text)
  const place = await placeOf(g.id, text, read)
  const draft = placed(read, place)
  // Without a place the engine can't judge travel — still check, but say so in the draft.
  const result = await engineCheck(draft, place).catch(() => null)
  return { ok: true, draft, by, result, options: result ? optionsOf(result) : [], place }
}

/** 2. Which feasible time to offer, why, risks and the reply — from the (possibly edited) draft. */
export async function adviseInquiryAction(
  message: string,
  rawDraft: InquiryDraft,
): Promise<{ ok: boolean; error?: string; advice?: InquiryAdvice; result?: AvailabilityView; options?: InquiryOption[]; place?: ResolvedPlace | null }> {
  const g = await gate()
  if ('error' in g) return { ok: false, error: g.error }
  const text = String(message ?? '').slice(0, 2000)
  const cleaned = cleanDraft(rawDraft)
  const place = await placeOf(g.id, text, cleaned)
  const draft = placed(cleaned, place)
  const [result, team] = await Promise.all([engineCheck(draft, place), getInspectorsLite().catch(() => [])])
  const advice = await adviseInquiry(text, draft, result, team.map((t) => t.full_name))
  return { ok: true, advice, result, options: optionsOf(result), place }
}
