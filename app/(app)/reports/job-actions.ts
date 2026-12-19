'use server'

import { revalidatePath } from 'next/cache'
import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser } from '@/lib/auth'
import { SOURCE_OPTIONS, type Booking } from '@/lib/booking-types'
import { isB2B } from '@/lib/b2b-accounts'

/**
 * Report-side writes to the job behind a report (the editor's Job card, v456).
 * Inspectors can't UPDATE bookings (RLS), so after checking the caller is the
 * assigned inspector (or an admin) these write through the service role.
 */

interface Result {
  ok: boolean
  error?: string
}

async function loadBooking(id: string): Promise<Booking | null> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('@/lib/bookings-demo')
    return demoBookingsState().bookings.find((b) => b.id === id) ?? null
  }
  const db = isServiceConfigured() ? createServiceClient() : await createClient()
  const { data } = await db.from('bookings').select('*').eq('id', id).maybeSingle()
  return (data as Booking | null) ?? null
}

async function guard(bookingId: string): Promise<{ booking: Booking; admin: boolean } | { error: string }> {
  const session = await getSessionUser()
  if (!session) return { error: 'Sign in again.' }
  const booking = await loadBooking(bookingId)
  if (!booking) return { error: 'Booking not found.' }
  const admin = session.profile.role === 'admin'
  if (!admin && booking.assigned_inspector !== session.id) return { error: 'This job is assigned to someone else.' }
  return { booking, admin }
}

/** v284: "How did the customer find us?" — asked once, for a new customer, on the job. */
export async function saveJobSource(bookingId: string, key: string, detail: string): Promise<Result> {
  const g = await guard(bookingId)
  if ('error' in g) return { ok: false, error: g.error }
  const opt = SOURCE_OPTIONS.find((o) => o.key === key)
  if (!opt) return { ok: false, error: 'Pick where the customer found us.' }
  const d = detail.trim().slice(0, 120)
  if (opt.detail && !d) return { ok: false, error: opt.detail }
  // A source that came with the booking is locked for inspectors (admins may correct it).
  if (g.booking.customer_source && !g.admin) return { ok: false, error: 'The source is already set on this booking.' }
  // B2B (Alpha, Cash & Cars) is the job's type, set when it is booked — not a lead source. Switching
  // into it would drop the revenue (P&L counts B2B through its report brand); out of it, double-count Home.
  if (isB2B(opt.source) || isB2B(g.booking.customer_source)) return { ok: false, error: 'B2B jobs (Alpha, Cash & Cars) are set when the job is booked, not here.' }
  const patch = { customer_source: opt.source, source_attribution: opt.attribution, source_detail: opt.detail ? d : null }

  if (IS_DEMO) {
    const { demoUpdateBooking } = await import('@/lib/bookings-demo')
    demoUpdateBooking(bookingId, patch)
  } else {
    if (!isServiceConfigured() && !g.admin) return { ok: false, error: 'Ask an admin to set the source.' }
    const db = g.admin ? await createClient() : createServiceClient()
    const { error } = await db.from('bookings').update(patch).eq('id', bookingId)
    if (error) return { ok: false, error: /source_attribution|source_detail|schema cache/i.test(error.message) ? 'Apply migration 033 first.' : error.message }
  }
  revalidatePath(`/bookings/${bookingId}`)
  // The report editor's Job card shows the source too — without this its
  // router.refresh() could be served the cached "Not recorded yet".
  revalidatePath('/reports/[id]/edit', 'page')
  return { ok: true }
}
