import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { monthHref } from '@/lib/period-href'
import type { MonthNav, PayLine, PayRole } from '@/lib/payroll'
import { PeriodPicker } from '@/components/home/PeriodPicker'
import { DASH, aed as aedWhole } from '@/components/marketing/ui'

/** Server-safe building blocks for Business → Payroll (/payroll, /my-salary). */

export { DASH }

const nf2 = new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** "AED 1,200", or "AED 37.50" when there are fils — payroll rates and commission can carry them. */
export const aed = (v: number | null | undefined) => {
  if (v === null || v === undefined || Number.isInteger(Math.round(v * 100) / 100)) return aedWhole(v)
  return v < 0 ? `− AED ${nf2.format(Math.abs(v))}` : `AED ${nf2.format(v)}`
}
/** Whole dirhams ("AED 125", never "AED 125.06") — tiles, tables and day totals on screen; the payslip PDF keeps the fils. */
export const aed0 = aedWhole

/** "Paid AED 6,000 · AED 250 still owed" when the month changed after it was marked paid; null otherwise. */
export function paidDifference(l: PayLine): string | null {
  if (!l.paidAt || l.netPaid === null) return null
  // A frozen line shows what it was paid on; liveNet is where the month's figures stand now.
  const diff = Math.round((l.liveNet - l.netPaid) * 100) / 100
  if (Math.abs(diff) < 0.01) return null
  return `Paid ${aed(l.netPaid)} · ${aed(Math.abs(diff))} ${diff > 0 ? 'still owed' : 'overpaid'}`
}

export const TH = 'whitespace-nowrap px-3 py-2.5 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary'
export const TD = 'whitespace-nowrap px-3 py-3.5 align-middle tabular-nums'

/** "+ AED 200", red "− AED 150", "–" when zero (whole dirhams). */
export function Signed({ value, className }: { value: number; className?: string }) {
  if (!value) return <span className={cn('text-text-muted', className)}>{DASH}</span>
  return (
    <span className={cn('whitespace-nowrap tabular-nums', value > 0 ? 'text-text-primary' : 'text-fail', className)}>
      {value > 0 ? '+' : '−'} {aed0(Math.abs(value))}
    </span>
  )
}

/** Bonus and deduction on one cell: either, both (stacked) or "–". */
export function Adjustments({ bonus, deduction }: { bonus: number; deduction: number }) {
  if (!bonus && !deduction) return <span className="text-text-muted">{DASH}</span>
  return (
    <span className="inline-flex flex-col items-end leading-tight">
      {bonus > 0 && <Signed value={bonus} />}
      {deduction > 0 && <Signed value={-deduction} />}
    </span>
  )
}

export const ROLE_LABEL: Record<PayRole, string> = { inspector: 'Inspector', trainee: 'Trainee' }

/** "Inspector · AED 25 / car", "Trainee · no commission", "Pay not set up". */
export function roleLine(l: Pick<PayLine, 'payRole' | 'rate' | 'configured' | 'admin'>) {
  if (!l.configured) return 'Pay not set up'
  return l.payRole === 'trainee' ? 'Trainee · no commission' : `${l.admin ? 'Admin' : 'Inspector'} · ${aed(l.rate)} / car`
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn('flex shrink-0 items-center justify-center rounded-full bg-subtle font-semibold text-text-primary', className ?? 'h-9 w-9 text-[13px]')}>
      {name.charAt(0).toUpperCase()}
    </span>
  )
}

// Spelled out by hand: ICU's en-GB short month for September is "Sept".
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** "1 Oct" in Dubai time. */
export const paidDay = (iso: string) => {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date(iso))
  return `${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1]}`
}

/** "Sat 26 Sep" for a YYYY-MM-DD. */
export const carDay = (day: string) => `${DOW[new Date(`${day}T12:00:00Z`).getUTCDay()]} ${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1]}`

/** Thin paid bar: green when all paid, gold while part-paid. */
export function PaidBar({ paid, total, className }: { paid: number; total: number; className?: string }) {
  const share = total > 0 ? Math.min(1, paid / total) : 0
  return (
    <span className={cn('block h-1.5 overflow-hidden rounded-full bg-subtle', className)}>
      <span className={cn('block h-full rounded-full', share >= 1 ? 'bg-chart-positive' : 'bg-chart-2')} style={{ width: `${share * 100}%` }} />
    </span>
  )
}

/** ‹ September 2026 › — month only; the label opens the month picker. */
export function MonthStepper({ nav, basePath }: { nav: MonthNav; basePath: string }) {
  const arrow = 'flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors'
  const step = (to: string | null, label: string, icon: React.ReactNode) =>
    to ? (
      <Link href={monthHref(to, basePath)} aria-label={label} className={cn(arrow, 'text-text-secondary hover:bg-subtle hover:text-text-primary')}>
        {icon}
      </Link>
    ) : (
      <span aria-disabled className={cn(arrow, 'text-text-muted opacity-50')}>
        {icon}
      </span>
    )
  return (
    <div className="flex items-center rounded-xl border border-border bg-card p-0.5">
      {step(nav.prev, 'Previous month', <ChevronLeft size={16} />)}
      <PeriodPicker kind="month" anchor={nav.month} label={nav.label} min={nav.min} max={nav.max} basePath={basePath} monthOnly />
      {step(nav.next, 'Next month', <ChevronRight size={16} />)}
    </div>
  )
}

/** "● Not paid yet · September" / "✓ Paid 1 Oct · September". */
export function PaidPill({ paidAt, month }: { paidAt: string | null; month: string }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-border bg-card px-3 py-1.5 text-[12.5px]">
      <span className={cn('h-2 w-2 rounded-full', paidAt ? 'bg-chart-positive' : 'bg-chart-2')} />
      <span className="font-semibold text-text-primary">{paidAt ? `Paid ${paidDay(paidAt)}` : 'Not paid yet'}</span>
      <span className="text-text-secondary">· {month}</span>
    </span>
  )
}
