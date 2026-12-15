import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { IS_DEMO, IS_PREVIEW_DEPLOY } from '@/lib/env'
import { PREVIEW_ACCESS_PATH, PREVIEW_COOKIE, previewUnlocked } from '@/lib/preview-gate'

/**
 * Routes that never require a session. `/api/dispatch` is called server-to-
 * server by the website's payment webhook and checks its own shared secret.
 */
const PUBLIC_PREFIXES = ['/login', '/invite', '/forgot-password', '/auth', '/api/dispatch']

/** Inactivity window — a session idle longer than this is force-logged-out. */
const INACTIVITY_LIMIT_MS = 14 * 24 * 60 * 60 * 1000 // 14 days
/** Auth-cookie lifetime, re-stamped on every authenticated request → a sliding
 *  14-day "remember me" window that matches INACTIVITY_LIMIT_MS. */
const AUTH_COOKIE_MAX_AGE_S = 14 * 24 * 60 * 60 // 14 days, in seconds

/** Cookie that timestamps the last status/activity DB check. */
const HEARTBEAT_COOKIE = 'ccr_session_hb'
/** Only re-read the profile for the inactivity/suspension check this often. */
const HEARTBEAT_INTERVAL_MS = 10 * 60 * 1000 // 10 minutes

/**
 * When this session was signed in (ms), from the token's `amr` claim — it keeps
 * the original sign-in time across token refreshes. 0 when the claim is missing.
 */
function signedInAt(amr: unknown): number {
  if (!Array.isArray(amr)) return 0
  const times = amr.map((m) => Number((m as { timestamp?: unknown } | null)?.timestamp)).filter(Number.isFinite)
  return times.length ? Math.max(...times) * 1000 : 0
}

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'))
}

/**
 * Routes that must answer a signed-out request with a STATUS CODE, not an HTML
 * redirect, because a machine reads the response.
 *
 * `/reports/:id/pdf` is probed by PrintButton with `fetch(..., { redirect:
 * 'manual' })` to check the server can serve the file before navigating to it.
 * A 302 to /login is indistinguishable there from the 302 to the signed Supabase
 * URL — both surface as an opaque redirect with status 0 — so an expired session
 * read as SUCCESS and the inspector was navigated onto the login page instead of
 * getting a PDF or the print fallback. Answering 401 lets the probe tell the two
 * apart and send them to sign in properly.
 */
function isStatusCodePath(pathname: string): boolean {
  return /^\/reports\/[^/]+\/pdf$/.test(pathname)
}

/**
 * 401 that CARRIES the cookies Supabase wrote onto `response` — same pitfall
 * redirectWithCookies guards against (a bare response drops a rotated session or
 * sign-out's cleared cookies).
 */
function unauthorizedWithCookies(message: string, response: NextResponse): NextResponse {
  const res = new NextResponse(message, {
    status: 401,
    headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' },
  })
  for (const cookie of response.cookies.getAll()) {
    res.cookies.set(cookie.name, cookie.value, cookie)
  }
  return res
}

/**
 * Build a redirect that CARRIES the cookies Supabase wrote onto `response`
 * (a refreshed/rotated session, or sign-out's cleared cookies). A bare
 * NextResponse.redirect drops them — the documented @supabase/ssr middleware
 * pitfall — which can silently log the user out on the next request.
 */
function redirectWithCookies(url: URL, response: NextResponse): NextResponse {
  const redirectRes = NextResponse.redirect(url)
  for (const cookie of response.cookies.getAll()) {
    redirectRes.cookies.set(cookie.name, cookie.value, cookie)
  }
  return redirectRes
}

/**
 * "Remember me": re-emit the Supabase auth cookies as SERVER-set (HTTP
 * Set-Cookie) with a fresh 14-day max-age on every authenticated request.
 *
 * The Supabase BROWSER client writes these cookies via document.cookie (on
 * sign-in and client-side token refresh). Safari's ITP caps script-written
 * cookies to 7 days regardless of their max-age, which silently logged users
 * out ~a week after signing in. Cookies written server-side are exempt from that
 * cap, so re-stamping them here keeps the session alive — and because it runs on
 * every request, the 14-day window slides with activity.
 *
 * Skips any cookie Supabase already refreshed onto this response (so a freshly
 * rotated token isn't clobbered with the stale request value). httpOnly stays
 * false to match the @supabase/ssr default so the browser client can still read
 * them.
 */
function rememberAuthCookies(request: NextRequest, response: NextResponse) {
  const alreadySet = new Set(response.cookies.getAll().map((c) => c.name))
  for (const cookie of request.cookies.getAll()) {
    if (
      cookie.name.startsWith('sb-') &&
      cookie.name.includes('-auth-token') &&
      !alreadySet.has(cookie.name)
    ) {
      response.cookies.set(cookie.name, cookie.value, {
        httpOnly: false,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: AUTH_COOKIE_MAX_AGE_S,
      })
    }
  }
}

/**
 * Runs on every app request. It:
 *   1. refreshes the Supabase session cookie,
 *   2. protects all non-public routes (redirect to /login when signed out),
 *   3. enforces the 14-day inactivity rule using last_activity_at (or the sign-in, if later),
 *   4. lazily bumps last_activity_at (at most once/hour) for active users.
 */
