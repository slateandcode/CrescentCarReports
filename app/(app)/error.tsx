'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { AlertTriangle, RotateCw } from 'lucide-react'

/**
 * Shown when a page's server render throws (e.g. a database read fails). The
 * top bar stays (it lives in the layout), so the user can retry or move on —
 * better than a blank screen or a page of misleading zeros.
 */
export default function AppError({
  error,
  reset,
  unstable_retry,
}: {
  error: Error & { digest?: string }
  reset: () => void
  /** Next 16: re-fetches the segment's data and re-renders (reset only re-renders). */
  unstable_retry?: () => void
}) {
  useEffect(() => {
    console.error('[app] page error', error)
  }, [error])

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 rounded-card-lg border border-border bg-card px-6 py-10 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-fail-muted text-fail">
        <AlertTriangle size={20} />
      </span>
      <div>
        <h1 className="text-lg font-semibold text-text-primary">This page couldn’t load</h1>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-text-secondary">
          Something went wrong fetching its data — usually a dropped connection. Nothing you entered has been lost.
        </p>
        {error.digest && <p className="mt-2 text-[11.5px] text-text-muted">Reference: {error.digest}</p>}
      </div>
      <div className="flex gap-2.5">
        <button
          type="button"
          onClick={() => (unstable_retry ? unstable_retry() : reset())}
          className="inline-flex items-center gap-2 rounded-[10px] bg-chart-1 px-4 py-2.5 text-[13px] font-semibold text-card transition hover:brightness-110"
        >
          <RotateCw size={14} /> Try again
        </button>
        <Link href="/dashboard" className="rounded-[10px] border border-border px-4 py-2.5 text-[13px] font-semibold text-text-primary hover:bg-subtle">
          Go to dashboard
        </Link>
      </div>
    </div>
  )
}
