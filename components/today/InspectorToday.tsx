import Link from 'next/link'
import { ArrowRight, ChevronRight, ClipboardList, Plus, Wallet } from 'lucide-react'
import type { MyDay, MyJob } from '@/lib/my-day'
import { cn } from '@/lib/utils'
import { JobRow, NextJobCard, dayLabel, isDone } from './JobCard'
import { RouteCard } from './RouteCard'
import { PossibleJobs } from './PossibleJobs'
import { TrainingCard } from './TrainingCard'
import { StartTrip } from './StartTrip'
import type { TripContext } from '@/lib/trip-types'
import { LIST_PANEL, SectionHead } from './section'

const aed = (n: number) => `AED ${Math.round(n).toLocaleString('en-AE')}`

function greeting(nowMinutes: number) {
  if (nowMinutes < 12 * 60) return 'Good morning'
  if (nowMinutes < 17 * 60) return 'Good afternoon'
  return 'Good evening'
}

/**
 * Inspector Home ("Today"): the next job as the hero, the rest of today and
 * tomorrow, drafts still owed, and this month's numbers (cars, commission —
 * a trainee's training instead — cash held). `base` keeps the demo's
 * ?as=inspector on links. A trainee gets no New report: their reports start
 * from the training inspection (/reports/new would dead-end).
 */
export function InspectorToday({ firstName, holder, data, trip = null, jobsHref = '/my-jobs' }: { firstName: string; holder: string; data: MyDay; trip?: TripContext | null; jobsHref?: string }) {
  const { today, tomorrow, nowMinutes } = data
  const todays = data.upcoming.filter((j) => j.date === today)
  const tomorrows = data.upcoming.filter((j) => j.date === tomorrow)
  const later = data.upcoming.filter((j) => j.date > tomorrow)
  const next = data.upcoming.find((j) => !isDone(j)) ?? null
  const restToday = todays.filter((j) => j.id !== next?.id)
  const leftToday = todays.filter((j) => !isDone(j)).length
  const dayWord = (d: string) => (d === today ? 'Today' : d === tomorrow ? 'Tomorrow' : dayLabel(d))
  const route = data.routes.find((r) => r.date === today)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-text-secondary">{dayLabel(today, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-text-primary sm:text-[30px]">
            {greeting(nowMinutes)}, {firstName}
          </h1>
          <p className="mt-0.5 text-sm text-text-secondary">
            {todays.length === 0 ? (
              'No jobs today.'
            ) : leftToday === 0 ? (
              `All ${todays.length} of today’s jobs are done.`
            ) : (
              <>
                <span className="font-semibold tabular-nums text-text-primary">
                  {leftToday} of {todays.length}
                </span>{' '}
                {todays.length === 1 ? 'job' : 'jobs'} left today.
              </>
            )}
          </p>
        </div>
        <div className="flex w-full gap-2 sm:w-auto">
          <Link href={jobsHref} className="btn-secondary flex-1 px-4 sm:flex-none">
            <ClipboardList size={17} />
            My jobs
          </Link>
          {!data.trainee && (
            <Link href="/reports/new" className="btn-secondary flex-1 px-4 sm:flex-none">
              <Plus size={17} />
              New report
            </Link>
          )}
        </div>
      </div>

      {next ? (
        <NextJobCard job={next} today={today} nowMinutes={nowMinutes} holder={holder} handover={data.handoverLine} />
      ) : (
        <section className="rounded-card-lg border border-dashed border-border px-6 py-9 text-center">
          <h2 className="text-lg font-semibold text-text-primary">Nothing scheduled</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-text-secondary">New jobs show up here as soon as they’re assigned to you.</p>
        </section>
      )}

      {trip && <StartTrip trip={trip} />}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <TrainingCard jobs={data.training} today={today} dayWord={dayWord} />
          {restToday.length > 0 && <DayList title="Later today" jobs={restToday} today={today} holder={holder} handover={data.handoverLine} />}
          {route && <RouteCard route={route} title="Today’s route" today={today} nowMinutes={nowMinutes} />}
          <PossibleJobs jobs={data.possible} dayWord={dayWord} />
          <DayList title="Tomorrow" sub={dayLabel(tomorrow)} jobs={tomorrows} today={today} holder={holder} handover={data.handoverLine} empty="Nothing booked for tomorrow yet." />
          {later.length > 0 && (
            <Link
              href={jobsHref}
              className="flex min-h-[48px] items-center justify-between gap-3 rounded-card-lg border border-border px-4 text-sm transition-colors hover:bg-subtle sm:px-5"
            >
              <span className="text-text-secondary">
                <span className="font-semibold tabular-nums text-text-primary">{later.length}</span> more {later.length === 1 ? 'job' : 'jobs'} after tomorrow
              </span>
              <ArrowRight size={16} className="text-text-secondary" />
            </Link>
          )}
        </div>

        <div className="min-w-0 space-y-6">
          <MonthCard data={data} />
          <DraftsCard drafts={data.drafts} />
        </div>
      </div>
    </div>
  )
}

