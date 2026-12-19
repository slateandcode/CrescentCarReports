'use server'

import { revalidatePath } from 'next/cache'
import { getSessionUser, inspects } from '@/lib/auth'
import { IS_DEMO } from '@/lib/env'
import { isServiceConfigured } from '@/lib/supabase/server'
import { getTripContext, quoteTripFor, removeTripFor, startTripFor } from '@/lib/trips'
import type { TripContext, TripPlaceRef, TripQuote } from '@/lib/trip-types'

/** Start trip (lib/trips.ts): always the signed-in person's own drives, today. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FAILED = 'Something went wrong. Try again.'

async function me(): Promise<{ id: string } | { error: string }> {
  const session = await getSessionUser()
  if (!session) return { error: 'Sign in again.' }
  if (IS_DEMO || !isServiceConfigured() || !inspects(session)) return { error: 'Only inspectors record trips.' }
  return { id: session.id }
}

const refresh = () => {
  revalidatePath('/my-jobs')
  revalidatePath('/dashboard')
  revalidatePath('/my-salary')
}

export async function quoteTrip(from: TripPlaceRef, to: TripPlaceRef): Promise<{ ok: true; quote: TripQuote } | { ok: false; error: string }> {
  const who = await me()
  if ('error' in who) return { ok: false, error: who.error }
  try {
    return await quoteTripFor(who.id, from, to)
  } catch (e) {
    console.error('[quoteTrip]', e)
    return { ok: false, error: FAILED }
  }
}

/** Replies with the card as it now stands (this trip listed, the next drive suggested): no second trip to the server on a weak signal. */
export async function startTrip(id: string, from: TripPlaceRef, to: TripPlaceRef): Promise<{ ok: true; card: TripContext | null } | { ok: false; error: string }> {
  const who = await me()
  if ('error' in who) return { ok: false, error: who.error }
  if (!UUID.test(String(id))) return { ok: false, error: FAILED }
  try {
    const r = await startTripFor(who.id, id, from, to)
    if (!r.ok) return r
    refresh()
    return { ok: true, card: await getTripContext(who.id).catch(() => null) }
  } catch (e) {
    console.error('[startTrip]', e)
    return { ok: false, error: FAILED }
  }
}

export async function removeTrip(id: string): Promise<{ ok: boolean; error?: string }> {
  const who = await me()
  if ('error' in who) return { ok: false, error: who.error }
  if (!UUID.test(String(id))) return { ok: false, error: FAILED }
  const r = await removeTripFor(who.id, id)
  if (r.ok) refresh()
  return r
}
