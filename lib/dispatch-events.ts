import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'

/**
 * The automatic activity log (v414 "Recent automatic events"): what dispatch and
 * the hold engine did without anyone clicking — a paid job auto-assigned, one
 * sent to Dispatch review, a soft hold moved to another inspector (the
 * customer's time kept) or displaced by a paid booking. Payment conflicts the
 * customer page prevented come from customer_notices. Best effort: a log write
 * never blocks dispatch, and before migration 032 there's simply no log.
 * The soft_hold_* kinds are stored names: since v591 they record a pending
 * payment moved to a colleague, and a pending time taken by whoever paid first.
 */

export type DispatchEventKind = 'auto_assigned' | 'review' | 'soft_hold_moved' | 'soft_hold_displaced' | 'payment_prevented'

export interface DispatchEvent {
  id: string
  bookingId: string | null
  kind: DispatchEventKind
  message: string
  createdAt: string
}

type Db = Awaited<ReturnType<typeof createClient>> | ReturnType<typeof createServiceClient>

interface DemoLog {
  __crescentDispatchEvents?: DispatchEvent[]
}
const g = globalThis as unknown as DemoLog
const demoLog = () => (g.__crescentDispatchEvents ??= [])

/** `db` null → the service client (else the caller's session). */
export async function logDispatchEvent(db: Db | null, e: { bookingId: string | null; kind: Exclude<DispatchEventKind, 'payment_prevented'>; message: string }): Promise<void> {
  if (IS_DEMO) {
    demoLog().unshift({ id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, bookingId: e.bookingId, kind: e.kind, message: e.message, createdAt: new Date().toISOString() })
    demoLog().splice(50)
    return
  }
  try {
    const client = db ?? (isServiceConfigured() ? createServiceClient() : await createClient())
    await client.from('dispatch_events').insert({ booking_id: e.bookingId, kind: e.kind, message: e.message })
  } catch {
    // The log is a convenience — never let it break dispatch.
  }
}

/** The latest automatic events (last 7 days), newest first. */
export async function readDispatchEvents(limit = 8): Promise<DispatchEvent[]> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString()
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    const prevented = demoBookingsState()
      .notices.filter((n) => n.kind === 'payment_prevented_no_capacity' || n.kind === 'simultaneous_payment_conflict')
      .map((n) => ({ id: n.id, bookingId: n.booking_id, kind: 'payment_prevented' as const, message: preventedText(n.booking_id), createdAt: n.created_at }))
    return [...demoLog(), ...prevented].filter((e) => e.createdAt >= since).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit)
  }
  const db = isServiceConfigured() ? createServiceClient() : await createClient()
  const [events, notices] = await Promise.all([
    db.from('dispatch_events').select('id, booking_id, kind, message, created_at').gte('created_at', since).order('created_at', { ascending: false }).limit(limit),
    db
      .from('customer_notices')
      .select('id, booking_id, created_at, booking:bookings!booking_id(customer_name)')
      .in('kind', ['payment_prevented_no_capacity', 'simultaneous_payment_conflict'])
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(limit),
  ])
  const out: DispatchEvent[] = []
  for (const r of (events.error ? [] : events.data) as { id: string; booking_id: string | null; kind: DispatchEventKind; message: string; created_at: string }[]) {
    out.push({ id: r.id, bookingId: r.booking_id, kind: r.kind, message: r.message, createdAt: r.created_at })
  }
  for (const r of (notices.error ? [] : notices.data) as unknown as { id: string; booking_id: string; created_at: string; booking: { customer_name: string } | null }[]) {
    out.push({ id: r.id, bookingId: r.booking_id, kind: 'payment_prevented', message: preventedText(r.booking_id, r.booking?.customer_name), createdAt: r.created_at })
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit)
}

function preventedText(bookingId: string, customer?: string | null): string {
  return `Payment conflict prevented — ${customer ? `${customer.split(' ')[0]}’s` : `${bookingId}’s`} card wasn’t charged; the time had gone`
}
