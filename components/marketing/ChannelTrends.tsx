'use client'

import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import { BG, STROKE, type ChartColor } from '@/components/home/charts'
import { AD_CHANNELS, type AdChannel } from '@/lib/marketing-types'
import type { TrendMetric } from '@/lib/marketing'

/**
 * Channel trends (client mockup v591 "CHANNEL TRENDS · <year> Google vs TikTok vs
 * Meta"): one small line chart per metric — Ad spend, Inquiries, Customers
 * acquired, Cars inspected, Conversion rate, CAC, ROAS, Contribution profit — two
 * to a row (one on phones). Each is Jan–Dec with one line per channel, future
 * months shaded, the selected period lit (`highlight`) and a hover tooltip. The
 * channel chips above focus one channel in every chart at once.
 */

/** "AED 1,200" / "− AED 300" (a true minus, outside the currency). */
const money = (v: number) => `${v < 0 ? '− ' : ''}AED ${Math.round(Math.abs(v)).toLocaleString('en-AE')}`
const moneyAxis = (v: number) => `${v < 0 ? '−' : ''}AED ${Math.abs(v) >= 1000 ? `${+(Math.abs(v) / 1000).toFixed(1)}k` : Math.abs(v)}`

interface MetricDef {
  key: TrendMetric
  label: string
  fmt: (v: number) => string
  axis: (v: number) => string
}

const METRICS: MetricDef[] = [
  { key: 'spend', label: 'Ad spend', fmt: money, axis: moneyAxis },
  { key: 'inquiries', label: 'Inquiries', fmt: (v) => String(Math.round(v)), axis: (v) => String(v) },
  { key: 'customers', label: 'Customers acquired', fmt: (v) => String(Math.round(v)), axis: (v) => String(v) },
  // Paid jobs from new customers, by the job's source (one booking = one car).
  { key: 'cars', label: 'Cars inspected', fmt: (v) => String(Math.round(v)), axis: (v) => String(v) },
  { key: 'conversion', label: 'Conversion rate', fmt: (v) => `${v.toFixed(1)}%`, axis: (v) => `${v}%` },
  { key: 'cac', label: 'CAC', fmt: money, axis: moneyAxis },
  { key: 'roas', label: 'ROAS', fmt: (v) => `${v.toFixed(2)}×`, axis: (v) => `${v}×` },
  // Can go below zero (a month whose spend beat what it brought in).
  { key: 'contribution', label: 'Contribution profit', fmt: money, axis: moneyAxis },
]
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** Below this many px per month the axis uses initials (J F M …). */
const FULL_MONTH_PX = 34

/** Four nice steps covering [min, max], always including 0. */
function niceScale(values: number[]): { lo: number; top: number; step: number } {
  const min = Math.min(0, ...values)
  const max = Math.max(0, ...values)
  if (max <= min) return { lo: 0, top: 4, step: 1 }
  const mag = 10 ** Math.floor(Math.log10((max - min) / 4))
  for (const m of [1, 2, 2.5, 5, 10, 20, 25, 50, 100]) {
    const step = m * mag
    const lo = Math.floor(min / step) * step
    if (lo + 4 * step >= max) return { lo, top: lo + 4 * step, step }
  }
  return { lo: min, top: max, step: (max - min) / 4 }
}

type Series = { key: AdChannel; label: string; color: ChartColor; values: (number | null)[] }

/**
 * One metric's Jan–Dec lines, drawn at the box's real width (1 SVG unit = 1px) so
 * the axis text stays legible at any size instead of shrinking with a scaled drawing.
 * `lit`: the selected period's month indexes (null = nothing faded).
 */
