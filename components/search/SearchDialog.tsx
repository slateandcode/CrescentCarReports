'use client'

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { History, Loader2, MessageCircle, Phone, Search, UserRound, X } from 'lucide-react'
import { globalSearch } from '@/app/(app)/search-actions'
import { useDialogFocus } from '@/components/business/Dialog'
import { isCustomerPhone, parseQuery, type SearchResponse } from '@/lib/search'
import { cn } from '@/lib/utils'
import { Hl, ResultGroups, flatten, type Option } from './SearchResults'

const DEBOUNCE_MS = 220
const RECENT_KEY = 'crescent:search:recent'
const RECENT_MAX = 5

function readRecent(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && !!s.trim()).slice(0, RECENT_MAX) : []
  } catch {
    return []
  }
}

function writeRecent(list: string[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)))
  } catch {
    // Private mode / storage blocked: recents are a convenience only.
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Global search: a centred dialog from `sm`, a full-screen sheet on phones.
 * The input drives one debounced server action; a request counter drops any
 * answer that isn't for the latest query, and the previous results stay on
 * screen (dimmed) while the next ones load, so "No results" never flashes.
 * ↑/↓ move, Enter opens, Esc closes; every result is a real link as well.
 */
export default function SearchDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter()
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  useDialogFocus(panel)

  const [text, setText] = useState('')
  const [res, setRes] = useState<SearchResponse | null>(null)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [active, setActive] = useState(0)
  const [recent, setRecent] = useState<string[]>(readRecent)

  const seq = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const sent = useRef<string | null>(null)

  const parsed = useMemo(() => parseQuery(text), [text])

  // Esc closes (a nested control that handled it calls preventDefault); the page behind doesn't scroll.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && onClose()
    document.addEventListener('keydown', onKey)
    const html = document.documentElement.style.overflow
    const body = document.body.style.overflow
    document.documentElement.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.documentElement.style.overflow = html
      document.body.style.overflow = body
      window.clearTimeout(timer.current)
    }
  }, [onClose])

  const run = useCallback((value: string, immediate = false) => {
    window.clearTimeout(timer.current)
    const q = parseQuery(value)
    const id = ++seq.current
    setFailed(false)
    if (!q.ready) {
      sent.current = null
      setPending(false)
      return
    }
    if (q.text === sent.current) {
      setPending(false)
      return
    }
    setPending(true)
    timer.current = window.setTimeout(
      async () => {
        try {
          const r = await globalSearch(q.text)
          if (id !== seq.current) return // a newer query is on its way
          sent.current = q.text
          setRes(r)
          setActive(0)
          setFailed(!!r.error && r.bookings.total + r.reports.total + r.inquiries.total + r.invoices.total === 0)
        } catch {
          if (id !== seq.current) return
          sent.current = null
          setFailed(true)
        } finally {
          if (id === seq.current) setPending(false)
        }
      },
      immediate ? 0 : DEBOUNCE_MS,
    )
  }, [])

  const change = (value: string) => {
    setText(value)
    run(value)
  }

  const fill = (value: string) => {
    setText(value)
    run(value, true)
    input.current?.focus()
  }

  const remember = () => {
    const t = parsed.text
    if (!t) return
    const next = [t, ...recent.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, RECENT_MAX)
    setRecent(next)
    writeRecent(next)
  }

  const clearRecent = () => {
    setRecent([])
    writeRecent([])
  }

  // What's on screen: results for a searchable query (stale ones while the next load), else the empty state.
  const shown = parsed.ready ? res : null
  const stale = !!shown && (pending || shown.query !== parsed.text)
  const options: Option[] = useMemo(
    () => (shown ? flatten(shown) : !parsed.text ? recent.map((r) => ({ kind: 'fill' as const, key: `recent:${r}`, text: r })) : []),
    [shown, parsed.text, recent],
  )
  const total = shown ? shown.bookings.total + shown.reports.total + shown.inquiries.total + shown.invoices.total : 0
  const activeIdx = options.length ? Math.min(active, options.length - 1) : -1
  const optionId = (i: number) => `${listId}-o${i}`

  useEffect(() => {
    if (activeIdx < 0) return
    document.getElementById(`${listId}-o${activeIdx}`)?.scrollIntoView({ block: 'nearest' })
  }, [activeIdx, listId])

  const choose = (o: Option) => {
    if (o.kind === 'fill') return fill(o.text)
    remember()
    onClose()
    router.push(o.href)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!options.length) return
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((activeIdx + step + options.length) % options.length)
    } else if (e.key === 'Enter') {
      if (activeIdx < 0 || stale) return
      e.preventDefault()
      choose(options[activeIdx])
    }
  }

  /** A result link's own click: let the Link navigate, just close and remember (not for new-tab clicks). */
  const onLinkClick = (e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    remember()
    onClose()
  }

  const customer = shown?.customer && isCustomerPhone(parsed) ? shown.customer : null

  // Portalled to <body>: the top bar's backdrop-blur would otherwise be the containing
  // block for `fixed` (the sheet would sit inside the 64px header, under the bottom nav).
  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-center sm:items-start sm:px-6 sm:pb-6 sm:pt-[9vh]">
      <button type="button" tabIndex={-1} aria-label="Close search" onClick={onClose} className="absolute inset-0 hidden animate-fade-in bg-black/50 sm:block" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        tabIndex={-1}
        className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-card outline-none sm:h-auto sm:max-h-[min(680px,82vh)] sm:max-w-[640px] sm:animate-scale-in sm:rounded-card-lg sm:border sm:border-border sm:shadow-2xl"
      >
        {/* ── Input ── */}
        <div className="flex shrink-0 items-center gap-1 border-b border-border pl-3.5 pr-2 pt-[env(safe-area-inset-top)] sm:pl-4">
          <Search size={18} aria-hidden className="shrink-0 text-text-muted" />
          <input
            ref={input}
            value={text}
            onChange={(e) => change(e.target.value)}
            onKeyDown={onKeyDown}
            maxLength={80}
            placeholder="Phone, CCB reference, name, plate or car"
            aria-label="Search bookings, reports and inquiries"
            role="combobox"
            aria-expanded={options.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeIdx >= 0 ? optionId(activeIdx) : undefined}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            inputMode="search"
            className="h-14 min-w-0 flex-1 bg-transparent px-2 text-[16px] text-text-primary placeholder-text-muted outline-none sm:h-[60px]"
          />
          {pending && <Loader2 size={17} aria-hidden className="shrink-0 animate-spin text-text-muted" />}
          {text && (
            <button
              type="button"
              onClick={() => fill('')}
              aria-label="Clear search"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-subtle hover:text-text-primary"
            >
              <X size={17} />
            </button>
          )}
          <button type="button" onClick={onClose} className="h-10 shrink-0 rounded-input px-2.5 text-[15px] font-medium text-text-secondary hover:text-text-primary sm:hidden">
            Cancel
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="ml-1 hidden h-7 shrink-0 items-center rounded-[6px] border border-border bg-surface px-2 text-[11px] font-semibold text-text-muted hover:text-text-primary sm:inline-flex"
          >
            Esc
          </button>
        </div>

        {/* ── Body ── */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-[max(env(safe-area-inset-bottom),8px)] pt-2 sm:pb-2">
          <p className="sr-only" aria-live="polite">
            {shown && !stale ? (total ? `${total} results` : 'No results') : ''}
          </p>

          {!parsed.text ? (
            <EmptyState recent={recent} activeIdx={activeIdx} optionId={optionId} listId={listId} onPick={fill} onHover={setActive} onClear={clearRecent} />
          ) : !parsed.ready ? (
            <p className="px-3 py-6 text-center text-[13.5px] text-text-muted">
              {/^\d+$/.test(parsed.text.replace(/[\s+-]/g, '')) ? 'Type at least 3 digits.' : 'Type at least 2 characters.'}
            </p>
          ) : failed && !pending ? (
            <Failed onRetry={() => run(text, true)} />
          ) : !shown ? (
            <Skeleton />
          ) : (
            <div className={cn('transition-opacity duration-150', stale && 'opacity-60')} aria-busy={stale}>
              {customer && (
                <div className="mx-1 mb-2 mt-1 flex items-center gap-3 rounded-card border border-border bg-surface px-3 py-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-muted text-accent">
                    <UserRound size={18} aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold leading-tight text-text-primary">{customer.name ?? 'Customer'}</p>
                    <p className="mt-0.5 truncate text-[13px] tabular-nums text-text-secondary">
                      <Hl text={customer.phone} q={parsed} mode="phone" />
                    </p>
                    <p className="mt-0.5 text-[12px] text-text-muted">
                      {plural(customer.bookings, 'booking', 'bookings')} · {plural(customer.reports, 'report', 'reports')} · {plural(customer.inquiries, 'inquiry', 'inquiries')}
                    </p>
                  </div>
                  {customer.dial && (
                    <div className="flex shrink-0 gap-1.5">
                      <a
                        href={`https://wa.me/${customer.dial}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`WhatsApp ${customer.phone}`}
                        className="inline-flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-input border border-border bg-card px-2.5 text-[13px] font-semibold text-text-primary hover:border-border-hover"
                      >
                        <MessageCircle size={16} className="text-pass" aria-hidden />
                        <span className="hidden sm:inline">WhatsApp</span>
                      </a>
                      <a
                        href={`tel:+${customer.dial}`}
                        aria-label={`Call ${customer.phone}`}
                        className="inline-flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-input border border-border bg-card px-2.5 text-[13px] font-semibold text-text-primary hover:border-border-hover"
                      >
                        <Phone size={15} aria-hidden />
                        <span className="hidden sm:inline">Call</span>
                      </a>
                    </div>
                  )}
                </div>
              )}

              {total === 0 && !stale ? (
                <div className="px-3 py-8 text-center">
                  <p className="text-[14px] font-semibold text-text-primary">No results for “{parsed.text}”</p>
                  <p className="mt-1 text-[13px] text-text-muted">Try the last 7 digits of the phone, the full reference, or one word of the name.</p>
                </div>
              ) : (
                <ResultGroups res={shown} q={parsed} listId={listId} activeIdx={activeIdx} optionId={optionId} onHover={setActive} onLinkClick={onLinkClick} />
              )}
              {shown.error && total > 0 && <p className="px-3 py-2 text-[12.5px] text-attention">{shown.error}</p>}
            </div>
          )}
        </div>

        <div className="hidden shrink-0 items-center gap-4 border-t border-border px-4 py-2 text-[11.5px] text-text-muted sm:flex">
          <span>
            <Kbd>↑</Kbd> <Kbd>↓</Kbd> move
          </span>
          <span>
            <Kbd>Enter</Kbd> open
          </span>
          <span>
            <Kbd>Esc</Kbd> close
          </span>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-[4px] border border-border bg-surface px-1 font-sans text-[10.5px] text-text-secondary">{children}</kbd>
}

const HINTS: { label: string; example: string }[] = [
  { label: 'Phone', example: '050 123 4567' },
  { label: 'Booking', example: 'CCB-7F3K2Q' },
  { label: 'Report', example: 'CCR-2026-0012' },
  { label: 'Name, plate or car', example: 'Land Cruiser' },
]

function EmptyState({
  recent,
  activeIdx,
  optionId,
  listId,
  onPick,
  onHover,
  onClear,
}: {
  recent: string[]
  activeIdx: number
  optionId: (i: number) => string
  listId: string
  onPick: (v: string) => void
  onHover: (i: number) => void
  onClear: () => void
}) {
  return (
    <div className="px-1 pb-2">
      <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 px-2 pb-3 pt-2 text-[13px] xs:grid-cols-2">
        {HINTS.map((h) => (
          <p key={h.label} className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 text-text-muted">{h.label}</span>
            <span className="truncate font-medium text-text-secondary">{h.example}</span>
          </p>
        ))}
      </div>
      {recent.length > 0 && (
        <>
          <div className="flex items-center justify-between px-2 pb-1 pt-2">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-muted">Recent</p>
            <button type="button" onClick={onClear} className="-mr-1 rounded px-1.5 py-1 text-[12px] text-text-muted hover:text-text-primary">
              Clear
            </button>
          </div>
          <div role="listbox" id={listId} aria-label="Recent searches">
            {recent.map((r, i) => (
              <button
                key={r}
                type="button"
                id={optionId(i)}
                role="option"
                aria-selected={i === activeIdx}
                tabIndex={-1}
                onClick={() => onPick(r)}
                onMouseMove={() => i !== activeIdx && onHover(i)}
                className={cn(
                  'flex min-h-11 w-full items-center gap-3 rounded-input px-3 text-left text-[14px] text-text-primary',
                  i === activeIdx ? 'bg-subtle' : 'hover:bg-subtle/60',
                )}
              >
                <History size={15} aria-hidden className="shrink-0 text-text-muted" />
                <span className="truncate">{r}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function Skeleton() {
  return (
    <div className="space-y-1 px-1 py-1" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center gap-3 rounded-input px-3 py-2.5">
          <div className="h-8 w-8 shrink-0 animate-pulse rounded-full bg-subtle" />
          <div className="flex-1 space-y-2">
            <div className="h-3 w-2/5 animate-pulse rounded bg-subtle" />
            <div className="h-2.5 w-3/4 animate-pulse rounded bg-subtle" />
          </div>
        </div>
      ))}
    </div>
  )
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="px-3 py-8 text-center">
      <p className="text-[14px] font-semibold text-text-primary">Search didn’t load</p>
      <p className="mt-1 text-[13px] text-text-muted">Check the connection and try again.</p>
      <button type="button" onClick={onRetry} className="btn-secondary mt-3 min-h-10 px-4 text-[13px]">
        Try again
      </button>
    </div>
  )
}
