'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { X } from 'lucide-react'

/**
 * Desktop keyboard shortcuts for the admin console (CEO + manager):
 *   N  → Bookings · Quick availability, location field focused
 *   L  → Marketing · Log an inquiry (/marketing/inquiries?add=1 focuses its phone field)
 *   /  → Search (the top bar's own handler — listed here only)
 *   ?  → this list
 * Ignored while typing (inputs, textareas, selects, contenteditable), with
 * Ctrl / ⌘ / Alt held, inside an open modal, and on touch-only devices.
 */

const SHORTCUTS: [key: string, what: string][] = [
  ['N', 'New booking check — Quick availability'],
  ['L', 'Log an inquiry'],
  ['/', 'Search'],
  ['?', 'Show these shortcuts'],
]

/** Quick availability's first field (components/bookings/v2/QuickAvailability.tsx). */
const LOCATION_INPUT = '#check form input'
/** QuickAddInquiry's desktop phone field. */
const INQUIRY_PHONE = 'input[aria-label="Phone number"]'

function typing(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false
  return t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || Boolean(t.closest('[contenteditable=""],[contenteditable="true"]'))
}

/**
 * Scroll to and focus a field once it exists — a fresh route (Bookings runs
 * dispatch while it loads) can take a few seconds to mount it. Gives up if the
 * person has started typing somewhere else meanwhile.
 */
function focusWhenReady(selector: string, scrollTo?: string, timeoutMs = 10_000) {
  const start = performance.now()
  const tick = () => {
    if (typing(document.activeElement)) return
    const el = document.querySelector<HTMLInputElement>(selector)
    if (el && el.offsetParent !== null) {
      ;(scrollTo ? document.querySelector(scrollTo) : el)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      el.focus({ preventScroll: true })
      return
    }
    if (performance.now() - start < timeoutMs) requestAnimationFrame(tick)
  }
  tick()
}

export function KeyboardShortcuts() {
  const router = useRouter()
  const pathname = usePathname()
  const [help, setHelp] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  // Latest pathname for the (once-bound) key handler.
  const path = useRef(pathname)
  useEffect(() => {
    path.current = pathname
  }, [pathname])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (typing(e.target)) return
      // Touch-only device (a phone, or a tablet without a trackpad): no shortcuts.
      if (!window.matchMedia('(any-pointer: fine)').matches) return
      if (document.querySelector('[aria-modal="true"]')) return

      const key = e.key
      if (key === '?') {
        e.preventDefault()
        setHelp((h) => !h)
        return
      }
      if (e.shiftKey) return
      const k = key.toLowerCase()
      if (k === 'n') {
        e.preventDefault()
        setHelp(false)
        if (path.current !== '/bookings') router.push('/bookings#check')
        focusWhenReady(LOCATION_INPUT, '#check')
      } else if (k === 'l') {
        e.preventDefault()
        setHelp(false)
        // Already on today's inquiry log (no day / search open): just focus the field.
        if (path.current === '/marketing/inquiries' && !/[?&](day|q)=/.test(window.location.search)) focusWhenReady(INQUIRY_PHONE)
        else router.push('/marketing/inquiries?add=1')
      } else if (key === 'Escape') {
        setHelp(false)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [router])

  // Click outside closes the help.
  useEffect(() => {
    if (!help) return
    const down = (e: MouseEvent) => !panel.current?.contains(e.target as Node) && setHelp(false)
    document.addEventListener('mousedown', down)
    return () => document.removeEventListener('mousedown', down)
  }, [help])

  if (!help) return null
  return (
    <div
      ref={panel}
      role="dialog"
      aria-label="Keyboard shortcuts"
      className="no-print fixed right-4 top-20 z-50 hidden w-72 animate-scale-in rounded-2xl border border-border bg-card p-4 shadow-[0_12px_40px_rgba(0,0,0,0.18)] md:block"
    >
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-semibold text-text-primary">Keyboard shortcuts</p>
        <button type="button" onClick={() => setHelp(false)} aria-label="Close" className="rounded-md p-1 text-text-muted hover:bg-subtle hover:text-text-primary">
          <X size={14} />
        </button>
      </div>
      <ul className="space-y-2">
        {SHORTCUTS.map(([k, what]) => (
          <li key={k} className="flex items-center gap-3 text-[13px] text-text-secondary">
            <kbd className="flex h-6 min-w-6 items-center justify-center rounded-md border border-border bg-subtle px-1.5 font-mono text-[12px] font-semibold text-text-primary">{k}</kbd>
            {what}
          </li>
        ))}
      </ul>
    </div>
  )
}
