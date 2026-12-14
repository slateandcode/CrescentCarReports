import Link from 'next/link'
import { ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { TeamScheduleData } from '@/lib/bookings-data'
import { POLICY, addDays } from '@/lib/scheduling'
import { ScheduleDateJump } from './ScheduleDateJump'
import { TravelHomeLogic } from './LogicExplainers'
import { ScheduleLanes } from './ScheduleLanes'
import { laneOrder } from './laneTones'
import { GHOST_BTN, LOGIC_BTN } from './v591Styles'

/**
 * Team schedule (v456): a day strip, then every inspector's day side by side on
 * one proportional timeline (ScheduleLanes) — confirmed jobs, pending payments
 * (dashed, never travelled to; v591 First Paid Wins drawn as one split card),
 * and the drive / wait-nearby / home-break between jobs from the scheduling
 * engine, so the admin timetable, dispatch and My Jobs all tell the same story.
 * `manager` (CEO / Admin) adds the v591 tools: drag a job to another inspector
 * or time, and the right-click · long-press · ⋯ menu.
 */
export function TeamSchedule({
  data,
  today,
  inspector = null,
  keep = {},
  manager = true,
}: {
  data: TeamScheduleData
  today: string
  inspector?: string | null
  /** The All bookings filters (status / from / to) — moving the schedule keeps them. */
  keep?: Record<string, string | undefined>
  /** CEO / Admin: drag, menu and links; an inspector sees the picture only. */
  manager?: boolean
}) {
  const { date, team, loads, monthJobs, monthLabel, info, waiting } = data
  // v456: one inspector at a time ("View schedule" from a team member), or everyone.
  const focus = inspector && data.plans.some((p) => p.crew.id === inspector) ? inspector : null
  // Whoever is off goes last, in a slim column — on a phone the working day stays on screen.
  const plans = (focus ? data.plans.filter((p) => p.crew.id === focus) : data.plans).slice().sort((a, b) => Number(a.dayOff) - Number(b.dayOff))
  const kept = Object.entries(keep)
    .filter(([, v]) => v)
    .map(([k, v]) => `&${encodeURIComponent(k)}=${encodeURIComponent(v!)}`)
    .join('')
  const q = (d: string, who: string | null = focus) => `/bookings?date=${d}${who ? `&inspector=${encodeURIComponent(who)}` : ''}${kept}#schedule`
  const href = (d: string) => q(d)
  const strip = Array.from({ length: 9 }, (_, i) => addDays(date, i - 4))
  const title = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  // Real jobs: a trainee's shadowing slot ("…#training") is the same job, not another one.
  const assigned = plans.reduce((n, p) => n + p.blocks.filter((b) => b.kind === 'job' && !b.item?.id.includes('#')).length, 0)
  const warnings = plans.flatMap((p) => p.warnings.map((w) => `${p.crew.name}: ${w}`))

  const tones = laneOrder(data.plans.map((p) => p.crew))
  const offToday = plans.filter((p) => p.dayOff).length

  return (
    <section id="schedule" className="scroll-mt-32 pt-2">
      {/* v591 header: title, line and home rule on the left; the day wheel, calendar and travel-home logic on the right. */}
      <div className="grid gap-x-[18px] gap-y-3 py-[15px] xl:grid-cols-[minmax(0,0.67fr)_minmax(0,1fr)] xl:items-center">
        <div className="min-w-0">
          <h3 className="text-[16px] font-semibold text-text-primary">Daily team schedule</h3>
          <p className="text-[12.5px] text-[var(--bk-sum-label)]">Choose a day, then view all inspector schedules side-by-side.</p>
          <p className="mt-1 text-[11.5px] leading-[1.35] text-[var(--bk-note-text)]">
            <b className="font-extrabold text-[var(--bk-note-strong)]">Home rule:</b> at least {POLICY.minHomeBreakMin / 60} full hours actually at home + no more than {POLICY.maxHomeExtraDriveMin} min extra driving vs going directly to the next job. Otherwise drive toward the next job and wait nearby.
          </p>
          {manager && <p className="mt-1 text-[11px] text-text-muted">Drag a job to move it · right-click, long-press or ⋯ for more.</p>}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 xl:justify-end">
          <div className="flex min-w-0 max-w-full items-center gap-[5px]">
            <Link href={href(addDays(date, -1))} aria-label="Previous day" className="grid h-9 w-9 shrink-0 place-items-center md:w-[30px] rounded-[9px] border border-border bg-card text-text-primary hover:bg-subtle">
              <ChevronLeft size={16} />
            </Link>
            <div className="flex min-w-0 gap-[5px] overflow-x-auto p-0.5 scrollbar-hide">
              {strip.map((d, i) => {
                const on = d === date
                return (
                  <Link
                    key={d}
                    href={href(d)}
                    aria-current={on ? 'date' : undefined}
                    title={loads[d] ? `${loads[d]} job${loads[d] === 1 ? '' : 's'}` : undefined}
                    className={cn(
                      'flex h-9 w-[52px] shrink-0 flex-col items-center justify-center rounded-[10px] border leading-none transition-colors',
                      on ? 'border-[var(--bk-wheel-on)] bg-[var(--bk-wheel-on)] text-white' : 'border-border bg-card text-text-primary hover:bg-subtle',
                      // Phones show the five days around the chosen one.
                      Math.abs(i - 4) > 2 && 'hidden sm:flex',
                    )}
                  >
                    <span className={cn('text-[10px] font-bold', on ? 'text-white/80' : d === today ? 'text-[var(--bk-teal-ink)]' : 'text-text-secondary')}>
                      {d === today ? 'Today' : new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })}
                    </span>
                    <b className="mt-0.5 text-[13px] font-bold tabular-nums">{Number(d.slice(8))}</b>
                  </Link>
                )
              })}
            </div>
            <Link href={href(addDays(date, 1))} aria-label="Next day" className="grid h-9 w-9 shrink-0 place-items-center md:w-[30px] rounded-[9px] border border-border bg-card text-text-primary hover:bg-subtle">
              <ChevronRight size={16} />
            </Link>
          </div>
          <ScheduleDateJump date={date} inspector={focus} kept={kept} />
          <TravelHomeLogic label="View travel-home logic" className={LOGIC_BTN} />
        </div>
      </div>

      {/* Whose schedule — v591's tabs. */}
      {team.length > 1 && (
        <div className="inline-flex max-w-full gap-[5px] overflow-x-auto rounded-[10px] border border-border bg-[var(--bk-tabs-bg)] p-1 scrollbar-hide" role="tablist" aria-label="Whose schedule">
          {[{ id: null as string | null, name: 'All schedules' }, ...data.plans.slice().sort((a, b) => (tones[a.crew.id] ?? 0) - (tones[b.crew.id] ?? 0)).map((p) => ({ id: p.crew.id as string | null, name: p.crew.name }))].map((t) => {
            const on = t.id === focus
            return (
              <Link
                key={t.id ?? 'all'}
                href={q(date, t.id)}
                role="tab"
                aria-selected={on}
                scroll={false}
                className={cn(
                  'inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-[7px] px-3 py-2 text-[12px] md:min-h-0 font-semibold leading-none transition-colors',
                  on ? 'bg-card text-[var(--bk-tab-active)] shadow-[0_1px_3px_rgba(0,0,0,0.08)]' : 'text-text-secondary hover:text-text-primary',
                )}
              >
                {t.name}
              </Link>
            )
          })}
        </div>
      )}

      {/* The day: its date and counts; the legend with Home locations. */}
      <div className="mt-3">
        <p className="text-[15px] font-bold text-text-primary">{title}</p>
        <p className="text-[11px] text-[var(--bk-sum-label)] tabular-nums">
          {assigned} assigned job{assigned === 1 ? '' : 's'}
          {offToday > 0 ? ` · ${offToday} off` : ''}
        </p>
        <p className="text-[12px] leading-[1.4] text-[var(--bk-note-text)]">Monthly totals: {monthLabel} · confirmed / assigned jobs</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-[18px] gap-y-2 px-0.5 pb-3.5 pt-2.5">
        <div className="flex flex-wrap items-center gap-x-[18px] gap-y-1.5 text-[11px] text-[var(--bk-legend)]">
          <Legend dot="bg-[var(--bk-dot-assigned)]">Assigned</Legend>
          <Legend dot="bg-[var(--bk-dot-exception)]">manager action · exception</Legend>
          <Legend dot="border border-dashed border-[var(--bk-dot-pending-border)] bg-[var(--bk-dot-pending)]">Pending payment</Legend>
          <Legend dot="bg-[var(--bk-dot-fpw)]">First paid wins</Legend>
          <Legend dot="bg-[var(--bk-dot-travel)]">Travel</Legend>
          <Legend dot="bg-[var(--bk-dot-wait)]">Wait nearby</Legend>
          <Legend dot="bg-[var(--bk-dot-rest)]">Rest at home</Legend>
        </div>
        {/* Homes are edited on each member's Settings page — straight to it when one inspector is in view. */}
        {manager && (
          <Link href={focus ? `/settings/members/${encodeURIComponent(focus)}` : '/settings'} className={GHOST_BTN}>
            Home locations
          </Link>
        )}
      </div>

      {(waiting > 0 || warnings.length > 0) && (
        <div className="mb-3 space-y-1">
          {waiting > 0 && (
            <p className="text-[12.5px] text-text-secondary">
              {waiting} paid job{waiting === 1 ? '' : 's'} waiting for dispatch that day
              {manager && (
                <>
                  {' — '}
                  <a href="#dispatch" className="font-semibold text-chart-1 hover:underline">
                    Dispatch review
                  </a>
                </>
              )}
            </p>
          )}
          {warnings.map((w) => (
            <p key={w} className="flex items-center gap-1.5 text-[12.5px] font-medium text-fail">
              <TriangleAlert size={13} className="shrink-0" /> {w}
            </p>
          ))}
        </div>
      )}

      <ScheduleLanes plans={plans} info={info} monthJobs={monthJobs} date={date} today={today} manager={manager} tones={tones} />
    </section>
  )
}

function Legend({ dot, children }: { dot: string; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <i className={cn('h-[7px] w-[7px] shrink-0 rounded-full', dot)} /> {children}
    </span>
  )
}
