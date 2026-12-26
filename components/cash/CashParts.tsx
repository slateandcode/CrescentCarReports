import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PeriodPicker } from '@/components/home/PeriodPicker'
import { monthHref } from '@/lib/period-href'
import type { CashMonth } from '@/lib/cash'

/** Server-safe building blocks for Business → Cash control (/cash). */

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
