import { cn } from '@/lib/utils'

/**
 * Dependency-free SVG charts for the owner dashboard. Colours are passed as
 * Tailwind colour names (e.g. "chart-1") so they follow the light/dark theme
 * through the --chart-* variables in globals.css. Every chart has an explicit
 * empty state: most series are null until the money modules exist, and a flat
 * "no data" line reads more honestly than a chart of zeros.
 */

export type ChartColor = 'chart-1' | 'chart-2' | 'chart-3' | 'chart-4' | 'chart-5' | 'chart-6' | 'chart-7' | 'chart-positive'

// Literal class names so Tailwind's scanner picks them up.
export const STROKE: Record<ChartColor, string> = {
  'chart-1': 'stroke-chart-1',
  'chart-2': 'stroke-chart-2',
  'chart-3': 'stroke-chart-3',
  'chart-4': 'stroke-chart-4',
  'chart-5': 'stroke-chart-5',
  'chart-6': 'stroke-chart-6',
  'chart-7': 'stroke-chart-7',
  'chart-positive': 'stroke-chart-positive',
}
export const BG: Record<ChartColor, string> = {
  'chart-1': 'bg-chart-1',
  'chart-2': 'bg-chart-2',
  'chart-3': 'bg-chart-3',
  'chart-4': 'bg-chart-4',
  'chart-5': 'bg-chart-5',
  'chart-6': 'bg-chart-6',
  'chart-7': 'bg-chart-7',
  'chart-positive': 'bg-chart-positive',
}
export const STOP: Record<ChartColor, string> = {
  'chart-1': 'text-chart-1',
  'chart-2': 'text-chart-2',
  'chart-3': 'text-chart-3',
  'chart-4': 'text-chart-4',
  'chart-5': 'text-chart-5',
  'chart-6': 'text-chart-6',
  'chart-7': 'text-chart-7',
  'chart-positive': 'text-chart-positive',
}

type Pt = [number, number]

/**
 * Monotone cubic (Fritsch–Carlson): a smooth line that passes exactly through
 * every point and never overshoots between them — so a chart can't show a dip
 * below a month's value (or a peak above it) that never happened.
 */
export function monotonePath(pts: Pt[]): string {
  const n = pts.length
  if (n < 2) return ''
  if (n === 2) return `M ${pts[0][0]} ${pts[0][1]} L ${pts[1][0]} ${pts[1][1]}`
  const dx = pts.slice(1).map((p, i) => p[0] - pts[i][0])
  const sl = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / (dx[i] || 1))
  const m = pts.map((_, i) => {
    if (i === 0) return sl[0]
    if (i === n - 1) return sl[n - 2]
    return sl[i - 1] * sl[i] <= 0 ? 0 : (sl[i - 1] + sl[i]) / 2
  })
  for (let i = 0; i < n - 1; i++) {
    if (sl[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = m[i] / sl[i]
    const b = m[i + 1] / sl[i]
    const h = a * a + b * b
    if (h > 9) {
      const t = 3 / Math.sqrt(h)
      m[i] = t * a * sl[i]
      m[i + 1] = t * b * sl[i]
    }
  }
  let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i]
    const [x1, y1] = pts[i + 1]
    const h = (x1 - x0) / 3
    d += ` C ${(x0 + h).toFixed(1)} ${(y0 + m[i] * h).toFixed(1)} ${(x1 - h).toFixed(1)} ${(y1 - m[i + 1] * h).toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`
  }
  return d
}

const hasData = (v: (number | null)[]) => v.filter((x) => x !== null).length >= 2

/** Trailing run of real values; nulls before the first value are dropped. */
function points(values: (number | null)[], w: number, h: number, max: number, min = 0, pad = 3): Pt[] {
  const step = w / Math.max(1, values.length - 1)
  const range = max - min || 1
  return values.flatMap((v, i) => (v === null ? [] : [[i * step, pad + (h - 2 * pad) * (1 - (v - min) / range)] as Pt]))
}