export function TrendChart({
  metric,
  series,
  year,
  currentMonth,
  lit,
  height = 240,
}: {
  metric: MetricDef
  series: Series[]
  year: number
  currentMonth: number
  lit: Set<number> | null
  height?: number
}) {
  const [hover, setHover] = useState<number | null>(null)
  const hasData = series.some((s) => s.values.some((v) => v !== null))
  const boxRef = useRef<HTMLDivElement>(null)
  const [boxW, setBoxW] = useState(520)
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setBoxW(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const W = Math.max(260, boxW)
  const narrow = W < 480
  const H = narrow ? Math.min(height, 170) : height
  const AX = narrow ? 50 : 60
  // Right inset leaves room for half of the "Dec" label (centred on the last point).
  const RX = 16
  const { lo, top, step } = niceScale(series.flatMap((s) => s.values.filter((v): v is number => v !== null)))
  const X = (i: number) => AX + (i * (W - AX - RX)) / 11
  const monthLabel = (mo: string) => ((W - AX - RX) / 11 < FULL_MONTH_PX ? mo[0] : mo)
  const Y = (v: number) => 8 + (H - 16) * (1 - (v - lo) / (top - lo))
  const faded = (i: number) => lit !== null && !lit.has(i)
  const litIdx = lit ? [...lit].sort((a, b) => a - b) : []
  const pathOf = (pts: (readonly [number, number])[]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
  const m = metric

  return (
    <div ref={boxRef} className="relative" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H + 26}`} className="block w-full" aria-label={`${m.label} by month`}>
        {currentMonth < 11 && (
          <rect
            x={currentMonth < 0 ? AX : (X(currentMonth) + X(currentMonth + 1)) / 2}
            y={0}
            width={W - 4 - (currentMonth < 0 ? AX : (X(currentMonth) + X(currentMonth + 1)) / 2)}
            height={H}
            className="fill-subtle"
            opacity={0.5}
          />
        )}
        {/* The selected period's months, behind everything (a Quarter's three). */}
        {litIdx.length > 0 && (
          <rect
            x={Math.max(AX, X(litIdx[0]) - (X(1) - X(0)) / 2)}
            y={0}
            width={Math.min(W - 4, X(litIdx[litIdx.length - 1]) + (X(1) - X(0)) / 2) - Math.max(AX, X(litIdx[0]) - (X(1) - X(0)) / 2)}
            height={H}
            className="fill-chart-1"
            opacity={0.07}
          />
        )}
        {[0, 1, 2, 3, 4].map((i) => {
          const v = top - i * step
          return (
            <g key={i}>
              {/* The zero line is the solid one (the bottom one unless values go negative). */}
              <line x1={AX} x2={W - RX} y1={Y(v)} y2={Y(v)} className="stroke-border" strokeWidth={1} opacity={Math.abs(v) < step / 1000 ? 1 : 0.6} />
              <text x={AX - 8} y={Y(v) + 4} textAnchor="end" className="fill-text-secondary text-[11px] font-medium">
                {hasData ? m.axis(+v.toFixed(2) || 0) : ''}
              </text>
            </g>
          )
        })}
        {MONTHS.map((mo, i) => (
          <text
            key={mo}
            x={X(i)}
            y={H + 20}
            textAnchor="middle"
            className={cn(
              'text-[11px]',
              lit?.has(i) ? 'fill-text-primary font-semibold' : i > currentMonth || faded(i) ? 'fill-text-muted font-medium opacity-50' : 'fill-text-secondary font-medium',
            )}
          >
            {monthLabel(mo)}
          </text>
        ))}
        {hover !== null && <line x1={X(hover)} x2={X(hover)} y1={0} y2={H} className="stroke-text-muted" strokeWidth={1} opacity={0.5} />}
        {series.map((s) => {
          const pts = s.values.map((v, i) => (v === null ? null : ([X(i), Y(v)] as const))).filter((p): p is readonly [number, number] => p !== null)
          if (pts.length === 0) return null
          // With a highlight, the whole line fades and the period's own stretch is redrawn on top.
          const litPts = lit ? s.values.map((v, i) => (v === null || !lit.has(i) ? null : ([X(i), Y(v)] as const))).filter((p): p is readonly [number, number] => p !== null) : []
          return (
            <g key={s.key}>
              <path d={pathOf(pts)} fill="none" className={STROKE[s.color]} strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" opacity={lit ? 0.3 : 1} />
              {litPts.length > 1 && <path d={pathOf(litPts)} fill="none" className={STROKE[s.color]} strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />}
              {s.values.map((v, i) =>
                v === null ? null : (
                  <circle
                    key={i}
                    cx={X(i)}
                    cy={Y(v)}
                    r={hover === i ? 5 : 3}
                    className={cn('fill-card', STROKE[s.color])}
                    strokeWidth={hover === i ? 2.5 : 1.75}
                    opacity={faded(i) && hover !== i ? 0.35 : 1}
                  />
                ),
              )}
            </g>
          )
        })}
        {/* hover capture columns */}
        {MONTHS.map((_, i) => (
          <rect key={i} x={X(i) - (W - AX) / 24} y={0} width={(W - AX) / 12} height={H} fill="transparent" onMouseEnter={() => setHover(i <= currentMonth ? i : null)} />
        ))}
      </svg>

      {!hasData && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-6">
          <p className="max-w-xs rounded-full border border-border bg-card px-3 py-1 text-center text-xs font-medium text-text-secondary">
            {series.length ? `No ${m.label.toLowerCase()} recorded in ${year} yet` : 'Pick at least one channel'}
          </p>
        </div>
      )}

      {hover !== null && hasData && (
        <div
          className="pointer-events-none absolute top-2 z-10 w-44 rounded-[10px] bg-text-primary px-3 py-2.5 text-xs shadow-lg"
          style={{ left: `clamp(0px, calc(${(X(hover) / W) * 100}% ${hover > 6 ? '- 12rem' : '+ 0.75rem'}), calc(100% - 11rem))` }}
        >
          <p className="mb-1.5 font-medium text-text-muted">
            {MONTHS[hover]} {year} · {m.label}
          </p>
          {series.map((s) => (
            <p key={s.key} className="flex items-center gap-2 py-0.5 text-background">
              <span className={cn('h-2 w-2 rounded-full', BG[s.color])} />
              <span className="font-medium">{s.label}</span>
              <span className="ml-auto font-semibold tabular-nums">{s.values[hover] === null ? '–' : m.fmt(s.values[hover]!)}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  )
}

export function ChannelTrends({
  trends,
  year,
  currentMonth,
  highlight,
  note,
}: {
  trends: Record<TrendMetric, Record<AdChannel, (number | null)[]>>
  year: number
  /** 0–11 index of the current month in `year`, 11 for past years, -1 for future years. */
  currentMonth: number
  /** The selected period's months (YYYY-MM) — a Quarter lights up its three, the rest fade. Empty / omitted = none faded. */
  highlight?: string[]
  /** Replaces the year after the title (e.g. "2026 · all-time totals above"). */
  note?: string
}) {
  // null = every channel; otherwise just that one, in every chart.
  const [focus, setFocus] = useState<AdChannel | null>(null)
  const on = (k: AdChannel) => focus === null || focus === k
  const lit = highlight?.length ? new Set(highlight.filter((k) => k.startsWith(`${year}-`)).map((k) => Number(k.slice(5, 7)) - 1)) : null

  return (
    <section>
      <div className="mb-2.5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary">Channel trends</h2>
          <p className="mt-0.5 text-[15px] font-semibold text-text-primary">
            {year} Google vs TikTok vs Meta
            {note && note !== String(year) && <span className="ml-2 text-[12.5px] font-normal text-text-secondary">{note.replace(`${year} · `, '')}</span>}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show channel">
          {AD_CHANNELS.map((c) => {
            const shown = on(c.key)
            const only = focus === c.key
            return (
              <button
                key={c.key}
                type="button"
                aria-pressed={only}
                title={only ? 'Show all channels' : `Show only ${c.label}`}
                onClick={() => setFocus((f) => (f === c.key ? null : c.key))}
                className={cn(
                  'inline-flex min-h-[36px] items-center gap-2 rounded-full border px-2.5 text-[12.5px] font-semibold transition-colors',
                  only ? 'border-text-primary bg-card text-text-primary ring-1 ring-text-primary' : shown ? 'border-border bg-card text-text-primary' : 'border-transparent bg-subtle text-text-muted',
                )}
              >
                <span className={cn('flex h-3.5 w-3.5 items-center justify-center rounded-[4px]', shown ? BG[c.color] : 'border-[1.5px] border-text-muted')}>
                  {shown && <Check size={10} strokeWidth={3.5} className="text-card" />}
                </span>
                {c.label}
              </button>
            )
          })}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-5">
        {METRICS.map((m) => (
          <div key={m.key} className="min-w-0 rounded-card-lg border border-border bg-card px-4 pb-3 pt-4 sm:px-5">
            <h3 className="mb-2 text-[13.5px] font-semibold text-text-primary">{m.label}</h3>
            <TrendChart
              metric={m}
              series={AD_CHANNELS.filter((c) => on(c.key)).map((c) => ({ key: c.key, label: c.label, color: c.color, values: trends[m.key][c.key] }))}
              year={year}
              currentMonth={currentMonth}
              lit={lit}
              height={180}
            />
          </div>
        ))}
      </div>
    </section>
  )
}
