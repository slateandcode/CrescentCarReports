'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'

/** How long "Undo" stays offered after an AI result replaced non-empty text. */
const UNDO_MS = 8000

/** Compact text action that's still a fair thumb target (36px) on a phone. */
const TEXT_BTN = 'inline-flex min-h-[36px] items-center gap-1 text-xs font-medium transition-colors'

/**
 * Apply an AI result to a text field WITHOUT clobbering what the inspector typed
 * while it was in flight (a polish / summary takes seconds on mobile data — long
 * enough to keep typing). `begin()` snapshots the field as the request is sent;
 * `resolve(sent, text)` applies the result only if the field is still exactly
 * that, otherwise it's OFFERED ("AI suggestion ready — Replace / Keep mine").
 * Whenever a result replaces non-empty text, "Undo" stays available for a few
 * seconds — and only while the field still holds the AI text, so an Undo can
 * never wipe typing done after it.
 */
export function useAiApply(current: string, apply: (text: string) => void) {
  const currentRef = useRef(current)
  useEffect(() => {
    currentRef.current = current
  }, [current])
  const [offer, setOffer] = useState<string | null>(null)
  const [undo, setUndo] = useState<{ previous: string; applied: string } | null>(null)

  useEffect(() => {
    if (!undo) return
    const t = setTimeout(() => setUndo(null), UNDO_MS)
    return () => clearTimeout(t)
  }, [undo])

  function replace(text: string) {
    const previous = currentRef.current
    apply(text)
    setOffer(null)
    setUndo(previous.trim() && previous !== text ? { previous, applied: text } : null)
  }

  return {
    /** The field's value as the request goes out — pass it back to resolve(). */
    begin: () => {
      setOffer(null)
      setUndo(null)
      return currentRef.current
    },
    resolve: (sent: string, text: string) => {
      if (currentRef.current !== sent) setOffer(text)
      else replace(text)
    },
    /** True while a Replace / Keep mine choice is on screen (hide the trigger). */
    offering: offer !== null,
    controls:
      offer !== null ? (
        <span className="inline-flex flex-wrap items-center gap-x-2 text-xs">
          <span className="font-medium text-text-secondary">AI suggestion ready —</span>
          <button type="button" onClick={() => replace(offer)} className={cn(TEXT_BTN, 'font-semibold text-accent hover:text-accent-hover')}>
            Replace
          </button>
          <button type="button" onClick={() => setOffer(null)} className={cn(TEXT_BTN, 'text-text-secondary hover:text-text-primary')}>
            Keep mine
          </button>
        </span>
      ) : undo && current === undo.applied ? (
        <button
          type="button"
          onClick={() => {
            // Re-checked at tap time: never undo over typing done since.
            if (currentRef.current === undo.applied) apply(undo.previous)
            setUndo(null)
          }}
          className={cn(TEXT_BTN, 'font-semibold text-text-secondary hover:text-text-primary')}
        >
          Undo
        </button>
      ) : null,
  }
}

/**
 * "Polish with AI" — sends the current note/comment to /api/polish-comment, which
 * rewrites it into clean professional English without changing its meaning, then
 * hands the result back via onPolished (through useAiApply, so text typed while
 * the request was out is never overwritten). Disabled while empty or in-flight.
 */
export function PolishButton({
  text,
  onPolished,
  className,
}: {
  text: string
  onPolished: (polished: string) => void
  className?: string
}) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ai = useAiApply(text, onPolished)
  const empty = text.trim().length === 0

  async function polish() {
    if (empty || loading) return
    const sent = ai.begin()
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/polish-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: sent }),
      })
      const data = (await res.json().catch(() => null)) as
        | { text?: string; error?: string }
        | null
      if (!res.ok || !data?.text) {
        throw new Error(data?.error || 'Could not polish the note. Please try again.')
      }
      ai.resolve(sent, data.text)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-x-2">
      {error && <span className="text-xs text-fail">{error}</span>}
      {ai.controls}
      {!ai.offering && (
        <button
          type="button"
          onClick={polish}
          disabled={empty || loading}
          title={empty ? 'Write a note first, then polish it with AI' : 'Rewrite in professional English'}
          className={cn(
            TEXT_BTN,
            'text-accent hover:text-accent-hover disabled:cursor-not-allowed disabled:opacity-40',
            className,
          )}
        >
          {loading ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
          {loading ? 'Polishing…' : 'Polish with AI'}
        </button>
      )}
    </span>
  )
}
