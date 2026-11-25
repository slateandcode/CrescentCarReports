import { ChevronDown } from 'lucide-react'
import type { MyDay, MyJob } from '@/lib/my-day'
import { JobRow, dayLabel, isDone, startsIn } from './JobCard'
import { RouteCard, TodayRouteLink } from './RouteCard'
import { PossibleJobs } from './PossibleJobs'
import { TrainingCard } from './TrainingCard'
import { LIST_PANEL, SectionHead } from './section'

function groupByDay(jobs: MyJob[]): [string, MyJob[]][] {
  const map = new Map<string, MyJob[]>()
  for (const j of jobs) map.set(j.date, [...(map.get(j.date) ?? []), j])
  return [...map.entries()]
}

/**
 * Inspector "My Jobs" (client's page): Possible jobs first (v591 — pending
 * payments drawn on me, every date: not confirmed, never travelled to), then
 * assigned inspections grouped by day, each opened here with Start report —
 * with the day's route (when to leave, drive / wait / home break, from the
 * scheduling engine). The last 14 days fold away below. The next job not yet
 * done is marked in its day, with the only gold Start. With a picked day
 * (?date=, data.day) it shows that day instead: its route and its confirmed
 * jobs (client mockup v388) — Possible jobs still list every date.
 */
export function MyJobs({ data, holder }: { data: MyDay; holder: string }) {
  if (data.day) return <DayView data={data} day={data.day} holder={holder} />
  const { today, tomorrow, nowMinutes } = data
  const days = groupByDay(data.upcoming)
  const title = (d: string) => (d === today ? 'Today' : d === tomorrow ? 'Tomorrow' : dayLabel(d, { weekday: 'long' }))
  const next = data.upcoming.find((j) => !isDone(j)) ?? null
  const nextWhen = next ? (startsIn(next, today, nowMinutes) ?? '') : ''

  const routeOf = (d: string) => data.routes.find((r) => r.date === d)
  const shortDay = (d: string) => (d === today ? 'Today' : d === tomorrow ? 'Tomorrow' : dayLabel(d))
  const longDay = (d: string) => (d === today ? `Today · ${dayLabel(d)}` : d === tomorrow ? `Tomorrow · ${dayLabel(d)}` : dayLabel(d, { weekday: 'long', day: 'numeric', month: 'short' }))

  return (
    <div className="space-y-6">
      <PossibleJobs jobs={data.possible} dayWord={longDay} />
      <TrainingCard jobs={data.training} today={today} dayWord={shortDay} />
      {days.length === 0 && data.training.length === 0 ? (
        <div className="rounded-card-lg border border-dashed border-border px-6 py-12 text-center">
          <h2 className="text-lg font-semibold text-text-primary">No upcoming jobs</h2>
          <p className="mx-auto mt-1 max-w-xs text-sm text-text-secondary">Inspections assigned to you will show up here.</p>
        </div>
      ) : (
        days.map(([day, jobs]) => {
          const left = jobs.filter((j) => !isDone(j)).length
          const route = routeOf(day)
          return (
            <section key={day}>
              <SectionHead
                title={title(day)}
                sub={day === today || day === tomorrow ? dayLabel(day) : dayLabel(day, { day: 'numeric', month: 'short' })}
                right={
                  <>
                    {jobs.length} {jobs.length === 1 ? 'job' : 'jobs'}
                    {day === today && left < jobs.length && ` · ${left} left`}
                  </>
                }
              />
              <div className="overflow-hidden rounded-card-lg border border-border bg-card">
                <ul className="divide-y divide-border">
                  {jobs.map((j) => (
                    <JobRow key={j.id} job={j} today={today} holder={holder} handover={data.handoverLine} next={j.id === next?.id ? nextWhen : null} onMyWay />
                  ))}
                </ul>
                {/* Today's whole-day Maps link stays outside the fold: it's the thing to tap on the way out. */}
                {route && <TodayRouteLink route={route} today={today} nowMinutes={nowMinutes} className="border-t border-border" />}
                {route && (
                  <details className="group border-t border-border">
                    <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-3 px-4 text-[13px] font-semibold text-text-secondary hover:text-text-primary sm:px-5 [&::-webkit-details-marker]:hidden">
                      <span>
                        Route, travel &amp; breaks
                        {route.km ? <span className="ml-2 font-normal tabular-nums">{route.km} km</span> : null}
                      </span>
                      <ChevronDown size={16} className="transition-transform group-open:rotate-180" />
                    </summary>
                    <RouteCard route={route} title={`${title(day)}’s route`} today={today} bare />
                  </details>
                )}
              </div>
            </section>
          )
        })
      )}

      {data.recent.length > 0 && (
        <details className="group overflow-hidden rounded-card-lg border border-border bg-card">
          <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-4 sm:px-5 [&::-webkit-details-marker]:hidden">
            <span className="text-[15px] font-semibold text-text-primary">
              Last 14 days <span className="ml-1 text-[13px] font-normal tabular-nums text-text-secondary">{data.recent.length}</span>
            </span>
            <ChevronDown size={16} className="text-text-secondary transition-transform group-open:rotate-180" />
          </summary>
          <ul className="divide-y divide-border border-t border-border">
            {data.recent.map((j) => (
              <JobRow key={j.id} job={j} today={today} holder={holder} handover={data.handoverLine} />
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

/**
 * One picked day (v388), any day past or future: Possible jobs (every date —
 * not confirmed, never travelled to), then the confirmed jobs — the only work,
 * each with its Start / Continue / View report — then the day's route (when to
 * leave, drives, breaks: the timeline).
 */
function DayView({ data, day, holder }: { data: MyDay; day: NonNullable<MyDay['day']>; holder: string }) {
  const { today, tomorrow, nowMinutes } = data
  const word = day.date === today ? 'Today' : day.date === tomorrow ? 'Tomorrow' : day.date === addDay(today, -1) ? 'Yesterday' : null
  const sub = dayLabel(day.date, { day: 'numeric', month: 'long', year: 'numeric' })
  const left = day.jobs.filter((j) => !isDone(j)).length
  const next = day.date === today ? (day.jobs.find((j) => !isDone(j)) ?? null) : null
  const nextWhen = next ? (startsIn(next, today, nowMinutes) ?? '') : ''
  const shortDay = (d: string) => (d === today ? 'Today' : d === tomorrow ? 'Tomorrow' : dayLabel(d))
  const longDay = (d: string) => (d === today ? `Today · ${dayLabel(d)}` : d === tomorrow ? `Tomorrow · ${dayLabel(d)}` : dayLabel(d, { weekday: 'long', day: 'numeric', month: 'short' }))
  const route = day.route

  return (
    <div className="space-y-6">
      <PossibleJobs jobs={data.possible} dayWord={longDay} />
      <TrainingCard jobs={data.training} today={today} dayWord={shortDay} all />

      <section>
        <SectionHead
          title={word ? `${word}’s jobs` : `Jobs on ${dayLabel(day.date, { weekday: 'long' })}`}
          sub={sub}
          right={
            <>
              {day.jobs.length} confirmed {day.jobs.length === 1 ? 'job' : 'jobs'}
              {day.date === today && day.jobs.length > 0 && left < day.jobs.length && ` · ${left} left`}
            </>
          }
        />
        {day.jobs.length ? (
          <ul className={LIST_PANEL}>
            {day.jobs.map((j) => (
              <JobRow key={j.id} job={j} today={today} holder={holder} handover={data.handoverLine} next={j.id === next?.id ? nextWhen : null} onMyWay />
            ))}
          </ul>
        ) : (
          <p className="rounded-card-lg border border-dashed border-border px-5 py-4 text-sm text-text-secondary">
            No confirmed jobs on {dayLabel(day.date, { weekday: 'short', day: 'numeric', month: 'short' })}.
          </p>
        )}
      </section>

      {route && <RouteCard route={route} title={word ? `${word}’s route` : 'The day’s route'} today={today} nowMinutes={nowMinutes} />}
    </div>
  )
}

/** Shift a YYYY-MM-DD by whole days (UTC maths, no timezone drift). */
function addDay(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