export async function updateSession(request: NextRequest) {
  // Demo / preview mode: no Supabase, no auth — let every route render.
  if (IS_DEMO) {
    const { pathname } = request.nextUrl
    // A deployed client preview is password-protected instead (lib/preview-gate.ts).
    if (IS_PREVIEW_DEPLOY && pathname !== PREVIEW_ACCESS_PATH && !(await previewUnlocked(request.cookies.get(PREVIEW_COOKIE)?.value))) {
      const url = request.nextUrl.clone()
      url.pathname = PREVIEW_ACCESS_PATH
      url.search = `?next=${encodeURIComponent(pathname + request.nextUrl.search)}`
      return NextResponse.redirect(url)
    }
    if (pathname === '/' || pathname === '/login') {
      const url = request.nextUrl.clone()
      url.pathname = '/dashboard'
      url.search = ''
      return NextResponse.redirect(url)
    }
    return NextResponse.next({ request })
  }

  // Server-side PDF render surface: headless Chrome loads /render/:id?pdf=TOKEN
  // with no cookie. The route 404s unless the signed token is valid, so skip all
  // session work here (and don't redirect to login).
  if (request.nextUrl.pathname.startsWith('/render/')) {
    return NextResponse.next({ request })
  }

  let response = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          )
        },
      },
    },
  )

  // Verify the JWT locally (asymmetric ES256 signing keys + a process-cached
  // JWKS) instead of a network round-trip to the Auth server on every request.
  // getClaims() still refreshes the session via getSession() under the hood, so
  // the cookie stays fresh exactly like getUser() did.
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as { sub?: string; amr?: unknown } | undefined
  const userId = claims?.sub

  const { pathname } = request.nextUrl
  const onPublic = isPublicPath(pathname)

  // Signed out + private route → bounce to login (preserve intended path).
  if (!userId && !onPublic) {
    if (isStatusCodePath(pathname)) {
      return unauthorizedWithCookies('Your session has expired. Please sign in again.', response)
    }
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('redirect', pathname)
    return redirectWithCookies(url, response)
  }

  // The inactivity/suspension DB work below is throttled to once per
  // HEARTBEAT_INTERVAL_MS per session via the heartbeat cookie, so prefetches
  // don't add real load. (Next 16 strips the next-router-prefetch Flight header
  // before proxy runs, so a header-based prefetch skip can't work here anyway.)
  if (userId) {
    const now = Date.now()
    // Throttle the inactivity/suspension profile read: at most once per
    // HEARTBEAT_INTERVAL_MS per session, not on every navigation. A suspension
    // therefore takes effect within that window (fine for this app); the 14-day
    // inactivity rule is unaffected by the coarser granularity.
    const hbLast = Number.parseInt(request.cookies.get(HEARTBEAT_COOKIE)?.value ?? '', 10)
    const dueForCheck = !Number.isFinite(hbLast) || now - hbLast > HEARTBEAT_INTERVAL_MS

    if (dueForCheck) {
      // Enforce inactivity + keep last_activity_at fresh.
      const { data: profile } = await supabase
        .from('inspector_profiles')
        .select('last_activity_at, status')
        .eq('id', userId)
        .maybeSingle()

      const last = profile?.last_activity_at ? new Date(profile.last_activity_at).getTime() : null
      // Signing in IS activity. last_activity_at is only written further down, so
      // without this someone back after 14 days signed in and was thrown straight
      // out again, every time, until the column was reset by hand.
      const lastSeen = last === null ? null : Math.max(last, signedInAt(claims?.amr))
      const inactive = lastSeen !== null && now - lastSeen > INACTIVITY_LIMIT_MS
      const suspended = profile?.status === 'suspended'

      if ((inactive || suspended) && !onPublic) {
        await supabase.auth.signOut()
        if (isStatusCodePath(pathname)) {
          return unauthorizedWithCookies(
            suspended
              ? 'Your account is currently suspended. Contact an administrator.'
              : 'You were signed out after 14 days of inactivity. Please sign in again.',
            response,
          )
        }
        const url = request.nextUrl.clone()
        url.pathname = '/login'
        url.searchParams.set('reason', suspended ? 'suspended' : 'inactive')
        return redirectWithCookies(url, response)
      }

      // Bump activity at most once per hour to avoid a write on every check.
      if (!last || now - last > 60 * 60 * 1000) {
        await supabase
          .from('inspector_profiles')
          .update({ last_activity_at: new Date(now).toISOString() })
          .eq('id', userId)
      }

      // Stamp the heartbeat so checks within the window skip the DB entirely.
      response.cookies.set(HEARTBEAT_COOKIE, String(now), {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: 30 * 24 * 60 * 60,
      })
    }

    // Already authenticated but sitting on an auth page → send to dashboard.
    if (pathname === '/login' || pathname === '/') {
      rememberAuthCookies(request, response)
      const url = request.nextUrl.clone()
      url.pathname = '/dashboard'
      url.search = ''
      return redirectWithCookies(url, response)
    }
  }

  // Keep the signed-in session alive past Safari's 7-day script-cookie cap.
  if (userId) rememberAuthCookies(request, response)
  return response
}
