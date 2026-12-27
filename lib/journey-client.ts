import type { JourneyAnswer, JourneyOp } from '@/lib/journey-types'

let last: Promise<unknown> = Promise.resolve()

/** Saves one after the other, in the order they were made. `offline`: it may never have arrived, so it is safe to send again. */
export function saveJourney(date: string, op: JourneyOp): Promise<JourneyAnswer & { offline?: boolean }> {
  const next = last.then(async (): Promise<JourneyAnswer & { offline?: boolean }> => {
    try {
      // keepalive: a reading typed just before closing the page still arrives.
      const r = await fetch('/api/journey', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ date, ...op }), keepalive: true })
      // Signed out meanwhile: the request was sent on to the login page.
      if (r.redirected) return { ok: false, error: 'Sign in again.' }
      return { ...((await r.json()) as JourneyAnswer), offline: r.status >= 500 }
    } catch {
      return { ok: false, offline: true, error: 'Could not reach the server. Check your connection and try again.' }
    }
  })
  last = next
  return next
}
