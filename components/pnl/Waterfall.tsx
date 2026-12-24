import Link from 'next/link'
import { cn } from '@/lib/utils'
import type { PnlLines } from '@/lib/pnl'
import type { Period } from '@/lib/overview'
import { Card, CardTitle } from '@/components/marketing/ui'
import { DASH, aed, aedPlain, pct } from './format'
import { pnlLinks } from './links'

/**
 * "From revenue to profit": one bar per line. Revenue is the full bar, each cost
 * eats leftwards from where the last one stopped, and what is left is Net profit.
 * A line that isn't known yet has no bar and takes nothing away.
 */

interface Step {
  key: string
  label: string
  /** Where the number comes from (drill-down). */
  href?: string
  kind: 'revenue' | 'cost' | 'net'
  value: number | null
  bar: string
  missing?: string
}

const LEGEND = [
  ['Earned', 'bg-chart-1'],
  ['Cost', 'bg-chart-5'],
  ['Kept', 'bg-chart-positive'],
]

export function Waterfall({ lines, period }: { lines: PnlLines; period: Period }) {
  const to = pnlLinks(period)
  const R = lines.revenue
  const N = lines.netProfit
  const steps: Step[] = [
    { key: 'revenue', label: 'Revenue', href: '/bookings#all', kind: 'revenue', value: R, bar: 'bg-chart-1' },
    { key: 'marketing', label: 'Marketing', href: to.spend, kind: 'cost', value: lines.marketing, bar: 'bg-chart-5' },
    { key: 'payroll', label: 'Payroll', href: to.payroll, kind: 'cost', value: lines.payroll, bar: 'bg-chart-7', missing: 'Payroll not set up yet' },
    { key: 'fees', label: 'Payment fees', href: to.operating, kind: 'cost', value: lines.paymentFees, bar: 'bg-chart-2' },
    { key: 'fuel', label: 'Fuel', href: to.operating, kind: 'cost', value: lines.fuel, bar: 'bg-chart-3', missing: 'Not tracked yet' },
    { key: 'vehicle', label: 'Vehicle / tools', href: to.operating, kind: 'cost', value: lines.vehicleTools, bar: 'bg-chart-4' },
    { key: 'overhead', label: 'Overhead', href: to.operating, kind: 'cost', value: lines.overhead, bar: 'bg-chart-6' },
    { key: 'net', label: 'Net profit', kind: 'net', value: N, bar: N < 0 ? 'bg-fail' : 'bg-chart-positive' },
  ]
  /** Where a value sits on the bar, in % of revenue. */
  const at = (v: number) => (R > 0 ? Math.min(100, Math.max(0, (v / R) * 100)) : 0)
  const costBefore = (i: number) => steps.slice(1, i).reduce((a, s) => a + (s.value ?? 0), 0)
  const barOf = (s: Step, i: number) => {
    const v = s.value ?? 0
    if (s.kind !== 'cost') return { left: 0, width: at(Math.abs(v)) }
    const right = R - costBefore(i)
    const left = Math.min(at(right - v), 98.5)
    return { left, width: Math.max(at(right) - left, 1.5) }
  }

  return (
    <Card>
      <CardTitle
        title="From revenue to profit"
        sub={`Every dirham earned in ${period.label}, and where it went`}
        right={
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] font-medium text-text-secondary">
            {LEGEND.map(([l, c]) => (
              <span key={l} className="flex items-center gap-1.5">
                <span className={cn('h-2.5 w-2.5 rounded-[3px]', c)} />
                {l}
              </span>
            ))}
          </div>
        }
      />
      <ul className="space-y-3 sm:space-y-4">
        {steps.map((s, i) => {
          const bar = barOf(s, i)
          return (
            <li key={s.key}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[13.5px] font-semibold text-text-primary">
                  {s.href ? (
                    <Link href={s.href} title={`See ${s.label.toLowerCase()} in detail`} className="-my-2 inline-block py-2 underline-offset-2 hover:underline">
                      {s.label}
                    </Link>
                  ) : (
                    s.label
                  )}
                </span>
                <span className={cn('text-[13.5px] font-semibold tabular-nums', s.kind === 'net' ? (N < 0 ? 'text-fail' : 'text-chart-positive') : 'text-text-primary')}>
                  {s.value === null ? DASH : s.kind === 'cost' ? `− ${aed(s.value)}` : aedPlain(s.value)}
                  <span className="ml-2 inline-block w-[38px] text-right text-[11.5px] font-medium text-text-secondary">
                    {s.value === null ? '' : pct(R > 0 ? s.value / R : null, 0)}
                  </span>
                </span>
              </div>
              <div className="relative mt-1 h-2.5 overflow-hidden rounded-full bg-subtle">
                {!!s.value && <div className={cn('absolute inset-y-0 rounded-full', s.bar)} style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />}
              </div>
              {s.value === null && s.missing && <p className="mt-0.5 text-[11.5px] text-text-secondary">{s.missing}</p>}
            </li>
          )
        })}
      </ul>
      {R === 0 && lines.totalCosts === 0 && (
        <p className="mt-3 rounded-full border border-border bg-card px-3 py-1 text-center text-xs font-medium text-text-secondary">No revenue or costs recorded in {period.label}</p>
      )}
    </Card>
  )
}
