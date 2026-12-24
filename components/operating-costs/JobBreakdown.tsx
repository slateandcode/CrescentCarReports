'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'
import type { JobRow } from '@/lib/jobs-types'
import { JobDialog, timeText } from '@/components/jobs/JobDialog'
import { aedText, dayTitle } from '@/components/jobs/JobDays'

/** One day of an inspector's business travel, as the fuel table counts it. */
export interface TravelDay {
  date: string
  km: number
  fuel: number
  /** No route recorded: 90 km per job. */
  estimated: boolean
}

const FIRST = 10
const PAD = 'px-5 sm:px-[22px]'
const nf1 = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 1 })
const kmText = (n: number) => `${nf1.format(n)} km`

/**
 * "View job & travel breakdown", opened under the inspector's own row: their
 * days, newest first, each job with its equal share of the day's km and fuel.
 * The day figures are the table's own, so they add up to the row above. `cols`:
 * the table's columns, to line up with it; `fuelLast`: fuel is its last one.
 */
export function JobBreakdown({ days, jobs, cols, fuelLast, today, period }: { days: TravelDay[]; jobs: JobRow[]; cols: string; fuelLast: boolean; today: string; period: string }) {
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<JobRow | null>(null)
  const byDate = new Map(days.map((d) => [d.date, d]))
  const dates = [...new Set([...days.map((d) => d.date), ...jobs.map((j) => j.date)])].sort((a, b) => b.localeCompare(a))
  if (!dates.length) return <p className="px-5 py-8 text-center text-[13px] text-text-secondary">No jobs in {period}.</p>
  const shown = all ? dates : dates.slice(0, FIRST)
  return (
    <>
      {shown.map((date) => {
        const list = jobs.filter((j) => j.date === date)
        const day = byDate.get(date) ?? { date, km: 0, fuel: 0, estimated: false }
        const km = kmText(day.km / (list.length || 1))
        const fuel = aedText(day.fuel / (list.length || 1))
        // The row above counts completed reports.
        const n = list.filter((j) => j.reported).length
        const count = `${n} job${n === 1 ? '' : 's'}`
        return (
          <section key={date}>
            <header className={cn('border-y border-border bg-subtle/60 py-2.5', PAD)}>
              <div className={cn('hidden items-center text-[13px] font-bold tabular-nums text-text-primary lg:grid lg:gap-x-4', cols)}>
                <h3>{dayTitle(date, today)}</h3>
                <span className="text-right">{n}</span>
                <span className="text-right" title={day.estimated ? 'No route recorded that day: 90 km per job' : undefined}>
                  {kmText(day.km)}
                </span>
                <span className="text-right text-[11px] font-medium text-attention">{day.estimated && 'estimated'}</span>
                <span className="text-right">{aedText(day.fuel)}</span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 lg:hidden">
                <h3 className="whitespace-nowrap text-[13px] font-bold text-text-primary">{dayTitle(date, today)}</h3>
                <p className="whitespace-nowrap text-[12px] tabular-nums text-text-secondary">
                  {count} · {kmText(day.km)}
                  {day.estimated && <span className="text-attention"> estimated</span>} · fuel <b className="font-bold text-text-primary">{aedText(day.fuel)}</b>
                </p>
              </div>
            </header>
            {list.length === 0 && <p className={cn('py-3 text-[12.5px] text-text-secondary', PAD)}>Travel recorded, no completed inspection.</p>}
            <ul className="divide-y divide-border">
              {list.map((j) => (
                <li key={j.id}>
                  <button
                    type="button"
                    onClick={() => setOpen(j)}
                    className={cn('block w-full py-3 text-left transition hover:bg-subtle/60 focus-visible:bg-subtle/60 focus-visible:outline-none', PAD)}
                  >
                    <div className={cn('hidden items-center lg:grid lg:gap-x-4', cols)}>
                      <div className="flex min-w-0 items-center gap-3 pl-4">
                        <p className="w-[68px] shrink-0 text-[13px] tabular-nums text-text-secondary">{timeText(j.min)}</p>
                        <JobName j={j} />
                      </div>
                      <span />
                      <p className="-mr-9 text-right text-[13px] italic tabular-nums text-text-secondary">{km}</p>
                      <span />
                      <p className={cn('text-right text-[13px] italic tabular-nums text-text-secondary', !fuelLast && '-mr-9')}>{fuel}</p>
                    </div>
                    <div className="grid grid-cols-[66px_minmax(0,1fr)_auto] items-center gap-x-3 lg:hidden">
                      <p className="whitespace-nowrap text-[13px] tabular-nums text-text-secondary">{timeText(j.min)}</p>
                      <JobName j={j} />
                      <p className="text-right text-[12.5px] italic tabular-nums text-text-secondary">
                        {km}
                        <span className="block">{fuel}</span>
                      </p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
      {dates.length > FIRST && (
        <button type="button" onClick={() => setAll(!all)} className="w-full border-t border-border px-5 py-3 text-center text-[13px] font-semibold text-chart-1 hover:bg-subtle/40">
          {all ? 'Show fewer days' : `Show all ${dates.length} days`}
        </button>
      )}
      {open && <JobDialog job={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function JobName({ j }: { j: JobRow }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-[14px] font-medium text-text-primary">{j.customer}</p>
      <p className="truncate text-[12.5px] text-text-secondary">
        {!j.reported && <span className="text-attention">No report · </span>}
        {j.car} · {j.area}
      </p>
    </div>
  )
}
