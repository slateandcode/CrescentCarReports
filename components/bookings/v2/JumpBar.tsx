'use client'

import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

export type JumpItem = { id: string; label: string; count?: number }

/** The sections' scroll-mt-32 (128px) clears the 65px app header and this row. */
const BAND_TOP = 130

/**
 * A long page's parts, as one sticky row of chips under the page header. Tapping a
 * chip scrolls to its part; the chip of the part on screen stays lit as you scroll.
 * Only the parts the page rendered are passed in. `center`: centred on a laptop.
 */
export function JumpBar({ items, center = false }: { items: JumpItem[]; center?: boolean }) {
  const [active, setActive] = useState(items[0]?.id ?? '')
  // While a tapped jump scrolls, the sections it passes don't steal the highlight.
  const locked = useRef(false)
  const row = useRef<HTMLUListElement>(null)
  const ids = items.map((i) => i.id).join(',')

  useEffect(() => {
    const order = ids.split(',')
    let frame = 0
    const read = () => {
      frame = 0
      if (locked.current) return
      let on = order[0]
      for (const id of order) {
        const el = document.getElementById(id)
        if (el && el.getBoundingClientRect().top <= BAND_TOP + 8) on = id
      }
      // The last part may be too short to ever reach the row.
      if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) on = order[order.length - 1]
      setActive(on)
    }
    const queue = () => {
      frame ||= requestAnimationFrame(read)
    }
    queue()
    window.addEventListener('scroll', queue, { passive: true })
    window.addEventListener('resize', queue)
    return () => {
      window.removeEventListener('scroll', queue)
      window.removeEventListener('resize', queue)
      cancelAnimationFrame(frame)
    }
  }, [ids])

  // Phones: keep the lit chip in view inside the row (never scrolls the page).
  useEffect(() => {
    const ul = row.current
    const chip = ul?.querySelector<HTMLElement>('[aria-current]')
    if (!ul || !chip || ul.scrollWidth <= ul.clientWidth) return
    const [l, r] = [chip.offsetLeft - ul.offsetLeft, chip.offsetLeft - ul.offsetLeft + chip.offsetWidth]
    if (l < ul.scrollLeft || r > ul.scrollLeft + ul.clientWidth) ul.scrollTo({ left: l - 16, behavior: 'smooth' })
  }, [active])

  const jump = (id: string) => {
    const el = document.getElementById(id)
    if (!el) return
    setActive(id)
    locked.current = true
    const done = () => {
      clearTimeout(timer)
      window.removeEventListener('scrollend', done)
      locked.current = false
      setActive(id)
    }
    const timer = setTimeout(done, 2200)
    window.addEventListener('scrollend', done, { once: true })
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  }

  if (items.length < 2) return null
  return (
    <nav aria-label="Jump to" className="no-print sticky top-0 z-[25] -mx-4 border-b border-border bg-background px-4 py-2 sm:-mx-6 sm:px-6 md:top-[65px]">
      <ul ref={row} className={cn('flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', center && 'lg:justify-center')}>
        {items.map((i) => {
          const on = i.id === active
          return (
            <li key={i.id} className="shrink-0">
              <a
                href={`#${i.id}`}
                aria-current={on ? 'location' : undefined}
                onClick={(e) => {
                  e.preventDefault()
                  jump(i.id)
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
