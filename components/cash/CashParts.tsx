import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PeriodPicker } from '@/components/home/PeriodPicker'
import { monthHref } from '@/lib/period-href'
import { timeLabel } from '@/lib/booking-types'
import { shortDay, type CashMonth } from '@/lib/cash'

/** Server-safe building blocks for Business → Cash control (/cash). */

const nf0 = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })
const nf2 = new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** AED with fils only when present ("AED 479", "AED 12.50" — never "12.5"). */
export const aedExact = (v: number) => `AED ${(Number.isInteger(Math.round(v * 100) / 100) ? nf0 : nf2).format(v)}`
/** Whole dirhams for the headline tiles ("AED 7,332"); job rows and receipts keep aedExact. */
export const aedTile = (v: number) => `AED ${nf0.format(v)}`
/** "150 of 299" inside "AED 150 of 299 received" (fils only when present). */
export const numExact = (v: number) => (Number.isInteger(Math.round(v * 100) / 100) ? nf0 : nf2).format(v)

/** "8 Oct · 2:00 PM" — when the job itself was. */
export const jobWhen = (date: string | null, time: string | null) => (date ? `${shortDay(date)}${time ? ` · ${timeLabel(time)}` : ''}` : 'Not recorded')

/** ‹ October 2026 › — one cash month at a time; the label opens the month picker. */
export function CashMonthStepper({ month }: { month: CashMonth }) {
  const arrow = 'flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors'
  const step = (to: string | null, label: string, icon: React.ReactNode) =>
    to ? (
      <Link href={monthHref(to, '/cash')} aria-label={label} className={cn(arrow, 'text-text-secondary hover:bg-subtle hover:text-text-primary')}>
        {icon}
      </Link>
    ) : (
      <span aria-disabled className={cn(arrow, 'text-text-muted opacity-50')}>
        {icon}
      </span>
    )
  return (
    <div className="flex items-center rounded-xl border border-border bg-card p-0.5">
      {step(month.prev, 'Previous month', <ChevronLeft size={16} />)}
      <PeriodPicker kind="month" anchor={month.month} label={month.label} min={month.min} max={month.max} basePath="/cash" monthOnly />
      {step(month.next, 'Next month', <ChevronRight size={16} />)}
    </div>
  )
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn('flex shrink-0 items-center justify-center rounded-full bg-subtle font-semibold text-text-primary', className ?? 'h-9 w-9 text-[13px]')}>
      {name.charAt(0).toUpperCase()}
    </span>
  )
}

/** Small chip next to a job: a deposit balance taken in cash, or a booking cancelled after the cash was taken. */
export function LotChip({ kind }: { kind: 'deposit' | 'cancelled' }) {
  return (
    <span className={cn('inline-flex whitespace-nowrap rounded-full px-2 py-[2px] text-[11px] font-semibold', kind === 'cancelled' ? 'bg-fail-muted text-fail' : 'bg-chart-7/15 text-text-primary')}>
      {kind === 'deposit' ? 'Deposit balance' : 'Booking cancelled'}
    </span>
  )
}
