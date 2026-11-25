'use client'

import { useState } from 'react'
import { Loader2, Wand2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useAiApply } from './PolishButton'

/**
 * "Generate AI Summary" — asks /api/generate-summary to write the final Inspector
 * Summary from the report's saved inspection data (vehicle, score, findings,
 * recommendation) and hands it back via onGenerated to populate the editable box.
 * The inspector always reviews/edits before completing — it never sends anything
 * automatically (brief item 10).
 */
export function GenerateSummaryButton({
  reportId,
  current,
  onFlush,
  onGenerated,
  className,
}: {
  reportId: string
  /** The summary box's live text. A draft that lands after the inspector typed
   *  in it is offered (Replace / Keep mine), never written over their words. */
  current: string
  /** Persist pending editor edits first — the API drafts from server-side data, so
   *  without this a finding entered within the autosave window is silently omitted.
   *  Resolves false when the flush could not persist everything (dead zone,
   *  conflict): generation is aborted rather than drafting from stale data. */
  onFlush?: () => Promise<boolean>
  onGenerated: (summary: string) => void
  className?: string
}) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ai = useAiApply(current, onGenerated)

  async function generate() {
    if (loading) return
    // Snapshot BEFORE the flush: typing during the flush counts as an edit too.
    const sent = ai.begin()
    setLoading(true)
    setError(null)
    try {
      // Flush unsaved edits so the summary reflects what's on screen, not the last
      // autosaved snapshot (mirrors the Preview/Complete flush-before-action pattern).
      // A failed flush must ABORT: generating anyway would produce a plausible
      // summary that silently omits the newest findings.
      if (onFlush && !(await onFlush())) {
        throw new Error('Could not save your latest changes — check your connection and try again.')
      }
      const res = await fetch('/api/generate-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reportId }),
      })
      const data = (await res.json().catch(() => null)) as
        | { text?: string; error?: string }
        | null
      if (!res.ok || !data?.text) {
        throw new Error(data?.error || 'Could not generate the summary. Please try again.')
      }
      ai.resolve(sent, data.text)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      {error && <span className="text-xs text-fail">{error}</span>}
      {ai.controls}
      {!ai.offering && (
        <button
          type="button"
          onClick={generate}
          disabled={loading}
          title="Draft the Inspector Summary from the inspection data"
          className={cn(
            'inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-accent transition-colors hover:text-accent-hover disabled:cursor-not-allowed disabled:opacity-40',
            className,
          )}
        >
          {loading ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />}
          {loading ? 'Generating…' : 'Generate AI Summary'}
        </button>
      )}
    </span>
  )
}
