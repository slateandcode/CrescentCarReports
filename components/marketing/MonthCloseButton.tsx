'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Lock, LockOpen } from 'lucide-react'
import { setMarketingMonthClose } from '@/app/(app)/marketing/actions'

/**
 * The CEO's Finalize / Reopen for a marketing month. Two taps — the first asks,
 * spelling out what the month's totals are and what locks; the second does it.
 */
export function MonthCloseButton({
  month,
  monthLabel,
  finalized,
  tooEarly,
  confirmText,
}: {
  month: string
  monthLabel: string
  finalized: boolean
  /** Why it can't be finalized yet (the month is still running); null = it can. */
  tooEarly: string | null
  confirmText: string
}) {
  const router = useRouter()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const run = () =>
    start(async () => {
      setError(null)
      const r = await setMarketingMonthClose(month, !finalized).catch(() => ({ ok: false, error: 'Could not reach the server. Try again.' }))
      if (!r.ok) return setError(r.error ?? 'Could not save.')
      setAsking(false)
      router.refresh()
    })

  if (!asking)
    return (
      <div className="flex flex-col items-start gap-1 sm:items-end">
        <button type="button" disabled={tooEarly !== null} onClick={() => setAsking(true)} className={finalized || tooEarly ? 'btn-secondary px-4 text-[13.5px]' : 'btn-primary px-4 text-[13.5px]'}>
          {finalized ? <LockOpen size={16} /> : <Lock size={16} />}
          {finalized ? 'Reopen month' : `Finalize ${monthLabel}`}
        </button>
        {tooEarly && <p className="text-[12px] font-medium text-text-secondary sm:text-right">{tooEarly}</p>}
        {error && <p className="text-[12px] font-medium text-fail">{error}</p>}
      </div>
    )
  return (
    <div role="alertdialog" aria-label={finalized ? 'Reopen month' : `Finalize ${monthLabel}`} className="w-full rounded-card border border-border bg-subtle/60 p-3.5 sm:max-w-md">
      <p className="text-[13px] leading-snug text-text-primary">{confirmText}</p>
      {error && <p className="mt-2 text-[12px] font-medium text-fail">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={pending} onClick={run} className={finalized ? 'btn-secondary px-4 text-[13.5px]' : 'btn-primary px-4 text-[13.5px]'}>
          {pending ? 'Saving…' : finalized ? 'Reopen' : `Finalize ${monthLabel}`}
        </button>
        <button type="button" disabled={pending} onClick={() => setAsking(false)} className="btn-secondary px-4 text-[13.5px]">
          Cancel
        </button>
      </div>
    </div>
  )
}
