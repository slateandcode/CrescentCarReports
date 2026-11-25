'use client'

import { useState } from 'react'
import { BG, type ChartColor } from '@/components/home/charts'
import { cn } from '@/lib/utils'

/** One month of the chart, already divided per inspection (server-side). */
export interface PerInspectionMonth {
  month: string
  /** "Jan" */
  short: string
  /** "January 2026" */
  long: string
  cars: number
  /** Operating cost per inspection; null = no inspections / a future month. */
  perCar: number | null
  /** The month's operating costs in total (AED). */
  total: number
  future: boolean
  highlight: boolean
  /** Per-inspection value of each group, with the categories inside it. */
  groups: { key: string; value: number; parts: { label: string; value: number }[] }[]
}

export interface PerInspectionGroup {
  key: string
  label: string
  sub: string
  color: ChartColor
}

const aed = (v: number) => `AED ${Math.round(v).toLocaleString('en-AE')}`
const aed2 = (v: number) => `AED ${v.toLocaleString('en-AE', { maximumFractionDigits: v < 10 ? 2 : 0 })}`

/**
 * "Operating cost per inspection", made readable: four groups instead of ten
 * categories, stacked heaviest at the bottom, the figure on top of every bar, and a hover (tap on phones) card
 * with the month's breakdown — each group, what it's made of, cars and the total.
 */
export function PerInspectionChart({ months, groups, sub }: { months: PerInspectionMonth[]; groups: PerInspectionGroup[]; sub: string }) {
  const known = months.filter((m) => m.perCar !== null)
  const max = Math.max(1, ...known.map((m) => m.perCar!))
  const avg = known.length ? known.reduce((a, m) => a + m.total, 0) / Math.max(1, known.reduce((a, m) => a + m.cars, 0)) : null
  // The month the card describes: hovered/tapped, else the latest month with inspections.
  const latest = known.at(-1)?.month ?? null
  const [picked, setPicked] = useState<string | null>(null)
  const shown = months.find((m) => m.month === (picked ?? latest)) ?? null
  const color = (k: string) => groups.find((g) => g.key === k)?.color ?? 'chart-4'
  // Legend: the year's heaviest group first (per-inspection values summed over the months shown).
  const yearWeight = (k: string) => known.reduce((a, m) => a + (m.groups.find((g) => g.key === k)?.value ?? 0) * m.cars, 0)
  const legend = [...groups].sort((a, b) => yearWeight(b.key) - yearWeight(a.key))

  return (
    <section className="rounded-card-lg border border-border bg-card p-5 sm:p-[22px]">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div>
          <h2 className="text-base font-semibold leading-tight text-text-primary">Operating cost per inspection</h2>
          <p className="mt-1 text-[12.5px] text-text-secondary">{sub}</p>
        </div>
        {avg !== null && (
          <div className="sm:text-right">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-secondary">Average</p>
            <p className="text-[20px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">{aed(avg)}</p>
            <p className="text-[11.5px] text-text-secondary">per inspection</p>
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
        {legend.map((g) => (
          <span key={g.key} className="flex items-center gap-1.5 text-[12px] text-text-secondary" title={g.sub}>
            <span className={cn('h-2.5 w-2.5 rounded-[3px]', BG[g.color])} />
            {g.label}
          </span>
        ))}
      </div>

      <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_260px] lg:items-end">
        {/* Bars: the figure on top, the month under; hover or tap one for its breakdown. */}
        <div className="flex items-end gap-1 sm:gap-2" onMouseLeave={() => setPicked(null)}>
          {months.map((m) => {
            const on = shown?.month === m.month
            const h = m.perCar === null ? 0 : (m.perCar / max) * 100
            return (
              <button
                key={m.month}
                type="button"
                disabled={m.perCar === null}
                onMouseEnter={() => m.perCar !== null && setPicked(m.month)}
                onFocus={() => m.perCar !== null && setPicked(m.month)}
                onClick={() => m.perCar !== null && setPicked(m.month)}
                aria-label={m.perCar === null ? `${m.long}: ${m.future ? 'not yet' : 'no inspections'}` : `${m.long}: ${aed(m.perCar)} per inspection`}
                aria-pressed={on}
                className="group flex min-w-0 flex-1 flex-col items-center gap-1.5 disabled:cursor-default"
              >
                <span className={cn('h-4 whitespace-nowrap text-[10.5px] font-semibold tabular-nums sm:text-[11.5px]', on ? 'text-text-primary' : 'text-text-secondary', m.perCar === null && 'opacity-0')}>
                  {m.perCar === null ? '–' : Math.round(m.perCar)}
                </span>
                <span className="flex h-[160px] w-full items-end rounded-md bg-subtle/60">
                  <span
                    className={cn('flex w-full flex-col-reverse gap-px overflow-hidden rounded-md transition-opacity', shown && !on && 'opacity-45', on && 'ring-2 ring-text-primary/70')}
                    style={{ height: `${Math.max(m.perCar === null ? 0 : 3, h)}%` }}
                  >
                    {/* Heaviest at the bottom: the stack grows upwards (flex-col-reverse), biggest first. */}
                    {[...m.groups].sort((a, b) => b.value - a.value).map((g) =>
                      g.value > 0 ? <span key={g.key} className={BG[color(g.key)]} style={{ height: `${(g.value / (m.perCar || 1)) * 100}%`, minHeight: 2 }} /> : null,
                    )}
                  </span>
                </span>
                <span className={cn('text-[11px] font-medium', on || m.highlight ? 'text-text-primary' : 'text-text-secondary', m.future && 'opacity-50')}>{m.short}</span>
              </button>
            )
          })}
        </div>

        {/* The picked month, spelled out. */}
        {shown && shown.perCar !== null && (
          <div className="rounded-xl border border-border bg-subtle/40 p-4" aria-live="polite">
            <p className="text-[12px] font-semibold text-text-secondary">{shown.long}</p>
            <p className="mt-0.5 text-[22px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">
              {aed(shown.perCar)} <span className="text-[13px] font-medium text-text-secondary">per inspection</span>
            </p>
            <p className="text-[12px] text-text-secondary tabular-nums">
              {aed(shown.total)} total · {shown.cars} car{shown.cars === 1 ? '' : 's'}
            </p>
            <ul className="mt-3 space-y-2.5">
              {shown.groups
                .filter((g) => g.value > 0)
                .sort((a, b) => b.value - a.value)
                .map((g) => {
                  const meta = groups.find((x) => x.key === g.key)
                  return (
                    <li key={g.key}>
                      <div className="flex items-center gap-2 text-[13px]">
                        <span className={cn('h-2.5 w-2.5 shrink-0 rounded-[3px]', BG[color(g.key)])} />
                        <span className="min-w-0 flex-1 font-medium text-text-primary">{meta?.label ?? g.key}</span>
                        <span className="font-semibold tabular-nums text-text-primary">{aed2(g.value)}</span>
                      </div>
                      {g.parts.filter((p) => p.value > 0).length > 1 && (
                        <p className="ml-[18px] mt-0.5 text-[11.5px] leading-snug text-text-secondary">
                          {g.parts
                            .filter((p) => p.value > 0)
                            .map((p) => `${p.label} ${aed2(p.value)}`)
                            .join(' · ')}
                        </p>
                      )}
                    </li>
                  )
                })}
            </ul>
            <p className="mt-3 text-[11px] text-text-muted">Hover or tap a bar to see another month.</p>
          </div>
        )}
      </div>
    </section>
  )
}
