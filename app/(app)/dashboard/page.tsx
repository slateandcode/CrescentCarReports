import { isCeo, requireUser } from '@/lib/auth'
import { IS_DEMO } from '@/lib/env'
import { getFirstActivityMonth, getHomeOverview, loadPeriod, parsePeriod, withLifetimeMoney, withMissingSpend } from '@/lib/overview'
import { getMissingSpend, getRoutines } from '@/lib/routines-db'
import { getOwed, getTeamCash } from '@/lib/owed'
import { getHomeMoney, withHomeMoney } from '@/lib/pnl'
import { getMyDay } from '@/lib/my-day'
import { OwnerHome } from '@/components/home/OwnerHome'
import { getTripContext } from '@/lib/trips'
import { InspectorToday } from '@/components/today/InspectorToday'

export const metadata = { title: 'Dashboard' }
export const dynamic = 'force-dynamic'

/** The demo inspector previewed with ?as=inspector (Khalid in every demo store). */
const DEMO_INSPECTOR = { id: 'demo-k', name: 'Khalid Rahman' }

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const [session, sp] = await Promise.all([requireUser(), searchParams])
  const { id, profile } = session
  // Preview mode only: ?as=inspector shows an inspector's Today (the demo session is the CEO).
  const previewing = IS_DEMO && isCeo(session) && sp.as === 'inspector'

  // The CEO gets the business overview; everyone who inspects (the manager
  // included) gets "Today".
  if (isCeo(session) && !previewing) {
    const firstName = profile.full_name.split(' ')[0]
    // The period floor, the overview and its money (P&L rules) all load in parallel.
    // With no period in the URL, Home opens on the current month like every other page (Ronit, 2026-12-15; it was Year, v456).
    // The lifetime-value tiles always read all time, whatever the period (all time reuses the period's money).
    const [[period, data], routines, missing, cash, invoices] = await Promise.all([
      loadPeriod(
        sp,
        getFirstActivityMonth(),
        (p) =>
          Promise.all([getHomeOverview(p), getHomeMoney(p), p.kind === 'all' ? null : getHomeMoney(parsePeriod({ period: 'all' }))]).then(([home, money, life]) => {
            const all = life ?? money
            return withLifetimeMoney(withHomeMoney(home, money), { revenue: all.current?.revenue ?? null, netProfit: all.current?.netProfit ?? null, pricedJobs: all.pricedJobs })
          }),
      ),
      getRoutines(session),
      getMissingSpend(),
      getTeamCash(),
      getOwed(),
    ])
    // loadPeriod may hand back data loaded on its unclamped guess (floor 1970-01) — the
    // range the stepper and picker use must be the real one, from the first activity month.
    const home = withMissingSpend({ ...data, period }, missing.map((m) => m.ym))
    // Named only where it matters: the months being looked at.
    const here = missing.filter((m) => (period.start === null || `${m.ym}-01` >= period.start) && `${m.ym}-01` < period.end)
    return <OwnerHome firstName={firstName} who={id} data={home} routines={routines} missing={here} cash={cash} invoices={invoices} />
  }

  const person = previewing ? DEMO_INSPECTOR : { id, name: profile.full_name }
  // The manager (Khalid) follows up with customers on his own holds.
  const [data, trip] = await Promise.all([
    getMyDay(person.id, { isManager: previewing || session.access === 'manager' }),
    // The trip card never takes the page down with it.
    getTripContext(person.id).catch((e) => (console.error('[trips]', e), null)),
  ])
  return (
    <InspectorToday
      firstName={person.name.split(' ')[0]}
      holder={person.name}
      data={data}
      trip={trip}
      jobsHref={previewing ? '/my-jobs?as=inspector' : '/my-jobs'}
    />
  )
}
