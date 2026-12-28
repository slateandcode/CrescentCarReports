import { createServerClient } from '@supabase/ssr'
import { cache } from 'react'
import { cookies } from 'next/headers'
import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Server reads get a time limit per attempt. Now and then a connection to Supabase is
 * reset mid-request (ECONNRESET / ERR_SSL_INVALID_SESSION_ID — seen under the CEO
 * Home's burst of ~45 parallel reads), and that reset can take 60 s to arrive: longer
 * than a page may run on Netlify. postgrest-js already retries a failed GET (up to 3
 * times, fresh connection), so a read with no answer in 10 s is failed as a network
 * error and retried. 10 s sits above Supabase's 8 s statement timeout, so a genuinely
 * slow query still reports as itself. Only the wait for the response is limited, not
 * reading its body. Writes (POST/PATCH/DELETE, RPCs) are never cut off: aborting one
 * that already landed would report a failure for a save that happened.
 */
const READ_ANSWER_MS = 10_000
/**
 * At most this many reads in flight at once; the rest wait their turn. Measured
 * 2026-12-28: none of 1,080 reads were reset at 12 or 24 at once, a few at 40, and one in
 * twenty at 90, while a page's reads took about as long either way.
 */
const READS_AT_ONCE = 24
let reading = 0
const queue: (() => void)[] = []
async function takeTurn<T>(run: () => Promise<T>): Promise<T> {
  // A finished read hands its place straight to the next in line.
  if (reading < READS_AT_ONCE) reading++
  else await new Promise<void>((go) => queue.push(go))
  try {
    return await run()
  } finally {
    const next = queue.shift()
    if (next) next()
    else reading--
  }
}

/**
 * A read that's still waiting after this long is asked a second time, on another
 * connection, and the first answer wins: normal reads take 0.2 s, so a dropped
 * connection costs 2.5 s instead of the full limit.
 */
const ASK_AGAIN_MS = 2_500
const timedFetch: typeof fetch = (input, init) =>
  new Promise<Response>((resolve, reject) => {
    const tries: AbortController[] = []
    let failed = 0
    let over = false
    const finish = () => {
      over = true
      clearTimeout(again)
      clearTimeout(limit)
    }
    const ask = () => {
      const ctl = new AbortController()
      tries.push(ctl)
      fetch(input, { ...init, signal: ctl.signal }).then(
        (r) => {
          if (over) return
          finish()
          for (const t of tries) if (t !== ctl) t.abort()
          resolve(r)
        },
        (e) => {
          failed++
          if (over || failed < tries.length) return
          finish()
          reject(e)
        },
      )
    }
    const again = setTimeout(ask, ASK_AGAIN_MS)
    const limit = setTimeout(() => {
      finish()
      for (const t of tries) t.abort()
      // A TypeError is what postgrest-js retries; an AbortError it would not.
      reject(new TypeError(`Supabase read got no answer in ${READ_ANSWER_MS / 1000} s`))
    }, READ_ANSWER_MS)
    ask()
  })

/**
 * Reads already asked for while drawing this page. A page's parts each load what they
 * need, so CEO Home asked the same ~50 questions about 180 times at once, and bursts
 * that size are what get connections reset. React shares repeated fetches by itself,
 * but not ones with a signal, which the limit above adds; so they are shared here.
 * One page render only: in a Server Action or a route React hands out a new map on
 * every call, so nothing is shared there.
 */
type Answer = { status: number; statusText: string; headers: Headers; body: ArrayBuffer }
const readsOfThisRender = cache(() => new Map<string, Promise<Answer>>())

/** Database functions that only read. */
const READ_ONLY_RPC = /\/rpc\/(month_is_closed|cash_pass_book|cash_custody_contacts)\b/

const fetchWithReadLimit: typeof fetch = async (input, init) => {
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!url.includes('/rest/v1/')) return fetch(input, init)
  const reads = readsOfThisRender()
  if (method !== 'GET' && method !== 'HEAD') {
    if (READ_ONLY_RPC.test(url)) return fetch(input, init)
    // Anything read after a write must be asked again.
    reads.clear()
    return fetch(input, init).finally(() => reads.clear())
  }
  if (init?.signal) return fetch(input, init)

  // The headers are part of the question: who is asking, which rows, counted or not.
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  const key = JSON.stringify([method, url, [...headers.entries()]])
  let answer = reads.get(key)
  if (!answer) {
    answer = takeTurn(async () => {
      const r = await timedFetch(input, init)
      return { status: r.status, statusText: r.statusText, headers: r.headers, body: await r.arrayBuffer() }
    })
    reads.set(key, answer)
    // A failed read is retried by postgrest-js: let the retry ask again.
    const forget = () => {
      if (reads.get(key) === answer) reads.delete(key)
    }
    answer.then((a) => a.status >= 400 && forget(), forget)
  }
  const { status, statusText, headers: h, body } = await answer
  return new Response(method === 'HEAD' || status === 204 || status === 304 ? null : body, { status, statusText, headers: h })
}

/**
 * Server-side Supabase client bound to the request cookies. Use this in Server
 * Components, Route Handlers and Server Actions — it respects RLS as the
 * signed-in user. In Next 16 `cookies()` is async.
 */
export async function createClient() {
  const cookieStore = await cookies()

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { fetch: fetchWithReadLimit },
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            )
          } catch {
            // Called from a Server Component where cookies are read-only.
            // Session refresh is handled by the middleware instead — safe to ignore.
          }
        },
      },
    },
  )
}

/** True once the service-role env vars are present. */
export function isServiceConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY,
  )
}

/**
 * Service-role client. Bypasses RLS — SERVER ONLY (invite creation/redemption,
 * profile bootstrap, admin tasks). Never import from a client component.
 */
export function createServiceClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceRoleKey) {
    throw new Error('Supabase service role is not configured.')
  }
  return createSupabaseClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchWithReadLimit },
  })
}
