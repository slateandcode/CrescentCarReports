import { Phone } from 'lucide-react'
import { formatMinutes, hmToMinutes } from '@/lib/booking-types'
import type { MyPossibleJob } from '@/lib/my-day'
import { cn } from '@/lib/utils'

const aed = (n: number) => `AED ${Math.round(n).toLocaleString('en-AE')}`

/**
 * Possible jobs (v591): pending payments drawn on my time, every date — so I
 * can plan ahead. Not confirmed: they reserve nothing, I never travel or wait
 * for one, and the manager tells me if one becomes a job. The manager himself
 * (v413) follows up with the customer instead. Grouped by day, soonest first.
 */
export function PossibleJobs({ jobs, dayWord, className }: { jobs: MyPossibleJob[]; dayWord: (d: string) => string; className?: string }) {
  if (!jobs.length) return null
  const days = [...new Set(jobs.map((j) => j.date))]
  return (
    <section aria-label="Possible jobs" className={cn('overflow-hidden rounded-card-lg border border-chart-2/50 bg-card', className)}>
      <header className="flex items-start gap-3 bg-chart-2/[0.08] px-4 py-3 sm:px-5">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-text-secondary">Pending payment</p>
          <h2 className="text-[15px] font-semibold text-text-primary">Possible jobs</h2>
          <p className="mt-0.5 text-[13px] leading-snug text-text-secondary">Not confirmed — don’t travel or wait for these until the manager confirms the booking.</p>
        </div>
        <span className="mt-0.5 flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full bg-chart-2 px-2 text-[13px] font-semibold text-[#103C3B] tabular-nums">{jobs.length}</span>
      </header>
      {days.map((d) => {
        const list = jobs.filter((j) => j.date === d)
        return (
          <div key={d} className="border-t border-border">
            <p className="flex items-baseline justify-between gap-3 bg-subtle/60 px-4 py-1.5 text-[12.5px] sm:px-5">
              <span className="font-semibold text-text-primary">{dayWord(d)}</span>
              <span className="text-text-secondary tabular-nums">
                {list.length} possible job{list.length === 1 ? '' : 's'}
              </span>
            </p>
            <ul className="divide-y divide-border">
              {list.map((j) => (
                <li key={j.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:gap-5 sm:px-5">
                  <div className="flex items-center gap-2 sm:w-[118px] sm:shrink-0 sm:flex-col sm:items-start sm:gap-1">
                    <span className="text-[16px] font-semibold text-text-primary tabular-nums">{j.time}</span>
                    <span
                      className={cn(
                        'whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-[0.04em]',
                        j.state === 'fpw' ? 'bg-chart-7/15 text-text-primary' : 'bg-chart-2/20 text-text-primary',
                      )}
                    >
                      {j.state === 'fpw' ? 'First Paid Wins' : 'Pending payment'}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-semibold text-text-primary">{j.customer}</p>
                    <p className="text-[13px] text-text-secondary">
                      {j.car} · {j.area}
                    </p>
                    <p className="text-[13px] text-text-secondary">
                      {j.packageName} · <span className="tabular-nums">{aed(j.price)}</span> · until <span className="tabular-nums">{formatMinutes(hmToMinutes(j.slot) + j.minutes)}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:max-w-[220px] sm:flex-col sm:items-end sm:text-right">
                    <p className="text-[13px] leading-snug">
                      <span className="font-semibold text-fail">Not confirmed</span>
                      <span className="block text-text-secondary">{j.followUp === 'customer' ? 'Follow up with the customer' : 'Wait for manager instruction'}</span>
                    </p>
                    {j.followUp === 'customer' && j.buyer.dial && (
                      <a
                        href={`tel:+${j.buyer.dial}`}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-input border border-border px-3 text-[13px] font-semibold text-text-primary transition-colors hover:bg-subtle"
                      >
                        <Phone size={14} /> Call
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </section>
  )
}