export function Sparkline({ values, color, id }: { values: (number | null)[]; color: ChartColor; id: string }) {
  const W = 92
  const H = 36
  if (!hasData(values)) {
    return (
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden className="block h-7 w-full">
        <line x1="0" x2={W} y1={H - 4} y2={H - 4} className="stroke-border" strokeWidth="2" strokeDasharray="4 4" />
      </svg>
    )
  }
  const nums = values.filter((v): v is number => v !== null)
  const pts = points(values, W, H, Math.max(...nums), Math.min(...nums))
  const line = monotonePath(pts)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden className={cn('block h-7 w-full', STOP[color])}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.18" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L ${pts[pts.length - 1][0]} ${H} L ${pts[0][0]} ${H} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" className={STROKE[color]} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

export interface StackedBar {
  label: string
  title: string
  parts: { value: number; color: ChartColor }[]
  highlight?: boolean
}

/** Vertical stacked bars; parts stack bottom-up in array order. */
export function StackedBars({ bars, height = 150 }: { bars: StackedBar[]; height?: number }) {
  const max = Math.max(1, ...bars.map((b) => b.parts.reduce((s, p) => s + p.value, 0)))
  // A month's days: hairline gaps so 31 bars fit a third-width card.
  const dense = bars.length > 14
  return (
    <div className={cn('flex items-end', dense ? 'gap-[2px] pb-3' : 'gap-1.5 sm:gap-2.5')}>
      {bars.map((b, i) => (
        <div key={i} className="flex min-w-0 flex-1 flex-col items-center gap-2" title={b.title}>
          <div className={cn('flex w-full flex-col-reverse gap-0.5 overflow-hidden bg-subtle', dense ? 'rounded-[3px]' : 'rounded-md', bars.length <= 4 && 'max-w-[64px]')} style={{ height }}>
            {b.parts.map((p, j) =>
              p.value > 0 ? (
                <div key={j} className={BG[p.color]} style={{ height: `${Math.max(2, (p.value / max) * 100)}%` }} />
              ) : null,
            )}
          </div>
          <span className={cn('flex h-4 justify-center whitespace-nowrap font-medium tabular-nums', dense ? 'text-[9.5px]' : 'text-[11px]', dense && i % 2 === 1 && 'translate-y-3', b.highlight ? 'text-text-primary' : 'text-text-secondary')}>{b.label}</span>
        </div>
      ))}
    </div>
  )
}

export interface DonutSegment {
  label: string
  value: number | null
  color: ChartColor
}

export function Donut({
  segments,
  size = 150,
  thickness = 0.32,
  center,
  centerLabel,
}: {
  segments: DonutSegment[]
  size?: number
  /** Ring thickness as a fraction of the radius. */
  thickness?: number
  center: string
  centerLabel: string
}) {
  const total = segments.reduce((s, x) => s + (x.value ?? 0), 0)
  const r = 50 - (50 * thickness) / 2
  const sw = 50 * thickness
  const C = 2 * Math.PI * r
  const gap = total > 0 && segments.filter((s) => (s.value ?? 0) > 0).length > 1 ? 1.2 : 0
  let offset = 0
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="-rotate-90" aria-hidden>
        <circle cx="50" cy="50" r={r} fill="none" className="stroke-subtle" strokeWidth={sw} />
        {total > 0 &&
          segments.map((s) => {
            const v = s.value ?? 0
            if (v <= 0) return null
            const len = (v / total) * C
            const el = (
              <circle
                key={s.label}
                cx="50"
                cy="50"
                r={r}
                fill="none"
                className={STROKE[s.color]}
                strokeWidth={sw}
                strokeDasharray={`${Math.max(0.01, len - gap)} ${C}`}
                strokeDashoffset={-offset}
              />
            )
            offset += len
            return el
          })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[22px] font-semibold leading-none tracking-tight text-text-primary tabular-nums">{center}</span>
        <span className="mt-1 text-[11px] font-medium text-text-muted">{centerLabel}</span>
      </div>
    </div>
  )
}

/** Horizontal proportion bar; renders an empty track when nothing is known. */
export function SplitBar({ parts, className }: { parts: { value: number | null; color: ChartColor }[]; className?: string }) {
  const known = parts.every((p) => p.value !== null) && parts.some((p) => (p.value ?? 0) > 0)
  if (!known) return <div className={cn('h-3 rounded bg-subtle', className)} />
  return (
    <div className={cn('flex h-3 gap-[3px]', className)}>
      {parts.map((p, i) =>
        (p.value ?? 0) > 0 ? <div key={i} className={cn('rounded', BG[p.color])} style={{ flexGrow: p.value! }} /> : null,
      )}
    </div>
  )
}

export function Swatch({ color }: { color: ChartColor }) {
  return <span className={cn('h-2.5 w-2.5 shrink-0 rounded-[3px]', BG[color])} />
}
