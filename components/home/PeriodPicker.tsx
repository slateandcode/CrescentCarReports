'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import type { PeriodKind } from '@/lib/overview'
import { monthHref, periodHref } from '@/lib/period-href'
import { cn } from '@/lib/utils'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (m: number) => String(m).padStart(2, '0')
/** The year grid starts here, whatever the data: a short list, not every year back to the first record. */
const YEAR_GRID_FROM = 2020
const idx = (y: number, m: number) => y * 12 + m
const parse = (s: string) => ({ y: Number(s.slice(0, 4)), m: Number(s.slice(5, 7)) })

/**
 * The period label in the stepper, as a button that opens a picker: a month
 * grid, a quarter grid or a year list depending on the active tab. Options
 * outside min…max (first month with data → now) are disabled. `monthOnly`
 * pages (Payroll) link with a bare `?m=` instead of `?period=month&m=`.
 */
export function PeriodPicker({
  kind,
  anchor,
  label,
  min,
  max,
  basePath = '/dashboard',
  monthOnly = false,
}: {
  basePath?: string
  monthOnly?: boolean
  kind: Exclude<PeriodKind, 'all'>
  anchor: string
  label: string
  min: string
  max: string
}) {
  const href = (k: Exclude<PeriodKind, 'all'>, m: string) => (monthOnly ? monthHref(m, basePath) : periodHref(k, m, basePath))
  const a = parse(anchor)
  const lo = parse(min)
  const hi = parse(max)
  const [open, setOpen] = useState(false)
  const [year, setYear] = useState(a.y)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const toggle = () => {
    if (!open) setYear(a.y) // reopen on the selected year, not wherever it was left
    setOpen((o) => !o)
  }

  // A month/quarter/year is pickable when any of its months is in range.
  const pickable = (y: number, fromM: number, toM: number) => idx(y, toM) >= idx(lo.y, lo.m) && idx(y, fromM) <= idx(hi.y, hi.m)
  // Link target: the latest in-range month of the option, so a quarter or year
  // that is still running lands on the current month rather than the future.
  const target = (y: number, fromM: number, toM: number) => {
    const end = Math.min(idx(y, toM), idx(hi.y, hi.m))
    const m = ((end - 1) % 12) + 1
    return `${Math.floor((end - 1) / 12)}-${pad(m)}`
  }

  const cell = (selected: boolean, current: boolean, disabled: boolean) =>
    cn(
      'relative flex h-10 items-center justify-center rounded-[10px] text-[13px] transition-colors',
      selected && 'bg-chart-1 font-semibold text-background',
      !selected && !disabled && 'font-medium text-text-primary hover:bg-subtle',
      disabled && 'cursor-default font-medium text-text-muted opacity-40',
      current && !selected && 'ring-1 ring-inset ring-border-hover',
    )

  const option = (key: string, text: string, href: string, selected: boolean, current: boolean, disabled: boolean) =>
    disabled ? (
      <span key={key} className={cell(false, false, true)} aria-disabled>
        {text}
      </span>
    ) : (
      <Link key={key} href={href} onClick={() => setOpen(false)} aria-current={selected ? 'date' : undefined} className={cell(selected, current, false)}>
        {text}
      </Link>
    )

  const yearNav = (
    <div className="mb-2 flex items-center justify-between px-1">
      <button
        type="button"
        onClick={() => setYear((y) => y - 1)}
        disabled={year <= lo.y}
        aria-label="Previous year"
        className="flex h-8 w-8 items-center justify-center rounded-lg text-text-secondary hover:bg-subtle hover:text-text-primary disabled:pointer-events-none disabled:opacity-30"
      >
        <ChevronLeft size={16} />
      </button>
      <span className="text-sm font-semibold text-text-primary tabular-nums">{year}</span>
      <button
        type="button"
        onClick={() => setYear((y) => y + 1)}
        disabled={year >= hi.y}
        aria-label="Next year"
        className="flex h-8 w-8 items-center justify-center rounded-lg text-text-secondary hover:bg-subtle hover:text-text-primary disabled:pointer-events-none disabled:opacity-30"
      >
        <ChevronRight size={16} />
      </button>
    </div>
  )

  const aq = Math.floor((a.m - 1) / 3)
  const hq = Math.floor((hi.m - 1) / 3)

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="flex h-9 min-w-[132px] items-center justify-center gap-1.5 rounded-[10px] px-2 text-[13px] font-semibold text-text-primary transition-colors hover:bg-subtle"
      >
        {label}
        <ChevronDown size={14} className={cn('text-text-muted transition-transform duration-150', open && 'rotate-180')} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={`Choose ${kind}`}
          // Phones: the stepper wraps to the left edge, so open rightwards; wider
          // screens keep it at the header's right edge, so open leftwards.
          className="absolute left-0 top-full z-30 mt-2 w-[272px] origin-top-left animate-scale-in sm:left-auto sm:right-0 sm:origin-top-right rounded-2xl border border-border bg-card p-3 shadow-[0_12px_40px_rgba(0,0,0,0.18)]"
        >
          {kind === 'month' && (
            <>
              {yearNav}
              <div className="grid grid-cols-3 gap-1">
                {MONTHS.map((name, i) => {
                  const m = i + 1
                  return option(
                    name,
                    name,
                    href('month', `${year}-${pad(m)}`),
                    year === a.y && m === a.m,
                    year === hi.y && m === hi.m,
                    !pickable(year, m, m),
                  )
                })}
              </div>
            </>
          )}

          {kind === 'quarter' && (
            <>
              {yearNav}
              <div className="grid grid-cols-2 gap-1">
                {[0, 1, 2, 3].map((q) => {
                  const from = q * 3 + 1
                  const to = from + 2
                  return option(
                    `q${q}`,
                    `Q${q + 1} · ${MONTHS[from - 1]}–${MONTHS[to - 1]}`,
                    href('quarter', target(year, from, to)),
                    year === a.y && q === aq,
                    year === hi.y && q === hq,
                    !pickable(year, from, to),
                  )
                })}
              </div>
            </>
          )}

          {kind === 'year' && (
            <div className="grid grid-cols-3 gap-1">
              {/* A short, fixed list (Fahad): YEAR_GRID_FROM to this year, years before the first data greyed out. */}
              {Array.from({ length: Math.max(1, hi.y - YEAR_GRID_FROM + 1) }, (_, i) => Math.min(YEAR_GRID_FROM, hi.y) + i).map((y) =>
                option(String(y), String(y), href('year', target(y, 1, 12)), y === a.y, y === hi.y, !pickable(y, 1, 12)),
              )}
            </div>
          )}

          <div className="mt-3 border-t border-border pt-2">
            <Link
              href={href(kind, max)}
              onClick={() => setOpen(false)}
              className="flex h-9 items-center justify-center rounded-[10px] text-[13px] font-semibold text-chart-1 hover:bg-subtle"
            >
              {kind === 'month' ? 'This month' : kind === 'quarter' ? 'This quarter' : 'This year'}
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}
