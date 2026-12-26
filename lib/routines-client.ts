import type { RoutineOps } from '@/app/api/routines/route'

type Answer<K extends keyof RoutineOps> = Awaited<ReturnType<RoutineOps[K]>> | { ok: false; error: string }

const OFFLINE = { ok: false as const, error: 'Could not reach the server. Check your connection and try again.' }

async function post<K extends keyof RoutineOps>(op: K, args: Parameters<RoutineOps[K]>): Promise<Answer<K>> {
  try {
    // keepalive: a tick made just before closing the page still arrives.
    const r = await fetch('/api/routines', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op, args }), keepalive: true })
    // Signed out meanwhile: the request was sent on to the login page.
    if (r.redirected) return { ok: false, error: 'Sign in again.' }
    return (await r.json()) as Answer<K>
  } catch {
    return OFFLINE
  }
}

let last: Promise<unknown> = Promise.resolve()
/** Saves one after the other, in the order they were made. */
export function saveRoutineOp<K extends keyof RoutineOps>(op: K, ...args: Parameters<RoutineOps[K]>): Promise<Answer<K>> {
  const next = last.then(() => post(op, args))
  last = next
  return next
}
/** When everything made so far is saved. */
export const allSaved = () => last.then(() => {})

/** Reading doesn't wait for the saves. */
export const loadHomeDetail = (period: string, anchor: string) => post('detail', [period, anchor])
