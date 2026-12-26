'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'

/**
 * One money series as bars (client's Home: separate Revenue and Net profit
 * charts, Fahad 2026-10-13). The bars follow the period — a Month shows its
 * days, a Quarter its 3 months, a Year Jan–Dec, All time its years. Cleaner
 * than the mockup: quiet grid lines with compact labels, a loss dropping below
 * the zero line in red, and the exact figure on hover / tap.
 */

export interface BarMonth {
  key: string
  /** Axis label: "12", "Oct", "2026". */
  label: string
  /** Hover title: "Mon 12 Oct 2026", "October 2026". */
  title: string
  value: number | null
  /** Full colour (dimmed when false). */
  active: boolean
  /** Extra line in the tooltip ("12.4% margin"). */
  note?: string | null
}
const nf = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })
const aed = (v: number) => (v < 0 ? `− AED ${nf.format(Math.abs(v))}` : `AED ${nf.format(v)}`)
/** "AED 28k" / "AED 1.8k" / "AED 500" / "− AED 2k" for the axis. */
function compact(v: number): string {
  const a = Math.abs(v)
  const s = a >= 1000 ? `${(a / 1000).toFixed(a >= 10_000 || a % 1000 === 0 ? 0 : 1)}k` : nf.format(a)
  return v < 0 ? `− AED ${s}` : `AED ${s}`
}
/** A round step (1, 2, 2.5, 5 × 10ⁿ) so the axis reads cleanly. */
function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(raw || 1))
  const f = raw / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p
}

const COLOR = {
  'chart-1': { bar: 'bg-chart-1', dim: 'bg-chart-1/30' },
  'chart-positive': { bar: 'bg-chart-positive', dim: 'bg-chart-positive/30' },
} as const

