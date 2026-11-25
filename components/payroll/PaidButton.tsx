'use client'

import { useState, useTransition } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import { markPayrollPaid, undoPayrollPaid } from '@/app/(app)/payroll/actions'
import { paidDay } from './parts'

/**
 * Gold "Mark paid", or the green "✓ Paid 1 Oct" chip once paid. Clicking the
 * chip asks "Undo paid?" first; a second click removes the payment.
 */
export function PaidButton({ staffId, month, paidAt, size = 'sm' }: { staffId: string; month: string; paidAt: string | null; size?: 'sm' | 'md' }) {
  const [pending, start] = useTransition()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = (fn: typeof markPayrollPaid) =>
    start(async () => {
      setError(null)
      const r = await fn({ staffId, month }).catch(() => ({ ok: false as const, error: 'Could not reach the server. Try again.' }))
      setConfirming(false)
      if (!r.ok) setError(r.error ?? 'Something went wrong.')
    })

  const pad = size === 'md' ? 'px-4 py-2.5 text-[13px]' : 'min-h-9 px-3 py-1.5 text-[12.5px]'
  return (
    <span className="relative inline-flex flex-col items-end gap-1">
      {paidAt ? (
        <button
          type="button"
          disabled={pending}
          onClick={() => (confirming ? run(undoPayrollPaid) : setConfirming(true))}
          onBlur={() => setConfirming(false)}
          title="Click to undo"
          className={cn(
            'inline-flex items-center gap-1 whitespace-nowrap rounded-full font-semibold transition-colors disabled:opacity-60',
            pad,
            confirming ? 'bg-fail/10 text-fail' : 'bg-chart-positive/15 text-chart-positive hover:bg-chart-positive/25',
          )}
        >
          {confirming ? (
            'Undo paid?'
          ) : (
            <>
              <Check size={13} strokeWidth={2.75} /> Paid {paidDay(paidAt)}
            </>
          )}
        </button>
      ) : (
        <button
          type="button"
          disabled={pending}
          onClick={() => run(markPayrollPaid)}
          className={cn('inline-flex items-center whitespace-nowrap rounded-[10px] bg-chart-2 font-semibold text-[#103C3B] transition hover:brightness-95 disabled:opacity-60', pad)}
        >
          {pending ? 'Saving…' : 'Mark paid'}
        </button>
      )}
      {error && <span className="max-w-[180px] whitespace-normal text-right text-[11px] text-fail">{error}</span>}
    </span>
  )
}
