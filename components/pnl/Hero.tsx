import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Pnl } from '@/lib/pnl'
import { aed, aedPlain, num, pct } from './format'

/**
 * The P&L's hero row (client v515): net profit as the one big figure, then
 * revenue, total expenses and net margin as plain labelled tiles. Net profit is
 * a plain card in regular ink, profit or loss (Fahad: "no need to dramatise
 * it") — its size alone makes it the lead; the margin tile still turns red on a
 * loss, and the minus sign says the rest. Cash still to collect sits
 * under the row as a quiet strip — it is not revenue yet. Phones: net profit
 * full width, the rest 2-up.
 */
export function PnlHero({ data }: { data: Pnl }) {
  const { lines, period } = data
  const payrollMissing = lines.payroll === null
  const vs = data.vsPrevious
  const vsText = period.previousLabel
    ? vs === null ? `No comparison with ${period.previousLabel} yet` : `${vs > 0 ? '+' : vs < 0 ? '−' : ''}${Math.abs(vs * 100).toFixed(0)}% vs ${period.previousLabel}`
    : null

  return (
    <section aria-label="Headline figures" className="grid grid-cols-2 gap-3 lg:grid-cols-[minmax(0,1.7fr)_repeat(3,minmax(0,1fr))] lg:gap-4">
      <div className="col-span-2 min-w-0 rounded-card-lg border border-border bg-card p-5 sm:p-6 lg:col-span-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-text-secondary">
          Net profit · {period.label}
          {payrollMissing && <span className="rounded-full bg-attention-muted px-2 py-px text-[10.5px] tracking-[0.06em] text-attention">before payroll</span>}
        </p>
        <p className="mt-2 whitespace-nowrap text-[34px] font-semibold leading-none tracking-tight text-text-primary tabular-nums sm:text-[44px]">{aedPlain(lines.netProfit)}</p>
        <p className="mt-3 flex flex-wrap gap-x-2 gap-y-1 text-[13px] text-text-secondary">
          <span className="whitespace-nowrap tabular-nums">
            <b className="font-semibold text-text-primary">{num(data.cars)}</b> cars inspected
          </span>
          <span className="text-text-muted">·</span>
          <span className="whitespace-nowrap tabular-nums">
            <b className="font-semibold text-text-primary">{aedPlain(data.perCar.kept)}</b> profit per paid job
          </span>
        </p>
        {vsText && <p className="mt-1 text-[12px] text-text-secondary tabular-nums">{vsText}</p>}
      </div>

      <Tile label="Revenue" value={aed(lines.revenue)} sub={`${num(data.pricedJobs)} paid job${data.pricedJobs === 1 ? '' : 's'}`} />
      <Tile label="Total expenses" value={aed(lines.totalCosts)} sub={payrollMissing ? 'Excl. payroll (not set up yet)' : 'Marketing, payroll, operating'} />
      <Tile
        label="Net margin"
        value={pct(lines.margin)}
        valueClass={lines.margin !== null && lines.margin < 0 ? 'text-fail' : undefined}
        sub="Net profit as a share of revenue"
      />

      {/* Not revenue: open cash jobs (any date) still with an inspector. A quiet dashed
          tile beside the margin below lg; a slim strip under the row from lg. */}
      <Link
        href="/cash"
        className="group flex min-w-0 flex-col gap-1 rounded-card-lg border border-dashed border-border p-4 transition-colors hover:bg-subtle sm:p-5 lg:col-span-4 lg:min-h-[44px] lg:flex-row lg:items-center lg:gap-3 lg:rounded-card lg:px-4 lg:py-2.5"
      >
        <span className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-text-secondary lg:text-[13px] lg:font-medium lg:normal-case lg:tracking-normal">Cash still to collect</span>
        <b className="whitespace-nowrap text-[17px] font-semibold leading-tight text-text-secondary tabular-nums sm:text-[20px] lg:text-[13px] lg:text-text-primary">{aed(data.cashToCollect)}</b>
        <span className="text-[12px] leading-snug text-text-secondary lg:text-[13px]">
          Not revenue until collected<span className="hidden lg:inline"> · open cash jobs, any date</span>
        </span>
        <ArrowRight size={14} strokeWidth={2.4} className="ml-auto hidden shrink-0 text-text-muted transition-transform group-hover:translate-x-0.5 lg:block" />
      </Link>

      {data.revenueMissing && (
        <p className="col-span-2 text-[12px] text-text-secondary lg:col-span-4">
          Revenue counts paid bookings and B2B jobs (Alpha, Cash & Cars) — reports without a booking carry no price yet.
        </p>
      )}
    </section>
  )
}

function Tile({ label, value, sub, valueClass, className }: { label: string; value: string; sub: string; valueClass?: string; className?: string }) {
  return (
    <div className={cn('min-w-0 rounded-card-lg border border-border bg-card p-4 sm:p-5', className)}>
      <p className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-text-secondary">{label}</p>
      <p className={cn('mt-2 whitespace-nowrap text-[20px] font-semibold leading-none tracking-tight text-text-primary tabular-nums sm:text-[26px]', valueClass)}>{value}</p>
      <p className="mt-2 text-[12px] leading-snug text-text-secondary">{sub}</p>
    </div>
  )
}
