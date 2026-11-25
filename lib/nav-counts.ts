import 'server-only'
import { cache } from 'react'
import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import type { Access } from '@/lib/auth'

/**
 * Action counts for the admin nav badges (CEO + manager), loaded by the (app)
 * layout on every page — so this must stay CHEAP: head-only count queries, all
 * in parallel, one round trip. It deliberately does NOT call getBookingsBoard /
 * runAutoDispatch (those load the whole schedule and run the engine).
 *
 *  bookings  = Dispatch review (paid / confirmed jobs with no inspector)
 *            + Awaiting payment that needs someone (a live 30-minute hard hold,
 *              or a bank transfer waiting to be confirmed)
 *            + Customer updates still to send (open customer_notices)
 *  marketing = today's inquiries that still need their follow-up call
 *
 * Approximations (cheap counts vs. the board's full pass):
 *  - Dispatch review counts every unassigned paid job; the Bookings page runs
 *    automatic dispatch first, which may place some of them on load.
 *  - Follow-up uses the stored outcome only; an inquiry the Marketing page
 *    auto-matches to a booking by phone (not yet marked booked) still counts.
 *
 * Fail-quiet: a failed part hides its badge (null), never breaks the shell.
 */
export interface NavCounts {
  /** null = unknown (a query failed) → no badge. */
  bookings: number | null
  marketing: number | null
}

const UNASSIGNED_STATUSES = ['paid_new', 'time_confirmed', 'inspection_in_progress']
const CALL_CHECK_SOURCES = ['google', 'tiktok', 'meta']
/** Mirrors FOLLOW_UP_GRACE_MIN in lib/marketing-types.ts. */
const FOLLOW_UP_GRACE_MS = 30 * 60_000

const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const dayStartISO = (day: string) => new Date(`${day}T00:00:00+04:00`).toISOString()

const sum = (...parts: (number | null)[]) => (parts.some((p) => p === null) ? null : parts.reduce<number>((a, p) => a + (p ?? 0), 0))

export const getNavCounts = cache(async (access: Access): Promise<NavCounts | null> => {
  if (access === 'inspector') return null
  try {
    return IS_DEMO ? await demoCounts() : await liveCounts()
  } catch {
    return null
  }
})

async function liveCounts(): Promise<NavCounts> {
  const supabase = await createClient()
  const today = dubaiToday()
  const graceISO = new Date(Date.now() - FOLLOW_UP_GRACE_MS).toISOString()
  // Resolve a head count query to its number, or null on any error.
  const count = (q: PromiseLike<{ count: number | null; error: unknown }>) =>
    Promise.resolve(q).then(
      (r) => (r.error ? null : (r.count ?? 0)),
      () => null,
    )
  const head = { count: 'exact' as const, head: true }

  const [review, awaiting, notices, followUp] = await Promise.all([
    // Same window the board loads (a week back onwards).
    count(
      supabase
        .from('bookings')
        .select('id', head)
        .in('booking_status', UNASSIGNED_STATUSES)
        .is('assigned_inspector', null)
        .gte('inspection_date', addDays(today, -7)),
    ),
    count(
      supabase
        .from('bookings')
        .select('id', head)
        // v591: every open payment link waits on staff (pending reserves nothing, so there's no expiry to check).
        .eq('booking_status', 'pending_payment')
        .is('paid_at', null)
        .gte('inspection_date', today),
    ),
    count(supabase.from('customer_notices').select('id', head).is('handled_at', null)),
    count(
      supabase
        .from('marketing_inquiries')
        .select('id', head)
        .gte('received_at', dayStartISO(today))
        .lt('received_at', graceISO)
        .in('source', CALL_CHECK_SOURCES)
        .neq('contact_method', 'call')
        .is('follow_up', null)
        .eq('outcome', 'open'),
    ),
  ])
  return { bookings: sum(review, awaiting, notices), marketing: followUp }
}

async function demoCounts(): Promise<NavCounts> {
  const [{ demoBookingsState }, { demoState }] = await Promise.all([import('./bookings-demo'), import('./marketing-demo')])
  const today = dubaiToday()
  const now = Date.now()
  const s = demoBookingsState()
  const review = s.bookings.filter(
    (b) => UNASSIGNED_STATUSES.includes(b.booking_status) && !b.assigned_inspector && b.inspection_date >= addDays(today, -7),
  ).length
  const awaiting = s.bookings.filter((b) => b.booking_status === 'pending_payment' && !b.paid_at && b.inspection_date >= today).length
  const notices = s.notices.filter((n) => !n.handled_at).length
  const from = dayStartISO(today)
  const graceISO = new Date(now - FOLLOW_UP_GRACE_MS).toISOString()
  const followUp = demoState().inquiries.filter(
    (i) =>
      i.received_at >= from &&
      i.received_at < graceISO &&
      CALL_CHECK_SOURCES.includes(i.source) &&
      i.contact_method !== 'call' &&
      i.follow_up === null &&
      i.outcome === 'open',
  ).length
  return { bookings: review + awaiting + notices, marketing: followUp }
}
