import Link from 'next/link'
import { redirect } from 'next/navigation'
import { inspects, requireUser } from '@/lib/auth'
import { IS_DEMO } from '@/lib/env'
import { getMyDay, parseDay } from '@/lib/my-day'
import { dubaiToday } from '@/lib/bookings-data'
import { MyJobs } from '@/components/today/MyJobs'
import { StartTrip } from '@/components/today/StartTrip'
import { getTripContext } from '@/lib/trips'
import { MyJobsDate } from '@/components/today/MyJobsDate'
import { PageHeader, BTN_SECONDARY } from '@/components/business/PageHeader'

export const metadata = { title: 'My Jobs' }
export const dynamic = 'force-dynamic'

/**
 * My Jobs — the assigned inspections of whoever is signed in and inspects
 * (inspectors, trainees and the manager). The CEO doesn't inspect, so they're
 * sent to Bookings; in preview mode `?as=inspector` shows Khalid's jobs.
 * `?date=YYYY-MM-DD` shows any one day — past or future — (client mockup
 * v388): that day's confirmed jobs, its route and its holds. Without it, the
 * list of everything upcoming.
 */
export default async function MyJobsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [session, sp] = await Promise.all([requireUser(), searchParams])
  const previewing = IS_DEMO && !inspects(session) && sp.as === 'inspector'
  if (!inspects(session) && !previewing) redirect('/bookings')

  const person = previewing ? { id: 'demo-k', name: 'Khalid Rahman' } : { id: session.id, name: session.profile.full_name }
  const date = parseDay(sp.date)
  const isToday = !date || date === dubaiToday()
  const [data, trip] = await Promise.all([
    getMyDay(person.id, { isManager: previewing || session.access === 'manager', date }),
    // The trip card never takes the page down with it.
    isToday ? getTripContext(session.id).catch((e) => (console.error('[trips]', e), null)) : null,
  ])
  return (
    <div className="space-y-5">
      <PageHeader
        title="My Jobs"
        description="Your assigned inspections and the route to them."
        controls={
          <>
            <MyJobsDate value={date ?? dubaiToday()} picked={Boolean(date)} keep={previewing ? 'as=inspector' : ''} />
            {previewing && (
              <Link href="/bookings" className={BTN_SECONDARY}>
                Back to admin view
              </Link>
            )}
          </>
        }
      />
      {trip && <StartTrip trip={trip} />}
      <MyJobs data={data} holder={person.name} />
    </div>
  )
}
