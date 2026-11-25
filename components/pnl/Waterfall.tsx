import Link from 'next/link'
import { cn } from '@/lib/utils'
import type { PnlLines } from '@/lib/pnl'
import type { Period } from '@/lib/overview'
import { Card, CardTitle } from '@/components/marketing/ui'
import { DASH, aed, aedPlain, compact, pct } from './format'
import { pnlLinks } from './links'

/**
 * "From revenue to profit" (Figma 91:2): Revenue, each cost line stepping down
 * as a floating bar, then Net profit. Steps whose value isn't known yet render
 * as a hatched "not tracked yet" marker and don't move the running level.
 */

interface Step {
  key: string
  label: string
  /** Phone label — seven columns don't fit the long ones at 375px. */
  short: string
  /** Where the number comes from (drill-down). */
  href?: string
  kind: 'revenue' | 'cost' | 'net'
  value: number | null
  bar: string
  missing?: string
}

const H = 'h-[200px] sm:h-[260px]'

export function Waterfall({ lines, period }: { lines: PnlLines; period: Period }) {
  const periodLabel = period.label
  const to = pnlLinks(period)
  const R = lines.revenue
  const N = lines.netProfit
  const steps: Step[] = [
    { key: 'revenue', label: 'Revenue', short: 'Rev.', href: '/bookings#all', kind: 'revenue', value: R, bar: 'bg-chart-1' },
    { key: 'marketing', label: 'Marketing', short: 'Mktg', href: to.spend, kind: 'cost', value: lines.marketing, bar: 'bg-chart-5' },
    { key: 'payroll', label: 'Payroll', short: 'Pay', href: to.payroll, kind: 'cost', value: lines.payroll, bar: 'bg-chart-7', missing: 'Payroll not set up yet' },
    { key: 'fuel', label: 'Fuel', short: 'Fuel', href: to.operating, kind: 'cost', value: lines.fuel, bar: 'bg-chart-3', missing: 'Not tracked yet' },
    { key: 'vehicle', label: 'Vehicle / tools', short: 'Car', href: to.operating, kind: 'cost', value: lines.vehicleTools, bar: 'bg-chart-4' },
    { key: 'overhead', label: 'Overhead', short: 'Other', href: to.operating, kind: 'cost', value: lines.overhead, bar: 'bg-chart-6' },
    { key: 'net', label: 'Net profit', short: 'Net', kind: 'net', value: N, bar: N < 0 ? 'bg-fail' : 'bg-chart-positive' },
  ]

  // Running level: each step spans [lo, hi]; `after` is where the connector sits.
  let level = 0
  const spans = steps.map((s) => {
    if (s.kind === 'revenue') {
      level = R
      return { lo: Math.min(0, R), hi: Math.max(0, R), after: R }
    }
    if (s.kind === 'net') return { lo: Math.min(0, N), hi: Math.max(0, N), after: N }
    if (s.value === null) return { lo: level, hi: level, after: level }
    const from = level
    level -= s.value
    return { lo: Math.min(from, level), hi: Math.max(from, level), after: level }
  })
  const top = Math.max(0, ...spans.map((s) => s.hi))
  const bottom = Math.min(0, ...spans.map((s) => s.lo))
  const empty = R === 0 && lines.totalCosts === 0
  const range = top - bottom || 1
  const y = (v: number) => ((top - v) / range) * 100

  return (
    <Card>
      <CardTitle
        title="From revenue to profit"
        sub={`Every dirham earned in ${periodLabel}, and where it went`}
        right={
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] font-medium text-text-secondary">
            {[
              ['Earned', 'bg-chart-1'],
              ['Cost', 'bg-chart-5'],
              ['Kept', 'bg-chart-positive'],
            ].map(([l, c]) => (
              <span key={l} className="flex items-center gap-1.5">
                <span className={cn('h-2.5 w-2.5 rounded-[3px]', c)} />
                {l}
              </span>
            ))}
          </div>
        }
      />

      <div className="relative pt-7">
        {/* grid */}
        <div aria-hidden className={cn('pointer-events-none absolute inset-x-0 top-7', H)}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="absolute inset-x-0 border-t border-border opacity-70" style={{ top: `${(i / 3) * 100}%` }} />
          ))}
          {bottom < 0 && <div className="absolute inset-x-0 border-t border-text-muted" style={{ top: `${y(0)}%` }} />}
        </div>

        <div className="relative grid grid-cols-7">
          {steps.map((s, i) => {
            const sp = spans[i]
            const missing = s.value === null
            const next = spans[i + 1]
            const valueText = missing
              ? DASH
              : s.kind === 'cost'
                ? { full: `− ${aed(s.value)}`, short: `−${compact(s.value!)}` }
                : { full: aedPlain(s.value), short: compact(s.value!) }
            return (
              <div key={s.key} className={cn('relative', H)}>
                {!empty && (
                  <>
                    {missing ? (
                      <div
                        className="absolute left-[14%] right-[14%] h-3.5 -translate-y-1/2 rounded-md border border-dashed border-text-muted"
                        style={{
                          top: `${y(sp.after)}%`,
                          backgroundImage: 'repeating-linear-gradient(135deg, rgb(var(--chart-6) / 0.55) 0 3px, transparent 3px 7px)',
                        }}
                        title={s.missing}
                      />
                    ) : (
                      <div
                        className={cn('absolute left-[14%] right-[14%] rounded-md', s.bar)}
                        style={{ top: `${y(sp.hi)}%`, height: `max(3px, ${((sp.hi - sp.lo) / range) * 100}%)` }}
                      />
                    )}
                    <span
                      className={cn(
                        'absolute inset-x-0 -translate-y-full whitespace-nowrap pb-1.5 text-center text-[11px] font-semibold tabular-nums sm:text-[13px]',
                        s.kind === 'net' ? (N < 0 ? 'text-fail' : 'text-chart-positive') : missing ? 'text-text-muted' : 'text-text-primary',
                      )}
                      style={{ top: `calc(${y(missing ? sp.after : sp.hi)}% - ${missing ? 7 : 0}px)` }}
                    >
                      {typeof valueText === 'string' ? (
                        valueText
                      ) : (
                        <>
                          <span className="hidden md:inline">{valueText.full}</span>
                          <span className="md:hidden">{valueText.short}</span>
                        </>
                      )}
                    </span>
                    {next && (
                      <div aria-hidden className="absolute left-[86%] w-[28%] border-t border-dashed border-text-muted opacity-70" style={{ top: `${y(sp.after)}%` }} />
                    )}
                  </>
                )}
              </div>
            )
          })}
        </div>

        {empty && (
          <div className={cn('absolute inset-x-0 top-7 flex items-center justify-center', H)}>
            <p className="rounded-full border border-border bg-card px-3 py-1 text-center text-xs font-medium text-text-secondary">
              No revenue or costs recorded in {periodLabel}
            </p>
          </div>
        )}

        <div className="mt-3 grid grid-cols-7 border-t border-border pt-3">
          {steps.map((s) => (
            <div key={s.key} className="min-w-0 px-0.5 text-center">
              <p className="text-[10.5px] font-semibold leading-tight text-text-primary sm:text-[13px]">
                {s.href ? (
                  <Link href={s.href} className="-my-3 inline-block py-3 underline-offset-2 hover:text-chart-1 hover:underline" title={`See ${s.label.toLowerCase()} in detail`}>
                    <span className="sm:hidden">{s.short}</span>
                    <span className="hidden sm:inline">{s.label}</span>
                  </Link>
                ) : (
                  <>
                    <span className="sm:hidden">{s.short}</span>
                    <span className="hidden sm:inline">{s.label}</span>
                  </>
                )}
              </p>
              <p className="mt-0.5 text-[10px] leading-tight text-text-secondary sm:text-[11.5px]">
                {s.value === null ? (
                  s.missing
                ) : s.kind === 'revenue' ? (
                  R > 0 ? '100%' : `${DASH} %`
                ) : (
                  <>
                    {pct(R > 0 ? s.value / R : null, 0)}
                    <span className="hidden sm:inline"> of revenue</span>
                  </>
                )}
              </p>
            </div>
          ))}
        </div>
      </div>
    </Card>
  )
}