function DayList({
  title,
  sub,
  jobs,
  today,
  holder,
  handover,
  empty,
}: {
  title: string
  sub?: string
  jobs: MyJob[]
  today: string
  holder: string
  handover?: string
  empty?: string
}) {
  return (
    <section>
      <SectionHead title={title} sub={sub} right={`${jobs.length} ${jobs.length === 1 ? 'job' : 'jobs'}`} />
      {jobs.length ? (
        <ul className={LIST_PANEL}>
          {jobs.map((j) => (
            <JobRow key={j.id} job={j} today={today} holder={holder} handover={handover} />
          ))}
        </ul>
      ) : (
        <p className="rounded-card-lg border border-dashed border-border px-5 py-4 text-sm text-text-secondary">{empty}</p>
      )}
    </section>
  )
}

/** A trainee's training line: how closely their reports matched the customer reports (↔ Compare). */
function trainingSub(t: NonNullable<MyDay['month']['training']>): string {
  return t.agreement == null ? 'Compare your reports in Reports' : `${Math.round(t.agreement * 100)}% agreement with the customer reports`
}

/** The month in one panel: rows split by dividers, the money ones linking through. */
function MonthCard({ data }: { data: MyDay }) {
  const m = data.month
  const rows: { label: string; value: string; sub?: string; href?: string; tone?: string }[] = [
    { label: 'Cars inspected', value: m.cars.toLocaleString('en-AE') },
    // A trainee earns no commission while training: show their training instead.
    m.training
      ? {
          label: 'Paired inspections',
          value: m.training.paired.toLocaleString('en-AE'),
          sub: trainingSub(m.training),
          // The Training page is gone (v591): trainee reports and ↔ Compare live in Reports.
          href: '/reports?role=trainee',
        }
      : {
          label: 'Commission so far',
          value: m.commission == null ? '–' : aed(m.commission),
          sub: m.commission == null ? 'Pay settings not set up yet' : `${aed(m.rate ?? 0)} per car you led`,
          href: '/my-salary',
        },
    {
      label: 'Cash I’m holding',
      value: aed(m.cashHeld),
      sub: m.cashHeldJobs ? `${m.cashHeldJobs} ${m.cashHeldJobs === 1 ? 'job' : 'jobs'} to hand over` : 'Nothing to hand over',
      href: '/cash',
      // Cash still to hand over is the one figure here that asks for something.
      tone: m.cashHeldJobs ? 'text-attention' : undefined,
    },
  ]
  return (
    <section>
      <SectionHead title={`${m.label} so far`} />
      <div className="overflow-hidden rounded-card-lg border border-border bg-card">
        <dl className="divide-y divide-border">
          {rows.map((r) => {
            const body = (
              <>
                <div className="min-w-0">
                  <dt className="text-[13.5px] font-medium text-text-primary">{r.label}</dt>
                  {r.sub && <p className={cn('truncate text-[12px]', r.tone ?? 'text-text-secondary')}>{r.sub}</p>}
                </div>
                <dd className="ml-auto shrink-0 text-lg font-semibold tabular-nums text-text-primary">{r.value}</dd>
                {r.href && <ChevronRight size={16} className="-mr-1 shrink-0 text-text-muted" aria-hidden />}
              </>
            )
            return r.href ? (
              <Link key={r.label} href={r.href} className="flex min-h-[60px] items-center gap-3 px-4 py-3 transition-colors hover:bg-subtle sm:px-5">
                {body}
              </Link>
            ) : (
              <div key={r.label} className="flex min-h-[60px] items-center gap-3 px-4 py-3 sm:px-5">
                {body}
              </div>
            )
          })}
        </dl>
        <Link href="/cash" className="flex min-h-[44px] items-center gap-1.5 border-t border-border px-4 text-[13px] font-semibold text-accent hover:bg-subtle sm:px-5">
          <Wallet size={14} /> My cash
        </Link>
      </div>
    </section>
  )
}

function DraftsCard({ drafts }: { drafts: MyDay['drafts'] }) {
  return (
    <section>
      <SectionHead title="Drafts to finish" right={drafts.length} />
      {drafts.length ? (
        <div className="overflow-hidden rounded-card-lg border border-border bg-card">
          <ul className="divide-y divide-border">
            {drafts.slice(0, 6).map((d) => {
              const stale = d.ageHours >= 24
              return (
                <li key={d.id}>
                  <Link href={`/reports/${d.id}/edit`} className="flex min-h-[56px] items-center gap-3 px-4 py-2.5 transition-colors hover:bg-subtle sm:px-5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-medium text-text-primary">{d.car}</p>
                      <p className="font-mono text-[12px] text-text-secondary">{d.reference}</p>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 rounded-tag px-2 py-0.5 text-[12px] font-semibold tabular-nums',
                        stale ? 'bg-fail-muted text-fail' : 'bg-subtle text-text-secondary',
                      )}
                    >
                      {d.ageHours < 1 ? 'just now' : d.ageHours < 24 ? `${d.ageHours}h ago` : `${Math.floor(d.ageHours / 24)}d ago`}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
          {drafts.length > 6 && (
            <Link href="/reports?status=draft" className="flex min-h-[44px] items-center border-t border-border px-4 text-[13px] font-semibold text-accent hover:bg-subtle sm:px-5">
              See all {drafts.length} drafts
            </Link>
          )}
        </div>
      ) : (
        <p className="rounded-card-lg border border-dashed border-border px-5 py-4 text-sm text-text-secondary">No drafts — you’re all caught up.</p>
      )}
    </section>
  )
}
