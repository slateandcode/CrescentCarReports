import { cache } from 'react'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import type { InspectorProfile } from './report-types'

/**
 * What the signed-in person may do (client mockup v456 roles):
 *  - 'ceo'       — Ronit (role admin) and the developer: everything.
 *  - 'manager'   — Khalid: an inspector with is_manager (031). Runs Bookings,
 *                  Cash, Marketing, Operating costs, Alpha and Training review,
 *                  and still does inspections. No Home dashboard, Payroll, P&L
 *                  or Alaan entry.
 *  - 'inspector' — their own work (trainees too: see lib/payroll pay_role).
 */
export type Access = 'ceo' | 'manager' | 'inspector'

export interface SessionUser {
  id: string
  email: string
  /**
   * A developer's or manager's profile comes through with role 'admin', so
   * every admin check in the app applies (migrations 030/031 make is_admin()
   * agree in the database). CEO-only screens check `access` instead.
   */
  profile: InspectorProfile
  access: Access
  developer?: boolean
  /** True for a manager: an inspector who also has the admin console. */
  manager?: boolean
}

/** CEO-level: Home dashboard, Payroll, P&L, Alaan entry, roles. */
export const isCeo = (s: Pick<SessionUser, 'access'> | null | undefined) => s?.access === 'ceo'

/** Does this person do inspections themselves (My Jobs, My salary, own cash)? */
export const inspects = (s: Pick<SessionUser, 'access'> | null | undefined) => s?.access === 'manager' || s?.access === 'inspector'

function sessionFor(id: string, email: string, p: InspectorProfile): SessionUser {
  if (p.role === 'developer') return { id, email, profile: { ...p, role: 'admin' }, access: 'ceo', developer: true }
  if (p.role === 'admin') return { id, email, profile: p, access: 'ceo' }
  if (p.is_manager) return { id, email, profile: { ...p, role: 'admin' }, access: 'manager', manager: true }
  return { id, email, profile: p, access: 'inspector' }
}

/**
 * Resolve the signed-in user + their inspector profile for Server Components.
 * Returns null when signed out or when no profile row exists yet.
 *
 * Wrapped in React `cache()` so the layout, the page, and any nested server
 * component share a SINGLE auth + profile lookup per request instead of each
 * re-querying Supabase — this removes ~2 round-trips on every page load.
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  if (IS_DEMO) {
    const { demoSessionFor } = await import('@/lib/demo')
    const { cookies } = await import('next/headers')
    return demoSessionFor((await cookies()).get('demo_as')?.value)
  }
  const supabase = await createClient()
  // Verify the JWT locally (asymmetric ES256 signing keys + a process-cached
  // JWKS) rather than a network round-trip to the Auth server. getClaims() still
  // refreshes the session via getSession() under the hood, so the cookie stays
  // fresh — we just stop paying a UAE→Mumbai hop to confirm who the user is.
  const { data, error } = await supabase.auth.getClaims()
  const claims = data?.claims as { sub?: string; email?: string } | undefined
  if (error || !claims?.sub) return null
  const userId = claims.sub

  const { data: profile } = await supabase
    .from('inspector_profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle()

  if (!profile) return null
  // A suspended ("kicked") member loses all access — treat them as signed out so
  // every protected page redirects them to /login.
  if ((profile as InspectorProfile).status === 'suspended') return null
  const p = profile as InspectorProfile
  return sessionFor(userId, claims.email ?? p.email, p)
})

export { sessionFor as sessionForProfile }

/** Require a session or redirect to /login. Use at the top of protected pages. */
export async function requireUser(): Promise<SessionUser> {
  const session = await getSessionUser()
  if (!session) redirect('/login')
  return session
}

/** Require an admin-console session (CEO or manager) or redirect to the dashboard. */
export async function requireAdmin(): Promise<SessionUser> {
  const session = await requireUser()
  if (session.profile.role !== 'admin') redirect('/dashboard')
  return session
}

/** Require the CEO (or developer) or redirect to the dashboard. */
export async function requireCeo(): Promise<SessionUser> {
  const session = await requireUser()
  if (session.access !== 'ceo') redirect('/dashboard')
  return session
}
