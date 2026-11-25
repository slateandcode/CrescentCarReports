'use client'

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Delete with Undo instead of "Are you sure?": the item disappears at once and
 * a small "Deleted · Undo" toast sits at the bottom of the screen for 6 s. Only
 * when that time is up does the real delete go to the server; if it fails, the
 * item comes back and the toast says why. Undo cancels it outright.
 *
 * Leaving early never strands a delete: navigating away (the owner unmounts),
 * hiding the tab or a second delete (one toast at a time) sends the pending one
 * straight away. If that late send fails nothing is lost — the item just stays.
 */

export const UNDO_MS = 6000
const ERROR_MS = 6000
const OFFLINE = 'Could not reach the server. Check your connection and try again.'

type Result = { ok: boolean; error?: string }

export interface DeferredDeleteOptions {
  /** What was deleted, shown after "Deleted · " (a description, a phone number…). */
  label?: string
  /** The real server delete, sent when the undo window closes. */
  commit: () => Promise<Result>
  /** After a successful delete, e.g. router.refresh() so the list drops the row. */
  onDone?: () => void
}

interface Job {
  timer: ReturnType<typeof setTimeout>
  flush: () => void
}

type Toast = { id: number; key: string; kind: 'undo' | 'error'; message: string }

/** The one delete with a live toast, app-wide: a new delete sends it first. */
let active: Job | null = null
let seq = 0

export function useDeferredDelete() {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const [toast, setToast] = useState<Toast | null>(null)
  const jobs = useRef(new Map<string, Job & DeferredDeleteOptions>())
  const mounted = useRef(false)

  const api = useMemo(() => {
    const unhide = (key: string) =>
      setHidden((s) => {
        if (!s.has(key)) return s
        const next = new Set(s)
        next.delete(key)
        return next
      })
    const take = (key: string) => {
      const job = jobs.current.get(key)
      if (!job) return null
      clearTimeout(job.timer)
      jobs.current.delete(key)
      if (active === job) active = null
      setToast((t) => (t?.key === key && t.kind === 'undo' ? null : t))
      return job
    }
    /** Send the delete now (timer up, navigation, a newer delete). */
    const send = (key: string) => {
      const job = take(key)
      if (!job) return
      Promise.resolve()
        .then(job.commit)
        .catch(() => ({ ok: false, error: OFFLINE }))
        .then((r) => {
          // Gone from the page: nothing to restore or tell — a failed delete just leaves the item.
          if (!mounted.current) return
          if (r.ok) return job.onDone?.()
          unhide(key)
          setToast({ id: ++seq, key, kind: 'error', message: r.error || 'Could not delete. It’s back in the list.' })
        })
    }
    return {
      send,
      remove(key: string, opts: DeferredDeleteOptions) {
        if (jobs.current.has(key)) return
        // One toast at a time: the previous delete goes now.
        active?.flush()
        const job = { ...opts, timer: setTimeout(() => send(key), UNDO_MS), flush: () => send(key) }
        jobs.current.set(key, job)
        active = job
        setHidden((s) => new Set(s).add(key))
        setToast({ id: ++seq, key, kind: 'undo', message: opts.label ? `Deleted · ${opts.label}` : 'Deleted' })
      },
      undo(key: string) {
        if (take(key)) unhide(key)
      },
      flushAll() {
        for (const key of [...jobs.current.keys()]) send(key)
      },
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    // A hidden tab may be discarded on a phone before the timer fires: send now.
    const onHide = () => document.visibilityState === 'hidden' && api.flushAll()
    window.addEventListener('pagehide', api.flushAll)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      mounted.current = false
      window.removeEventListener('pagehide', api.flushAll)
      document.removeEventListener('visibilitychange', onHide)
      // Navigated away inside the undo window: delete now.
      api.flushAll()
    }
  }, [api])

  // An error toast clears itself.
  useEffect(() => {
    if (toast?.kind !== 'error') return
    const t = setTimeout(() => setToast((c) => (c?.id === toast.id ? null : c)), ERROR_MS)
    return () => clearTimeout(t)
  }, [toast])

  return {
    isHidden: (key: string) => hidden.has(key),
    remove: api.remove,
    /** Render this once in the owning component (it portals to the bottom of the screen). */
    toast:
      toast && typeof document !== 'undefined'
        ? createPortal(
            <UndoToast
              key={toast.id}
              kind={toast.kind}
              message={toast.message}
              onUndo={() => api.undo(toast.key)}
              onDismiss={() => setToast((c) => (c?.id === toast.id ? null : c))}
            />,
            document.body,
          )
        : null,
  }
}

/**
 * Hides the table row (or other `selector` ancestor) around `ref` while
 * `hidden` — for rows a server component renders, where the delete button is
 * the only client piece.
 */
export function useHideAncestor(ref: RefObject<HTMLElement | null>, hidden: boolean, selector = 'tr') {
  const row = useRef<HTMLElement | null>(null)
  useEffect(() => {
    row.current ??= ref.current?.closest<HTMLElement>(selector) ?? null
    if (row.current) row.current.hidden = hidden
  }, [ref, hidden, selector])
}

/**
 * The toast: above the phone bottom nav (≈64 px + the home-indicator inset),
 * bottom centre from md. A thin bar drains over the undo window.
 */
function UndoToast({ kind, message, onUndo, onDismiss }: { kind: 'undo' | 'error'; message: string; onUndo: () => void; onDismiss: () => void }) {
  const bar = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (kind !== 'undo') return
    // Two frames so the full-width bar paints before it starts to drain.
    let inner = 0
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => bar.current && (bar.current.style.transform = 'scaleX(0)'))
    })
    return () => {
      cancelAnimationFrame(outer)
      cancelAnimationFrame(inner)
    }
  }, [kind])

  return (
    <div className="no-print pointer-events-none fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-[60] flex justify-center px-4 md:bottom-6">
      <div
        role={kind === 'error' ? 'alert' : 'status'}
        className="pointer-events-auto relative flex w-full max-w-[420px] animate-fade-in-up items-center gap-2 overflow-hidden rounded-xl border border-border bg-card py-1 pl-4 pr-1 shadow-[0_10px_32px_rgba(0,0,0,0.22)]"
      >
        <p className={cn('min-w-0 flex-1 truncate py-2 text-[13px] font-medium', kind === 'error' ? 'text-fail' : 'text-text-primary')} title={message}>
          {message}
        </p>
        {kind === 'undo' ? (
          <button type="button" onClick={onUndo} className="min-h-9 shrink-0 rounded-lg px-3.5 text-[13px] font-semibold text-chart-1 transition-colors hover:bg-subtle">
            Undo
          </button>
        ) : (
          <button type="button" onClick={onDismiss} aria-label="Dismiss" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-text-secondary hover:bg-subtle">
            <X size={16} />
          </button>
        )}
        {kind === 'undo' && (
          <span
            ref={bar}
            aria-hidden
            className="absolute inset-x-0 bottom-0 h-[2px] origin-left bg-chart-1/50"
            style={{ transition: `transform ${UNDO_MS}ms linear` }}
          />
        )}
      </div>
    </div>
  )
}