export function MonthBars({
  title,
  total,
  subtitle,
  footnote,
  control,
  months,
  color,
  height = 200,
  onPick,
}: {
  title: string
  /** The chosen period's figure, shown in the header. */
  total: number | null
  /** "Daily · October 2026". */
  subtitle: string
  /** A quiet line under the chart (how a figure is worked out). */
  footnote?: string
  /** A switch between two ways of reading the chart, under the header. */
  control?: React.ReactNode
  months: BarMonth[]
  color: keyof typeof COLOR
  height?: number
  /** A tap on a bar opens what is behind it. */
  onPick?: (key: string) => void
}) {
  // A month's 28–31 days: thinner gaps, every day labelled (on phones in two rows, so they don't touch).
  const dense = months.length > 14
  const [hover, setHover] = useState<number | null>(null)
  const vals = months.map((m) => m.value).filter((v): v is number => v !== null)
  const empty = vals.length === 0 || vals.every((v) => v === 0)
  const hi = Math.max(0, ...vals)
  const lo = Math.min(0, ...vals)
  const step = niceStep((hi - lo) / 4 || 1)
  const top = Math.max(step, Math.ceil(hi / step) * step)
  const bottom = Math.floor(lo / step) * step
  const ticks: number[] = []
  for (let t = top; t >= bottom - 1e-9; t -= step) ticks.push(Math.round(t * 100) / 100)
  const y = (v: number) => ((top - v) / (top - bottom || 1)) * 100
  const zero = y(0)
  const h = hover !== null ? months[hover] : null

  return (
    <section className="min-w-0 rounded-card-lg border border-border bg-card p-5 sm:p-[22px]">
      <div className={cn(control ? 'mb-4' : 'mb-5', 'flex flex-wrap items-start justify-between gap-x-4 gap-y-1')}>
        <div>
          <h2 className="text-base font-semibold leading-tight text-text-primary">{title}</h2>
          <p className="mt-1 text-[12.5px] leading-tight text-text-secondary">{h ? h.title : subtitle}</p>
        </div>
        <p className={cn('text-[22px] font-semibold leading-none tracking-tight tabular-nums', (h ? h.value ?? 0 : total ?? 0) < 0 ? 'text-fail' : 'text-text-primary')}>
          {h ? (h.value === null ? 'AED –' : aed(h.value)) : total === null ? 'AED –' : aed(total)}
        </p>
      </div>
      {control}

      {empty ? (
        <p className="flex items-center justify-center rounded-xl border border-dashed border-border text-[13px] text-text-secondary" style={{ height }}>
          Nothing recorded yet
        </p>
      ) : (
        <div className="flex gap-2" onMouseLeave={() => setHover(null)}>
          {/* Axis */}
          <div className="relative w-[58px] shrink-0" style={{ height }} aria-hidden>
            {ticks.map((t) => (
              <span key={t} className="absolute right-0 -translate-y-1/2 whitespace-nowrap text-[10.5px] font-medium tabular-nums text-text-secondary" style={{ top: `${y(t)}%` }}>
                {compact(t)}
              </span>
            ))}
          </div>

          <div className="min-w-0 flex-1">
            <div className="relative" style={{ height }}>
              {ticks.map((t) => (
                <span key={t} className={cn('absolute inset-x-0 h-px', t === 0 ? 'bg-text-muted/50' : 'bg-border/70')} style={{ top: `${y(t)}%` }} aria-hidden />
              ))}
              <div className={cn('absolute inset-0 flex', dense ? 'gap-[2px] sm:gap-1' : 'gap-1.5 sm:gap-2.5')}>
                {months.map((m, i) => {
                  const v = m.value
                  const on = hover === i
                  const neg = v !== null && v < 0
                  return (
                    <button
                      key={m.key}
                      type="button"
                      onMouseEnter={() => setHover(i)}
                      onFocus={() => setHover(i)}
                      onClick={() => {
                        if (!onPick) return setHover(on ? null : i)
                        setHover(i)
                        onPick(m.key)
                      }}
                      data-bar={m.key}
                      aria-label={`${m.title}: ${v === null ? 'no data' : aed(v)}`}
                      className={cn('relative min-w-0 flex-1 focus:outline-none', onPick && 'cursor-pointer')}
                    >
                      {v !== null && v !== 0 && (
                        <span
                          className={cn(
                            'absolute inset-x-0 mx-auto w-full transition-colors', months.length <= 4 ? 'max-w-[64px]' : 'max-w-[34px]',
                            neg ? 'rounded-b-[5px]' : 'rounded-t-[5px]',
                            neg ? (m.active || on ? 'bg-fail' : 'bg-fail/35') : m.active || on ? COLOR[color].bar : COLOR[color].dim,
                            on && 'ring-2 ring-text-primary/20',
                          )}
                          style={neg ? { top: `${zero}%`, height: `${Math.max(1.5, y(v) - zero)}%` } : { top: `${y(v)}%`, height: `${Math.max(1.5, zero - y(v))}%` }}
                        />
                      )}
                      {on && v !== null && m.note && (
                        <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md bg-text-primary px-2 py-1 text-[11px] font-semibold text-background">
                          {m.note}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className={cn('mt-2 flex', dense ? 'gap-[2px] max-sm:pb-3 sm:gap-1' : 'gap-1.5 sm:gap-2.5')}>
              {months.map((m, i) => {
                return (
                  <span
                    key={m.key}
                    className={cn('flex min-w-0 flex-1 justify-center whitespace-nowrap font-medium tabular-nums', dense ? 'text-[9.5px]' : 'text-[11px]', dense && i % 2 === 1 && 'max-sm:translate-y-3', hover === i || m.active ? 'text-text-primary' : 'text-text-secondary')}
                  >
                    {dense ? (
                      <span>{m.label}</span>
                    ) : (
                      <>
                        <span className="sm:hidden">{m.label.length === 3 ? m.label.slice(0, 1) : m.label}</span>
                        <span className="hidden sm:inline">{m.label}</span>
                      </>
                    )}
                  </span>
                )
              })}
            </div>
          </div>
        </div>
      )}
      {footnote && !empty && <p className="mt-3 text-[11.5px] text-text-secondary">{footnote}</p>}
    </section>
  )
}
