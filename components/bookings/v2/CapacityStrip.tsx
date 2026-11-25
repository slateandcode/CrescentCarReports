import { ArrowRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { CapacityInfo } from '@/lib/bookings-data'
import { DAILY_JOB_TARGET } from '@/lib/booking-types'

/**
 * Today at a glance (the client's slots strip) as one summary panel: the team's
 * slots left is the hero — it answers most enquiries — then each inspector's
 * day, then what needs action (paid jobs dispatch couldn't place, payment links
 * waiting), each jumping to its section below.
 */
export function CapacityStrip({
  capacity,
  todayLabel,
  isToday = true,
  awaiting,
  review,
  fpw = 0,
  updated,
}: {
  capacity: CapacityInfo[]
  todayLabel: string
  /** False when the schedule is showing another day — the strip follows it. */
  isToday?: boolean
  awaiting: number
  /** Paid jobs dispatch couldn't place — null hides the row (inspectors don't dispatch). */
  review: number | null
  /** Of the payment links waiting, how many are in a First Paid Wins race. */
  fpw?: number
  /** The board's "Updated … ago" (BoardUpdated), under the hero figure. */
  updated?: React.ReactNode
}) {
  const working = capacity.filter((c) => !c.dayOff)
  const left = working.reduce((a, c) => a + c.left, 0)
  const total = working.length * DAILY_JOB_TARGET

  return (
    <section aria-label="Today at a glance" className="grid overflow-hidden rounded-card-lg border border-border bg-card lg:grid-cols-[auto_minmax(0,1fr)_minmax(220px,auto)]">
      {/* Hero: what the team can still take that day. */}
      <div className="border-b border-border bg-chart-1/[0.06] px-5 py-4 lg:border-b-0 lg:border-r lg:pr-8">
        <p className="whitespace-nowrap text-[13px] font-medium text-text-secondary">
          {isToday ? 'Today' : 'Schedule day'} · <span className="font-semibold text-text-primary">{todayLabel}</span>
        </p>
        <p className="mt-1.5 flex items-baseline gap-2 whitespace-nowrap">
          <span className={cn('text-[38px] font-semibold leading-none tracking-tight tabular-nums', left === 0 && total > 0 ? 'text-fail' : 'text-text-primary')}>{left}</span>
          <span className="text-[13px] font-medium text-text-secondary">
            of <span className="tabular-nums">{total}</span> team slots left
          </span>
        </p>
        {/* Negative margins: a full 36 px tap target without adding its height to the hero. */}
        {updated && <div className="-mb-2.5 -ml-1.5 mt-1">{updated}</div>}
      </div>

      {/* Each inspector: rows on a phone, side by side from sm up. */}
      <ul className="flex flex-col divide-y divide-border border-b border-border sm:flex-row sm:divide-x sm:divide-y-0 lg:border-b-0">
        {capacity.map((c) => {
          const used = DAILY_JOB_TARGET - c.left
          return (
            <li key={c.inspector.id} className="flex min-w-0 items-center gap-3 px-5 py-2.5 sm:flex-1 sm:flex-col sm:items-stretch sm:justify-center sm:gap-1 sm:px-4 sm:py-3">
              <span className={cn('min-w-0 flex-1 truncate text-[13px] font-semibold sm:flex-none', c.dayOff ? 'text-text-muted' : 'text-text-primary')}>
                {c.inspector.full_name.split(' ')[0]}
              </span>
              {c.dayOff ? (
                <span className="text-[12px] text-text-secondary">Day off</span>
              ) : (
                <>
                  <span className={cn('order-last whitespace-nowrap text-[12px] font-medium tabular-nums sm:order-none', c.left === 0 ? 'text-fail' : 'text-text-secondary')}>
                    {c.left} of {DAILY_JOB_TARGET} slots left
                  </span>
                  <span className="flex w-16 gap-[3px] sm:w-auto" aria-hidden>
                    {Array.from({ length: DAILY_JOB_TARGET }, (_, i) => (
                      <span key={i} className={cn('h-1 flex-1 rounded-full', i < used ? 'bg-chart-1' : 'bg-subtle')} />
                    ))}
                  </span>
                </>
              )}
            </li>
          )
        })}
      </ul>

      {/* Needs action: the counts jump to their lanes. */}
      <div className="flex flex-col divide-y divide-border lg:border-l lg:border-border">
        {review != null && (
        <a
          href="#dispatch"
          className={cn('group flex flex-1 items-center gap-2.5 px-5 py-2.5 transition-colors', review > 0 ? 'bg-fail-muted hover:bg-fail/[0.18]' : 'hover:bg-subtle')}
        >
          <span className="h-2 w-2 shrink-0 rounded-full bg-fail" />
          <span className={cn('min-w-0 flex-1 text-[13px] font-medium', review > 0 ? 'text-text-primary' : 'text-text-secondary')}>
            Dispatch review
            {review > 0 && <span className="block text-[11.5px] font-normal text-text-secondary">Paid — needs an inspector</span>}
          </span>
          <span className={cn('text-[20px] font-semibold leading-none tabular-nums', review > 0 ? 'text-fail' : 'text-text-primary')}>{review}</span>
          <ArrowRight size={14} className="shrink-0 text-text-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
        </a>
        )}
        <a href="#awaiting" className="group flex flex-1 items-center gap-2.5 px-5 py-2.5 transition-colors hover:bg-subtle">
          <span className="h-2 w-2 shrink-0 rounded-full bg-chart-2" />
          <span className="min-w-0 flex-1 text-[13px] font-medium text-text-secondary">
            Awaiting payment
            {fpw > 0 && (
              <span className="block text-[11.5px] font-normal">
                <span className="font-semibold text-text-primary tabular-nums">{fpw}</span> in First Paid Wins
              </span>
            )}
          </span>
          <span className="text-[20px] font-semibold leading-none text-text-primary tabular-nums">{awaiting}</span>
          <ArrowRight size={14} className="shrink-0 text-text-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
        </a>
      </div>
    </section>
  )
}
