'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import { BG, type ChartColor } from '@/components/home/charts'
import { cn } from '@/lib/utils'

export interface SelectOption<T extends string> {
  value: T
  label: string
  /** A colour dot before the label — the same dot the value's chips show elsewhere. */
  dot?: ChartColor
}

/**
 * A styled single-choice dropdown (the app's own look, in both themes) in place
 * of the browser's native list. Keyboard: Enter / Space / ↓ opens, ↑ ↓ Home End
 * move, a letter jumps to the next option starting with it, Enter picks, Esc
 * closes and returns focus to the field. Same height and border as `input-base`.
 * The list floats over the page (a portal, fixed to the field) so a card's
 * overflow-hidden or a dialog's scroll area never cuts it off; it opens upwards
 * when there's no room below.
 */
export function Select<T extends string>({
  value,
  onChange,
  options,
  placeholder = 'Choose',
  label,
  className,
  buttonClassName,
  disabled,
}: {
  value: T | ''
  onChange: (v: T) => void
  options: SelectOption<T>[]
  placeholder?: string
  /** Accessible name (the field has no visible label of its own in a compact row). */
  label: string
  className?: string
  buttonClassName?: string
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const id = useId()
  const current = options.find((o) => o.value === value) ?? null
  const [place, setPlace] = useState<CSSProperties | null>(null)

  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => {
      const t = e.target as Node
      if (!root.current?.contains(t) && !list.current?.contains(t)) setOpen(false)
    }
    document.addEventListener('mousedown', down)
    return () => document.removeEventListener('mousedown', down)
  }, [open])

  // Pin the floating list to the field; follow it on scroll / resize.
  useLayoutEffect(() => {
    // Closed: nothing to place (a reopen re-measures before it paints).
    if (!open) return
    const position = () => {
      const b = root.current?.querySelector('button')?.getBoundingClientRect()
      if (!b) return
      const below = window.innerHeight - b.bottom
      const up = below < 260 && b.top > below
      setPlace({
        position: 'fixed',
        left: Math.max(8, Math.min(b.left, window.innerWidth - Math.max(b.width, 180) - 8)),
        minWidth: b.width,
        maxHeight: Math.max(160, Math.min(288, (up ? b.top : below) - 16)),
        ...(up ? { bottom: window.innerHeight - b.top + 6 } : { top: b.bottom + 6 }),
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

  // Keep the highlighted option in view while arrowing through a long list.
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const openAt = () => {
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    )
    setOpen(true)
  }
  const pick = (i: number) => {
    const o = options[i]
    if (!o) return
    onChange(o.value)
    setOpen(false)
    root.current?.querySelector<HTMLButtonElement>('button')?.focus()
  }
  const onKey = (e: KeyboardEvent) => {
    if (disabled) return
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openAt()
      }
      return
    }
    const last = options.length - 1
    const move: Record<string, number> = {
      ArrowDown: Math.min(last, active + 1),
      ArrowUp: Math.max(0, active - 1),
      Home: 0,
      End: last,
    }
    if (e.key in move) {
      e.preventDefault()
      setActive(move[e.key])
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      pick(active)
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault()
      setOpen(false)
    } else if (e.key.length === 1 && /\S/.test(e.key)) {
      // Type-ahead: the next option starting with this letter, wrapping round.
      const k = e.key.toLowerCase()
      const order = [...options.slice(active + 1), ...options.slice(0, active + 1)]
      const hit = order.find((o) => o.label.toLowerCase().startsWith(k))
      if (hit) setActive(options.indexOf(hit))
    }
  }

  return (
    <div ref={root} className={cn('relative', className)} onKeyDown={onKey}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openAt())}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-label={current ? `${label}: ${current.label}` : label}
        className={cn(
          'flex h-[42px] w-full items-center gap-2 rounded-input border bg-card pl-3 pr-2.5 text-left text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
          open ? 'border-chart-1' : 'border-border hover:border-border-hover',
          current ? 'text-text-primary' : 'text-text-muted',
          buttonClassName,
        )}
      >
        {current?.dot && <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', BG[current.dot])} />}
        <span className="min-w-0 flex-1 truncate">{current ? current.label : placeholder}</span>
        <ChevronDown size={15} aria-hidden className={cn('shrink-0 text-text-muted transition-transform duration-150', open && 'rotate-180')} />
      </button>
      {open &&
        place &&
        createPortal(
          <ul
            ref={list}
            id={`${id}-list`}
            role="listbox"
            aria-label={label}
            aria-activedescendant={`${id}-${active}`}
            tabIndex={-1}
            style={place}
            // Keys typed while the pointer is over the list still drive it.
            onKeyDown={onKey}
            className="z-[110] overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-[0_12px_32px_rgba(0,0,0,0.22)] animate-scale-in"
          >
            {options.map((o, i) => {
              const selected = o.value === value
              return (
                <li
                  key={o.value}
                  id={`${id}-${i}`}
                  data-index={i}
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(i)}
                  className={cn(
                    'flex min-h-10 cursor-pointer items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 text-[13px] text-text-primary',
                    i === active && 'bg-subtle',
                    selected && 'font-semibold',
                  )}
                >
                  {o.dot ? <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', BG[o.dot])} /> : null}
                  <span className="flex-1">{o.label}</span>
                  {selected && <Check size={14} aria-hidden className="shrink-0 text-chart-1" />}
                </li>
              )
            })}
          </ul>,
          document.body,
        )}
    </div>
  )
}
