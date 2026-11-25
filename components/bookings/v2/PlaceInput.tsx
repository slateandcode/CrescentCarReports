'use client'

import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Check, Link2, MapPin, Search } from 'lucide-react'
import { areaKey, knownAreas, regionOf, type Region } from '@/lib/travel'
import { cn } from '@/lib/utils'

const EMIRATE: Record<Region, string> = {
  dubai: 'Dubai',
  sharjah: 'Sharjah',
  ajman: 'Ajman',
  uaq: 'Umm Al Quwain',
  rak: 'Ras Al Khaimah',
  abudhabi: 'Abu Dhabi',
  fujairah: 'Fujairah',
  alain: 'Al Ain',
}
const AREAS = knownAreas().map((name) => ({ name, emirate: EMIRATE[regionOf(name)] }))
// A Google Maps link (full or short) or plain "lat, lng" — an exact pin the booking check reads.
const MAPS = /(maps\.app\.goo\.gl|goo\.gl\/maps|google\.[a-z.]+\/maps|maps\.google\.)|^\s*-?\d{1,2}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}\s*$/i
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/**
 * The inspection location, typed cleaner and more precisely (Fahad): as you
 * type it suggests the areas the travel model knows (exact drive times), says
 * at once when a pasted Google Maps link / coordinates is an exact pin, and
 * otherwise that the place will be found on the map when checked. No new
 * service — the suggestions are the app's own area list (lib/travel.ts); the
 * resolving still happens on check (lib/place-ai.ts). The list floats over the
 * page (a portal) so the card it sits in never clips it.
 */
export function PlaceInput({
  value,
  onChange,
  placeholder = 'Area, building or Maps link',
  className,
  boxClassName,
  hint = true,
  autoFocus,
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  className?: string
  /** Replaces the field box's look (v591 Quick availability). */
  boxClassName?: string
  /** The one-line "known area / map pin / found on check" note under the field. */
  hint?: boolean
  autoFocus?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [place, setPlace] = useState<CSSProperties | null>(null)
  const box = useRef<HTMLSpanElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const id = useId()

  const link = MAPS.test(value)
  const known = !link && value.trim() ? areaKey(value) : null
  const matches = useMemo(() => {
    const q = norm(value)
    if (!q || MAPS.test(value)) return []
    const starts = AREAS.filter((a) => norm(a.name).startsWith(q))
    const has = AREAS.filter((a) => !norm(a.name).startsWith(q) && norm(`${a.name} ${a.emirate}`).includes(q))
    return [...starts, ...has].slice(0, 7)
  }, [value])
  // Nothing worth suggesting once the text already is that area.
  const shown = open && matches.length > 0 && !(matches.length === 1 && norm(value).startsWith(norm(matches[0].name)) && norm(value).length > norm(matches[0].name).length)

  useLayoutEffect(() => {
    if (!shown) return
    const position = () => {
      const b = box.current?.getBoundingClientRect()
      if (!b) return
      const below = window.innerHeight - b.bottom
      const up = below < 240 && b.top > below
      setPlace({ position: 'fixed', left: b.left, width: b.width, maxHeight: Math.min(300, (up ? b.top : below) - 16), ...(up ? { bottom: window.innerHeight - b.top + 6 } : { top: b.bottom + 6 }) })
    }
    position()
    window.addEventListener('scroll', position, true)
    window.addEventListener('resize', position)
    return () => {
      window.removeEventListener('scroll', position, true)
      window.removeEventListener('resize', position)
    }
  }, [shown])

  const pick = (i: number) => {
    const a = matches[i]
    if (!a) return
    onChange(a.name.toLowerCase().includes(a.emirate.toLowerCase()) ? a.name : `${a.name}, ${a.emirate}`)
    setOpen(false)
  }

  return (
    <div className={cn('min-w-0', className)}>
      <span ref={box} className={cn('flex items-center gap-2 focus-within:border-chart-1', boxClassName ?? 'h-10 rounded-lg border border-border bg-card px-3')}>
        {link ? <Link2 size={14} className="shrink-0 text-chart-positive" /> : <MapPin size={14} className="shrink-0 text-text-muted" />}
        <input
          value={value}
          autoFocus={autoFocus}
          onChange={(e) => {
            onChange(e.target.value)
            setActive(0)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (!shown) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((a) => (e.key === 'ArrowDown' ? Math.min(matches.length - 1, a + 1) : Math.max(0, a - 1)))
            } else if (e.key === 'Enter') {
              // Enter picks the highlighted area (the form's own Enter submits only once the list is closed).
              e.preventDefault()
              pick(active)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              setOpen(false)
            }
          }}
          role="combobox"
          aria-expanded={shown}
          aria-controls={shown ? `${id}-list` : undefined}
          aria-activedescendant={shown ? `${id}-${active}` : undefined}
          aria-autocomplete="list"
          placeholder={placeholder}
          className="w-full min-w-0 self-stretch bg-transparent text-[14px] font-medium text-text-primary placeholder:text-text-muted focus:outline-none"
        />
      </span>
      {hint && value.trim().length > 1 && (
        <p className={cn('mt-1.5 flex items-start gap-1.5 text-[12px] leading-snug', link || known ? 'text-chart-positive' : 'text-text-secondary')}>
          {link ? (
            <>
              <Check size={13} className="mt-px shrink-0" /> Map link — the exact pin is read when you check
            </>
          ) : known ? (
            <>
              <Check size={13} className="mt-px shrink-0" /> Known area — drive times are exact
            </>
          ) : (
            <>
              <Search size={13} className="mt-px shrink-0 text-text-muted" /> Found on the map when you check · their Google Maps pin is the most precise
            </>
          )}
        </p>
      )}
      {shown &&
        place &&
        createPortal(
          <ul
            ref={list}
            id={`${id}-list`}
            role="listbox"
            aria-label="Known areas"
            style={place}
            onMouseDown={(e) => e.preventDefault()}
            className="z-[70] overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-[0_12px_32px_rgba(0,0,0,0.22)] animate-scale-in"
          >
            {matches.map((a, i) => (
              <li
                key={a.name}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(i)}
                className={cn('flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-[13px]', i === active && 'bg-subtle')}
              >
                <MapPin size={13} className="shrink-0 text-text-muted" aria-hidden />
                <span className="font-semibold text-text-primary">{a.name}</span>
                <span className="text-text-secondary">{a.emirate}</span>
                <span className="ml-auto text-[11px] font-medium text-chart-positive">Known area</span>
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </div>
  )
}
