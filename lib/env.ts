/**
 * Demo / preview mode.
 *
 * Demo mode skips auth and serves sample reports from memory so the UI is fully
 * browsable without a backend. It FAILS CLOSED: it requires an EXPLICIT opt-in
 * (NEXT_PUBLIC_ENABLE_GUEST_MODE=true) AND a non-production build. Previously it
 * turned on whenever NEXT_PUBLIC_SUPABASE_URL was unset, which meant a cleared or
 * mistyped env var would silently boot PRODUCTION into unauthenticated demo mode
 * — the auth gate in middleware is bypassed when IS_DEMO is true.
 *
 * NEXT_PUBLIC_ vars are inlined at build time, so this resolves correctly on
 * both the server and the client.
 */
/**
 * A deployed CLIENT PREVIEW: its own Netlify site, built from a copy with no
 * keys, serving the demo data in a production build behind a password
 * (lib/preview-gate.ts). Never set on the live app's site.
 */
export const IS_PREVIEW_DEPLOY = process.env.NEXT_PUBLIC_PREVIEW_DEPLOY === 'true'

export const IS_DEMO =
  process.env.NEXT_PUBLIC_ENABLE_GUEST_MODE === 'true' &&
  (process.env.NODE_ENV !== 'production' || IS_PREVIEW_DEPLOY)

// A preview must never carry live credentials: refuse to build or boot if any
// database / payment key reached it (it would otherwise sit next to an
// unauthenticated demo). Server-side only — these names aren't in the browser bundle.
if (
  IS_PREVIEW_DEPLOY &&
  typeof window === 'undefined' &&
  (process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.STRIPE_SECRET_KEY)
) {
  throw new Error('Client preview build refused: a Supabase or Stripe key is set. Previews run on demo data only — remove the keys.')
}

/**
 * STAGING: a full copy of the app on its own Supabase project and Stripe test
 * mode, for trying backend changes before they reach the live database. Set
 * NEXT_PUBLIC_APP_ENV=staging on that site only (never on crescent-car-dashboard).
 */
export const IS_STAGING = process.env.NEXT_PUBLIC_APP_ENV === 'staging'
/** The live Crescent project (Supabase ref). Staging must never point at it. */
export const LIVE_SUPABASE_REF = 'jwslaqufrdoodsxasxnr'

// A staging build that reached the live database, live Stripe or the real payment
// page refuses to build or boot: one wrong env var can't touch real bookings or customers.
if (IS_STAGING && typeof window === 'undefined') {
  const problems = [
    (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').includes(LIVE_SUPABASE_REF) && 'NEXT_PUBLIC_SUPABASE_URL points at the live project',
    (process.env.STRIPE_SECRET_KEY ?? '').startsWith('sk_live') && 'STRIPE_SECRET_KEY is a live key',
    !process.env.NEXT_PUBLIC_PAY_LINK_BASE && 'NEXT_PUBLIC_PAY_LINK_BASE is not set (payment links would go to the real website)',
    (process.env.NEXT_PUBLIC_PAY_LINK_BASE ?? '').includes('crescentcarcheck.com') && 'NEXT_PUBLIC_PAY_LINK_BASE is the real website',
  ].filter(Boolean)
  if (problems.length) throw new Error(`Staging build refused: ${problems.join('; ')}.`)
}

// Fail LOUDLY, not silently, if a production build is missing its Supabase URL
// and isn't a (now non-production-only) demo build. Throwing at module load
// turns a misconfiguration into an obvious build/boot failure instead of an
// unauthenticated app. A normal build with NEXT_PUBLIC_SUPABASE_URL set never
// hits this; local preview opts into demo mode (handled above) so is exempt.
if (
  process.env.NODE_ENV === 'production' &&
  !IS_DEMO &&
  !process.env.NEXT_PUBLIC_SUPABASE_URL
) {
  throw new Error(
    'NEXT_PUBLIC_SUPABASE_URL is not set in a production build. Configure Supabase, ' +
      'or explicitly enable demo mode (NEXT_PUBLIC_ENABLE_GUEST_MODE=true in a non-production build).',
  )
}
