import { Suspense } from 'react'
import { requireUser } from '@/lib/auth'
import { IS_STAGING } from '@/lib/env'
import { resolveViewer } from '@/lib/training'
import { getNavCounts } from '@/lib/nav-counts'
import { TopBar } from '@/components/layout/TopBar'
import { MobileBottomNav } from '@/components/layout/MobileBottomNav'
import { NavCountsProvider } from '@/components/shell/NavCounts'
import { ConnectionBanner } from '@/components/shell/ConnectionBanner'
import { KeyboardShortcuts } from '@/components/shell/KeyboardShortcuts'
import { NavigationProgress } from '@/components/shell/NavigationProgress'

/**
 * Safe areas once the app runs full-screen (Add to Home Screen: viewport-fit=cover
 * + a black-translucent iOS status bar, app/layout.tsx). Every env() is 0 in a
 * normal browser tab, so this changes nothing there.
 *  - the header (sticky from tablets up) grows by the status-bar height so its row clears it
 *    (light theme paints that strip dark, so the white status text stays legible);
 *  - bars that stick below the 65px header (at the top of the screen on phones,
 *    where the header scrolls away) move down with it;
 *  - landscape notches pad the sides.
 * Bottom bars already pad env(safe-area-inset-bottom) themselves.
 */
const SAFE_AREA_CSS = `
.app-shell{padding-left:env(safe-area-inset-left);padding-right:env(safe-area-inset-right)}
.app-shell>header{padding-top:env(safe-area-inset-top)}
[data-theme="light"] .app-shell>header{background-image:linear-gradient(#0a0a0a,#0a0a0a);background-size:100% env(safe-area-inset-top);background-repeat:no-repeat}
@media (max-width:767px){.app-shell [class~="md:top-[65px]"]{top:env(safe-area-inset-top)}}
@media (min-width:768px){.app-shell [class~="md:top-[65px]"]{top:calc(65px + env(safe-area-inset-top))}}
`

/**
 * Protected shell for every signed-in route. requireUser() resolves the session
 * server-side (the middleware already guards the cookie) and redirects to /login
 * if there's no profile.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireUser()
  const { developer, manager, access } = session
  const admin = access !== 'inspector'
  // One parallel round after the session:
  //  - inspectors: whether they're a trainee — payroll's pay role in force today
  //    (resolveViewer) — for the role line, and (v591) to keep Bookings off their nav;
  //  - admins: the nav's action counts (head-only queries, fail-quiet → null = no badge).
  const [trainee, counts] = await Promise.all([
    access === 'inspector'
      ? resolveViewer(session)
          .then((v) => v.trainee)
          .catch(() => false)
      : false,
    admin ? getNavCounts(access).catch(() => null) : null,
  ])
  const roleLabel = developer ? 'Developer' : manager ? 'Admin' : access === 'ceo' ? 'CEO' : trainee ? 'Trainee' : undefined

  return (
    <NavCountsProvider value={counts}>
      <style href="app-shell-safe-area" precedence="default">
        {SAFE_AREA_CSS}
      </style>
      <div className="app-shell min-h-dvh bg-background">
        {/* Nobody mistakes the test copy for the real one. */}
        {IS_STAGING && (
          <div className="bg-[#7C3AED] px-4 py-1 text-center text-[12px] font-bold tracking-[0.04em] text-white">STAGING · test data only · not the live app</div>
        )}
        {/* v591: inspectors who aren't trainees get Bookings too. */}
        <TopBar profile={session.profile} access={access} roleLabel={roleLabel} bookings={!trainee} />
        <div className="mx-auto max-w-6xl px-4 pb-28 pt-5 sm:px-6 md:pb-10 print:max-w-none print:!p-0">
          {children}
        </div>
        <MobileBottomNav access={access} bookings={!trainee} />
        <ConnectionBanner />
        <Suspense fallback={null}>
          <NavigationProgress />
        </Suspense>
        {admin && <KeyboardShortcuts />}
      </div>
    </NavCountsProvider>
  )
}
