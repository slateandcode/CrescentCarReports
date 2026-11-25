import { createServerClient } from '@supabase/ssr'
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
const fetchWithReadLimit: typeof fetch = async (input, init) => {
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if ((method !== 'GET' && method !== 'HEAD') || !url.includes('/rest/v1/') || init?.signal) return fetch(input, init)
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), READ_ANSWER_MS)
  try {
    return await fetch(input, { ...init, signal: ctl.signal })
  } catch (e) {
    // A TypeError is what postgrest-js retries; an AbortError it would not.
    if (ctl.signal.aborted) throw new TypeError(`Supabase read got no answer in ${READ_ANSWER_MS / 1000} s`)
    throw e
  } finally {
    clearTimeout(timer)
  }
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
