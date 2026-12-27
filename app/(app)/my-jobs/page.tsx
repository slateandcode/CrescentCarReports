import { redirect } from 'next/navigation'
import { inspects, requireUser } from '@/lib/auth'
import { IS_DEMO } from '@/lib/env'
import { asUnpaid, getMyDay, parseDay } from '@/lib/my-day'
import { getJourney } from '@/lib/journeys'
import { dubaiToday } from '@/lib/bookings-data'
import { MyJobsDay } from '@/components/my-jobs/MyJobsDay'

export const metadata = { title: 'My Jobs' }
export const dynamic = 'force-dynamic'

/**
 * My Jobs: the day of whoever is signed in and inspects (inspectors, trainees
 * and the manager) — today, or `?date=YYYY-MM-DD`. The CEO doesn't inspect, so
 * they're sent to Bookings; in preview mode `?as=inspector` shows Khalid's jobs.
 */
export default async function MyJobsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [session, sp] = await Promise.all([requireUser(), searchParams])
  const previewing = IS_DEMO && !inspects(session) && sp.as === 'inspector'
  if (!inspects(session) && !previewing) redirect('/bookings')

  const person = previewing ? { id: 'demo-k', name: 'Khalid Rahman' } : { id: session.id, name: session.profile.full_name }
  const date = parseDay(sp.date) ?? dubaiToday()
  const day = await getMyDay(person.id, { isManager: previewing || session.access === 'manager', date })
  // The journey never takes the day's jobs down with it.
  const journey = await getJourney(person.id, date, day.possible.filter((p) => p.date === date).map(asUnpaid)).catch((e) => (console.error('[journey]', e), null))
  return <MyJobsDay key={date} day={day} journey={journey} person={person} keep={previewing ? 'as=inspector' : ''} />
}
