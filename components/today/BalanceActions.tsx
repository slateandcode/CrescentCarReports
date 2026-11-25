'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Banknote, Copy, Loader2 } from 'lucide-react'
import { collectBalanceCash } from '@/app/(app)/bookings/actions'
import { cn } from '@/lib/utils'

const aed = (n: number) => `AED ${n.toLocaleString('en-AE')}`

/**
 * Deposit job (v449): the balance is due after the inspection — the customer
 * pays it on the same booking link, or in cash to the inspector (which then
 * joins their cash in Cash control). Never blocks starting the report.
 * Shown on any day's job; like the cash gate, cash can only be confirmed on
 * the inspection day (`early` = a later day: the link still works).
 */
export function BalanceActions({
  bookingId,
  balance,
  deposit = null,
  payLink,
  early = false,
  compact = false,
}: {
  bookingId: string
  balance: number
  /** AED already paid as the deposit (null when unknown). */
  deposit?: number | null
  payLink: string
  early?: boolean
  compact?: boolean
}) {
  const router = useRouter()
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(payLink)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setError('Copy failed — open the booking for the link.')
    }
  }

  const collect = () =>
    start(async () => {
      setError(null)
      // Idempotent on the server (an already-paid balance is refused, never recorded twice).
      const r = await collectBalanceCash(bookingId).catch(() => ({ ok: false, error: 'Could not reach the server. Try again.' }))
      if (!r.ok) return setError(r.error ?? 'Could not record it.')
      setConfirming(false)
      router.refresh()
    })

  // 44px tall: these get tapped on a phone, in the sun, between jobs.
  const btn =
    'inline-flex min-h-[44px] items-center gap-1.5 rounded-input border border-border bg-card px-3.5 text-[13px] font-semibold text-text-primary transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-60'
  return (
    <div className={cn('rounded-input border border-attention/30 bg-attention-muted px-3.5 py-3', compact && 'px-3 py-2.5')}>
      {deposit != null && deposit > 0 && <p className="text-[12px] font-medium tabular-nums text-text-secondary">Deposit paid · {aed(deposit)}</p>}
      <p className="text-[13px] font-semibold tabular-nums text-text-primary">
        Balance {aed(balance)} due after the inspection
        <span className="ml-1 font-normal text-text-secondary">— same link, or cash to you</span>
      </p>
      {confirming ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-[12.5px] text-text-secondary">Collected {aed(balance)} in cash?</span>
          <button type="button" onClick={collect} disabled={pending} className={cn(btn, 'border-transparent bg-chart-2 text-[#103C3B] hover:brightness-95')}>
            {pending && <Loader2 size={13} className="animate-spin" />} Yes, collected
          </button>
          <button type="button" onClick={() => setConfirming(false)} disabled={pending} className={btn}>
            Not yet
          </button>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" onClick={copy} className={btn}>
            <Copy size={13} /> {copied ? 'Copied' : 'Copy balance link'}
          </button>
          <button type="button" onClick={() => setConfirming(true)} disabled={early} className={btn} title={early ? 'Cash can be confirmed on the inspection day.' : undefined}>
            <Banknote size={13} /> Balance collected in cash
          </button>
          {early && <span className="text-[12px] text-text-secondary">Cash can be confirmed on the inspection day.</span>}
        </div>
      )}
      {error && <p className="mt-1.5 text-[12px] font-medium text-fail">{error}</p>}
    </div>
  )
}
