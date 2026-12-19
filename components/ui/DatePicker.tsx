'use client'

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Themed date picker (replaces the browser's native popup, which ignores the
 * app theme). Value is a plain YYYY-MM-DD string, like <input type="date">.
 * Week starts Monday. Keyboard: arrows move a day / week, Enter picks, Esc
 * closes. The calendar floats over the page (a portal, fixed to the field), so a
 * card's overflow-hidden or a dialog's scroll area never cuts it off — it opens
 * upwards when there's no room below.
 */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`
const parts = (v: string) => ({ y: Number(v.slice(0, 4)), m: Number(v.slice(5, 7)) - 1, d: Number(v.slice(8, 10)) })
/** Shift a YYYY-MM-DD by whole days (UTC maths, so no timezone drift). */
export const shiftDay = (v: string, n: number) => {
  const { y, m, d } = parts(v)
  return new Date(Date.UTC(y, m, d + n)).toISOString().slice(0, 10)
}
/** "Wed 7 Oct 2026" */
export const formatDay = (v: string, withYear = true) =>
  new Date(`${v}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' })

export function DatePicker({
  value,
  onChange,
  max,
  min,
  label = 'Date',
  className,
  buttonClassName,
  display,
}: {
  value: string
  onChange: (v: string) => void
  max?: string
  min?: string
  label?: string
  className?: string
  /** Extra classes for the field itself (e.g. a compact row's height). */
  buttonClassName?: string
  /** Shown instead of the full date, without the calendar icon (the middle of a day stepper). */
  display?: string
}) {
  const [open, setOpen] = useState(false)
  // The month on screen and the keyboard-focused day.
  const [view, setView] = useState(() => parts(value))
  const [focus, setFocus] = useState(value)
  const root = useRef<HTMLDivElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<CSSProperties | null>(null)

  // Pin the floating calendar to the field; follow it on scroll / resize.
  useLayoutEffect(() => {
    // Closed: nothing to place (a reopen re-measures before it paints).
    if (!open) return
    const position = () => {
      const b = root.current?.querySelector('button')?.getBoundingClientRect()
      if (!b) return
      const H = 372
      const W = 284
      const below = window.innerHeight - b.bottom
      const up = below < H + 12 && b.top > below
      setPlace({
        position: 'fixed',
        left: Math.max(8, Math.min(b.left, window.innerWidth - W - 8)),
        ...(up ? { bottom: window.innerHeight - b.top + 8 } : { top: b.bottom + 8 }),
      })
    }
    position()
    window.addEventListener('scroll', position, true)
    window.addEventListener('resize', position)
    return () => {
      window.removeEventListener('scroll', position, true)
      window.removeEventListener('resize', position)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => {
      const t = e.target as Node
      if (!root.current?.contains(t) && !pop.current?.contains(t)) setOpen(false)
    }
    document.addEventListener('mousedown', down)
    // Move keyboard focus into the grid once it renders.
    const t = setTimeout(() => grid.current?.querySelector<HTMLButtonElement>('[data-focus="true"]')?.focus(), 0)
    return () => {
      document.removeEventListener('mousedown', down)
      clearTimeout(t)
    }
  }, [open])

  const allowed = (v: string) => (!max || v <= max) && (!min || v >= min)
  const toggle = () => {
    setView(parts(value))
    setFocus(value)
    setOpen((o) => !o)
  }
  const pick = (v: string) => {
    if (!allowed(v)) return
    onChange(v)
    setOpen(false)
  }
  const moveFocus = (n: number) => {
    const next = shiftDay(focus, n)
    if (!allowed(next)) return
    setFocus(next)
    setView({ ...parts(next), d: 1 })
    setTimeout(() => grid.current?.querySelector<HTMLButtonElement>(`[data-day="${next}"]`)?.focus(), 0)
  }
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]
    if (step) {
      e.preventDefault()
      moveFocus(step)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
      // Back to the field that opened it, so keyboard users don't lose their place.
      root.current?.querySelector<HTMLButtonElement>('button')?.focus()
    }
  }

  // 6 weeks, Monday first.
  const first = new Date(Date.UTC(view.y, view.m, 1))
  const lead = (first.getUTCDay() + 6) % 7
  const cells = Array.from({ length: 42 }, (_, i) => new Date(Date.UTC(view.y, view.m, 1 - lead + i)).toISOString().slice(0, 10))
  // Dubai's date (UTC would still be "yesterday" between midnight and 4 am), capped at max.
  const dubai = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const today = max && max < dubai ? max : dubai
  const prevMonth = iso(view.m === 0 ? view.y - 1 : view.y, (view.m + 11) % 12, 1)
  const nextMonth = iso(view.m === 11 ? view.y + 1 : view.y, (view.m + 1) % 12, 1)
  const canPrev = !min || shiftDay(iso(view.y, view.m, 1), -1) >= min
  const canNext = !max || nextMonth <= max

  return (
    <div ref={root} className={cn('relative', className)}>
      <button
        type="button"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${formatDay(value)}`}
        className={cn(
          'flex h-[42px] w-full items-center gap-2.5 rounded-input border bg-card px-3 text-left text-[13px] font-medium text-text-primary transition-colors',
          open ? 'border-chart-1' : 'border-border hover:border-border-hover',
          buttonClassName,
        )}
      >
        {display === undefined && <CalendarDays size={15} className="shrink-0 text-text-muted" />}
        <span className="truncate">{display ?? formatDay(value)}</span>
      </button>

      {open &&
        place &&
        createPortal(
          <div
            ref={pop}
            role="dialog"
            aria-label={label}
            onKeyDown={onKey}
            style={place}
            className="z-[70] w-[284px] animate-scale-in rounded-2xl border border-border bg-card p-3 shadow-[0_12px_40px_rgba(0,0,0,0.22)]"
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-[13.5px] font-semibold text-text-primary">
                {MONTHS[view.m]} {view.y}
              </span>
              <span className="flex gap-1">
                {[
                  { to: prevMonth, ok: canPrev, Icon: ChevronLeft, name: 'Previous month' },
                  { to: nextMonth, ok: canNext, Icon: ChevronRight, name: 'Next month' },
                ].map(({ to, ok, Icon, name }) => (
                  <button
                    key={name}
                    type="button"
                    aria-label={name}
                    disabled={!ok}
                    onClick={() => setView(parts(to))}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-subtle hover:text-text-primary disabled:pointer-events-none disabled:opacity-30"
                  >
                    <Icon size={15} />
                  </button>
                ))}
              </span>
            </div>

            <div className="grid grid-cols-7 pb-1">
              {DAYS.map((d) => (
                <span key={d} className="py-1 text-center text-[11px] font-semibold text-text-muted">
                  {d}
                </span>
              ))}
            </div>
            <div ref={grid} role="grid" className="grid grid-cols-7 gap-y-0.5">
              {cells.map((c) => {
                const inMonth = parts(c).m === view.m
                const selected = c === value
                const isToday = c === today
                const ok = allowed(c)
                return (
                  <button
                    key={c}
                    type="button"
                    data-day={c}
                    data-focus={c === focus}
                    tabIndex={c === focus ? 0 : -1}
                    disabled={!ok}
                    onClick={() => pick(c)}
                    aria-pressed={selected}
                    aria-label={formatDay(c)}
                    className={cn(
                      'mx-auto flex h-9 w-9 items-center justify-center rounded-[10px] text-[13px] tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-chart-1/60',
                      selected
                        ? 'bg-chart-1 font-semibold text-card'
                        : cn(
                            'font-medium hover:bg-subtle',
                            inMonth ? 'text-text-primary' : 'text-text-muted',
                            isToday && 'ring-1 ring-inset ring-chart-1',
                          ),
                      !ok && 'pointer-events-none opacity-30',
                    )}
                  >
                    {parts(c).d}
                  </button>
                )
              })}
            </div>

            <div className="mt-2 flex gap-1.5 border-t border-border pt-2.5">
              {[
                ['Today', today],
                ['Yesterday', shiftDay(today, -1)],
              ].map(([l, v]) => (
                <button
                  key={l}
                  type="button"
                  disabled={!allowed(v)}
                  onClick={() => pick(v)}
                  className="rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold text-chart-1 transition-colors hover:bg-subtle disabled:opacity-40"
                >
                  {l}
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
