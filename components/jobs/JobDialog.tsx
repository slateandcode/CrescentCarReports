'use client'

import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatMinutes } from '@/lib/booking-types'
import { JOB_SOURCES, type JobRow, type JobStatus } from '@/lib/jobs-types'
import { useDialogFocus } from '@/components/business/Dialog'

export const STATUS: Record<JobStatus, [label: string, tone: string]> = {
  done: ['Done', 'bg-pass-muted text-pass'],
  upcoming: ['Upcoming', 'bg-subtle text-text-secondary'],
  cancelled: ['Cancelled', 'bg-fail-muted text-fail'],
}
export const sourceOf = (j: Pick<JobRow, 'source'>) => JOB_SOURCES.find((s) => s.key === j.source)!
export const dayText = (d: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
export const timeText = (min: number | null) => (min === null ? '–' : formatMinutes(min))

const money = (n: number) => `AED ${new Intl.NumberFormat('en-US', { maximumFractionDigits: n % 1 ? 2 : 0, minimumFractionDigits: n % 1 ? 2 : 0 }).format(n)}`
const signed = (n: number) => (n < 0 ? `− ${money(-n)}` : money(n))
const kmText = (n: number) => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(n)} km`
const jobsText = (n: number) => `${n} job${n === 1 ? '' : 's'}`

function Line({ label, sub, value, minus, strong }: { label: string; sub?: string; value: string; minus?: boolean; strong?: boolean }) {
  return (
    <div className={cn('flex items-start justify-between gap-4 py-2.5', strong && 'border-t border-border pt-3')}>
      <div className="min-w-0">
        <p className={cn('text-[14px] text-text-primary', strong ? 'font-semibold' : 'font-medium')}>{label}</p>
        {sub && <p className="mt-0.5 text-[12px] leading-snug text-text-secondary">{sub}</p>}
      </div>
      <p className={cn('shrink-0 whitespace-nowrap font-semibold tabular-nums text-text-primary', strong ? 'text-[20px]' : 'text-[14px]')}>
        {minus && '− '}
        {value}
      </p>
    </div>
  )
}

const CHIP = 'inline-flex rounded-full bg-subtle px-2 py-0.5 text-[11.5px] font-semibold text-text-secondary'

/** One job's numbers, line by line: price, commission, business km, justified fuel, net profit, and the route that day. */
export function JobDialog({ job: j, onClose }: { job: JobRow; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null)
  useDialogFocus(panel)
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', k)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', k)
      document.body.style.overflow = overflow
    }
  }, [onClose])

  const source = sourceOf(j)
  const [status, tone] = STATUS[j.status]
  const share = `${jobsText(j.dayJobs)}`
  const own = j.rider ? ` · ${j.rider.name} drove separately: ${kmText(j.rider.km)}` : ''
  const kmNote =
    j.status === 'upcoming'
      ? 'Not driven yet — km is set from the route once the job is done'
      : !j.dayJobs || !j.dayKm
        ? `No route recorded that day${own}`
        : j.estimated
          ? `No route recorded that day: 90 km per job${own}`
          : `${kmText(j.dayKm)} driven that day ÷ ${share}${own}`
  const fuelNote = j.dayKm
    ? `${kmText(j.dayKm)} × AED ${j.rate.toFixed(2)}/km = ${money(j.dayFuel)} for the day ÷ ${share}${j.rider ? ` · plus ${j.rider.name}’s ${money(j.rider.fuel)}` : ''}`
    : j.rider
      ? `${j.rider.name}’s own drive`
      : undefined

  return (
    <div className="fixed inset-0 z-[100] flex animate-fade-in items-end justify-center bg-black/45 text-left sm:items-center sm:p-6" onClick={onClose}>
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Job breakdown"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[88dvh] w-full max-w-[520px] overflow-y-auto rounded-t-[22px] border border-border bg-card shadow-2xl outline-none sm:rounded-[22px]"
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-5">
          <div className="min-w-0">
            <p className="text-[12px] font-semibold text-text-secondary">
              {dayText(j.date)}
              {j.min !== null && ` · ${timeText(j.min)}`}
            </p>
            <h2 className="mt-0.5 text-[20px] font-semibold leading-tight tracking-tight text-text-primary">{j.customer}</h2>
            <p className="text-[13px] text-text-secondary">{j.car}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border text-text-secondary transition-colors hover:bg-subtle"
          >
            <X size={16} />
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5 px-5 pb-4">
          <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11.5px] font-semibold', tone)}>{status}</span>
          <span className={cn(CHIP, 'items-center gap-1.5')}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: source.dot }} />
            {source.label}
          </span>
          <span className={CHIP}>{j.pkg}</span>
          <span className={CHIP}>
            {j.inspector} · {j.area}
          </span>
        </div>
        {j.status === 'cancelled' ? (
          <p className="border-t border-border px-5 py-5 text-[13.5px] text-text-secondary">Cancelled — nothing charged, no commission and no travel.</p>
        ) : (
          <div className="divide-y divide-border border-t border-border px-5">
            <Line label="Job price" sub={j.pay} value={j.price === null ? '–' : money(j.price)} />
            {j.commission !== null && (
              <Line
                label="Commission"
                sub={j.commission > 0 ? (j.status === 'upcoming' ? `${j.inspector} is on this car` : `${j.inspector} led this car`) : 'No commission on this car'}
                value={money(j.commission)}
                minus
              />
            )}
            <Line label="Business km" sub={kmNote} value={kmText(j.km)} />
            <Line label="Justified fuel" sub={fuelNote} value={money(j.fuel)} minus />
            {j.net !== null && <Line strong label="Net profit" sub={j.price ? `${Math.round((j.net / j.price) * 100)}% of the price` : undefined} value={signed(j.net)} />}
          </div>
        )}
        {j.status !== 'cancelled' && j.chain && (
          <p className="border-t border-border px-5 py-3 text-[12px] leading-snug text-text-secondary">
            <span className="font-semibold text-text-primary">{j.inspector}&apos;s route that day:</span> {j.chain}
          </p>
        )}
        <p className="border-t border-border bg-subtle/50 px-5 py-3 text-[12px] leading-snug text-text-secondary">
          {j.net === null
            ? 'Bills, Alaan and marketing are monthly costs and are not split across jobs.'
            : 'Net profit is after commission and justified fuel only. Bills, Alaan, marketing and salaries are monthly costs and are not split across jobs.'}
        </p>
      </div>
    </div>
  )
}
