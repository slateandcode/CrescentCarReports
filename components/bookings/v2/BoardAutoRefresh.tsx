'use client'

import { useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'

/** How often the board re-reads holds, dispatch and the schedule (mockup v456: every 60 s). */
const EVERY_MS = 60_000
/** Typing nobody has acted on for this long no longer blocks a refresh (an abandoned field mustn't freeze the board). */
const DRAFT_STALE_MS = 10 * 60_000

const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'
/** Free typing — what can hold an unsaved draft. Dates, selects and toggles apply on change, so they don't. */
const TYPING = 'textarea, [contenteditable=""], [contenteditable="true"], input:not([type]), input[type="text"], input[type="search"], input[type="tel"], input[type="email"], input[type="number"], input[type="url"]'

/**
 * Keeps the Bookings board current without anyone pressing reload: a
 * router.refresh() once a minute — holds count down and turn soft, payments
 * land and dispatch runs on the server. A refresh keeps client state, but it
 * still re-renders under the user, so it waits while:
 *  - the tab is hidden (and catches up once it's back, if a minute has passed),
 *  - any dialog is open (Finish booking, the Assign panel, an explainer),
 *  - a form field has focus (Quick availability, the inquiry assistant…),
 *  - or something was typed and not yet acted on (submitted, its button
 *    pressed, or cleared) — up to 10 minutes, then it's taken as abandoned.
 * One interval for the page's life; everything is removed on unmount.
 */
export function BoardAutoRefresh() {
  const router = useRouter()

  useEffect(() => {
    let last = Date.now()
    // Fields typed into and not yet submitted or emptied, with when.
    const drafts = new Map<Element, number>()

    const onInput = (e: Event) => {
      const t = e.target
      if (t instanceof Element && t.matches(TYPING)) drafts.set(t, Date.now())
    }
    // A submitted form's fields are acted on — they no longer count as unsaved.
    const onSubmit = (e: Event) => {
      const form = e.target
      if (!(form instanceof HTMLFormElement)) return
      for (const el of [...drafts.keys()]) if (form.contains(el)) drafts.delete(el)
    }
    // So is a field whose own button was pressed (the inquiry's "Read message", a reply's Copy / WhatsApp):
    // anything typed within a few levels of the button counts as used.
    const onClick = (e: Event) => {
      const hit = e.target instanceof Element ? e.target.closest('button, a[href]') : null
      if (!hit) return
      let scope: Element = hit
      for (let i = 0; i < 3 && scope.parentElement; i++) scope = scope.parentElement
      for (const el of [...drafts.keys()]) if (scope.contains(el)) drafts.delete(el)
    }

    const hasDraft = () => {
      const now = Date.now()
      for (const [el, at] of drafts) {
        const value = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement ? el.value : (el.textContent ?? '')
        // Gone from the page, emptied, or long abandoned: not a draft any more.
        if (!el.isConnected || !value.trim() || now - at > DRAFT_STALE_MS) drafts.delete(el)
      }
      return drafts.size > 0
    }

    const busy = () => {
      if (document.visibilityState !== 'visible') return true
      if (document.querySelector('[role="dialog"], [aria-modal="true"], dialog[open]')) return true
      const active = document.activeElement
      if (active instanceof Element && active !== document.body && active.matches(FIELD)) return true
      return hasDraft()
    }

    const tick = () => {
      if (Date.now() - last < EVERY_MS - 1000 || busy()) return
      last = Date.now()
      router.refresh()
    }

    const timer = window.setInterval(tick, EVERY_MS)
    // Back on the tab after a while: catch up straight away rather than up to a minute later.
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick()
    }
    document.addEventListener('input', onInput, true)
    document.addEventListener('submit', onSubmit, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('input', onInput, true)
      document.removeEventListener('submit', onSubmit, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [router])

  return null
}

/** "just now" under 15 s, then 15 s steps to a minute, then minutes / hours. */
function updatedText(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000)
  if (s < 15) return 'just now'
  if (s < 60) return `${Math.floor(s / 15) * 15}s ago`
  const min = Math.floor(s / 60)
  if (min < 60) return `${min} min ago`
  return `${Math.floor(min / 60)} h ago`
}

/**
 * Quiet "Updated just now / 45s ago / 2 min ago" for the board. `at` is the
 * server's render time, so every refresh (the minute timer, an action, this
 * button) starts it again; it ticks every 15 s. Tapping it refreshes now.
 */
export function BoardUpdated({ at, className }: { at: number; className?: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [now, setNow] = useState(at)

  useEffect(() => {
    const tick = () => setNow(Date.now())
    const first = setTimeout(tick, 0)
    const t = setInterval(tick, 15_000)
    return () => {
      clearTimeout(first)
      clearInterval(t)
    }
  }, [at])

  return (
    <button
      type="button"
      onClick={() => start(() => router.refresh())}
      disabled={pending}
      title="Refresh now"
      className={cn(
        'inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg px-1.5 text-[12px] font-medium text-text-muted transition-colors hover:bg-subtle hover:text-text-secondary disabled:cursor-default',
        className,
      )}
    >
      <RefreshCw size={12} strokeWidth={2.25} aria-hidden className={cn(pending && 'motion-safe:animate-spin')} />
      <span>{pending ? 'Updating…' : `Updated ${updatedText(now - at)}`}</span>
    </button>
  )
}
