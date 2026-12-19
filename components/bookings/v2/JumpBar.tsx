'use client'

import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

export type JumpItem = { id: string; label: string; count?: number }

/** Below the 65px app header — the sections' scroll-mt-32 (128px) clears both. */
const BAND_TOP = 130

/**
 * The Bookings page runs long on a phone (quick availability, the waiting
 * lanes, the team schedule, every booking). One sticky row of chips under the
 * page header jumps to each part; the chip of the part on screen stays lit as
 * you scroll. Only the parts this page rendered are passed in.
 */
export function JumpBar({ items }: { items: JumpItem[] }) {
  const [active, setActive] = useState(items[0]?.id ?? '')
  // While a tapped jump scrolls, the sections it passes don't steal the highlight.
  const lockUntil = useRef(0)
  const ids = items.map((i) => i.id).join(',')

  useEffect(() => {
    const order = ids.split(',')
    const els = order.map((id) => document.getElementById(id)).filter((el): el is HTMLElement => Boolean(el))
    if (!els.length) return
    const inBand = new Set<string>()
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) inBand.add(e.target.id)
          else inBand.delete(e.target.id)
        }
        if (performance.now() < lockUntil.current) return
        // The first part (in page order) crossing the band under the bar; in a gap, keep the last one.
        const first = order.find((id) => inBand.has(id))
        if (first) setActive(first)
      },
      { rootMargin: `-${BAND_TOP}px 0px -55% 0px` },
    )
    for (const el of els) io.observe(el)
    return () => io.disconnect()
  }, [ids])

  // `at`: the tap's timestamp (same clock as performance.now()).
  const jump = (id: string, at: number) => {
    const el = document.getElementById(id)
    if (!el) return
    setActive(id)
    lockUntil.current = at + 900
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  }

  if (items.length < 2) return null
  return (
    <nav
      aria-label="Jump to"
      className="no-print sticky top-0 z-20 md:top-[65px] -mx-4 border-b border-border bg-background/90 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6"
    >
      <ul className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((i) => {
          const on = i.id === active
          return (
            <li key={i.id} className="shrink-0">
              <a
                href={`#${i.id}`}
                aria-current={on ? 'location' : undefined}
                onClick={(e) => {
                  e.preventDefault()
                  jump(i.id, e.timeStamp)
                }}
                className={cn(
                  'inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold transition-colors',
                  on ? 'border-accent/50 bg-accent/10 text-text-primary' : 'border-border bg-card text-text-secondary hover:bg-subtle hover:text-text-primary',
                )}
              >
                {i.label}
                {i.count != null && (
                  <span className={cn('rounded-full px-1.5 py-px text-[11.5px] tabular-nums', i.count > 0 ? 'bg-chart-2/15 text-text-primary' : 'bg-subtle text-text-muted')}>
                    {i.count}
                  </span>
                )}
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/**
 * A list that shows its first `limit` rows and a "Show all" under them. Rows
 * come pre-rendered from the server; only the toggle runs here, so a board
 * refresh keeps it open.
 */
export function ShowFirst({ rows, limit, className, noun = 'entries' }: { rows: React.ReactNode[]; limit: number; className?: string; noun?: string }) {
  const [open, setOpen] = useState(false)
  const cut = rows.length > limit
  return (
    <>
      <ul className={className}>{open || !cut ? rows : rows.slice(0, limit)}</ul>
      {cut && (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="-mb-1 mt-0.5 inline-flex min-h-9 items-center rounded-lg px-1.5 text-[12.5px] font-semibold text-chart-1 hover:bg-subtle"
        >
          {open ? `Show the latest ${limit}` : `Show all ${rows.length} ${noun}`}
        </button>
      )}
    </>
  )
}
