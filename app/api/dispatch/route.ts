import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { isServiceConfigured } from '@/lib/supabase/server'
import { runAutoDispatch } from '@/lib/schedule-data'

/**
 * Automatic dispatch, triggered by the website right after a link payment is
 * confirmed (v456: "dispatch runs on payment"). Server-to-server: the website
 * sends `x-dispatch-secret: $DISPATCH_WEBHOOK_SECRET`. The app also dispatches
 * whenever Bookings, Home or My Jobs load, so a missed call only delays it.
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function secretOk(given: string | null): boolean {
  const expected = process.env.DISPATCH_WEBHOOK_SECRET
  if (!expected || !given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function POST(req: Request) {
  if (!secretOk(req.headers.get('x-dispatch-secret'))) return NextResponse.json({ ok: false }, { status: 401 })
  if (!isServiceConfigured()) return NextResponse.json({ ok: false, error: 'Service role not configured.' }, { status: 503 })
  try {
    const run = await runAutoDispatch()
    return NextResponse.json({ ok: true, assigned: run.assigned.length, review: run.review.length })
  } catch (err) {
    console.error('[dispatch] run failed', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
