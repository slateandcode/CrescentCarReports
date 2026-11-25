import type { SessionUser } from '@/lib/auth'
import { resolveViewer } from '@/lib/training'

/**
 * Who may use the Bookings page, and how (v591):
 *  - 'manager'     CEO and Admin (Khalid): everything — drag jobs between
 *                  inspectors, right-click / ⋯ menu, transfers, dispatch.
 *  - 'coordinator' an inspector who isn't a trainee: Quick availability,
 *                  manual bookings and cancelling pending payments; the team
 *                  schedule is read-only (no drag, no menu, no reassigning).
 *  - null          a trainee (payroll pay role 'trainee' today): no Bookings.
 */
export type BookingsRole = 'manager' | 'coordinator'

export async function bookingsRole(session: Pick<SessionUser, 'id' | 'profile'>): Promise<BookingsRole | null> {
  if (session.profile.role === 'admin') return 'manager'
  const viewer = await resolveViewer(session).catch(() => null)
  return viewer && !viewer.trainee ? 'coordinator' : null
}
