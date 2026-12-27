'use client'

import { useCallback, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Lock, LockOpen } from 'lucide-react'
import { setCostsMonthFinalized } from '@/app/(app)/operating-costs/actions'
import { BTN_PRIMARY, BTN_SECONDARY, BTN_TEAL } from '@/components/business/PageHeader'
import { BusinessDialog } from '@/components/business/Dialog'
import { aed } from '@/components/marketing/ui'
import { cn } from '@/lib/utils'

const OFFLINE = 'Could not reach the server. Check your connection and try again.'

/** "24 Oct 2026, 3:56 pm" in Dubai time — built by hand so server and browser agree. */
export function closedAt(iso: string) {
  const d = new Date(new Date(iso).getTime() + 4 * 3600_000)
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]
  const h = d.getUTCHours()
  return `${d.getUTCDate()} ${mon} ${d.getUTCFullYear()}, ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

export interface CloseSummary {
  fuel: number
  /** null = not shown (the admin). */
  commission: number | null
  alaan: number
  other: number
  total: number
  /** Fixed bills with nothing typed for the month. */
  blankBills: number
  /** Days of extra distance the CEO hasn't answered: they pay the limit. */
  waitingDistance: number
}

/**
 * Month-end close for Operating costs (v591 "Finalize <month>"), at the foot of
 * the Month view. The CEO finalizes — locking every cost input for the month —
 * or reopens it; the Admin sees the state only. Inspectors never get here.
 */
export function FinalizeBar({
  month,
  monthLabel,
  finalizedAt,
  canAct,
  tooEarly,
  summary,
}: {
  /** YYYY-MM */
  month: string
  monthLabel: string
  finalizedAt: string | null
  canAct: boolean
  /** Why it can't be finalized yet (the month is still running); null = it can. */
  tooEarly: string | null
  summary: CloseSummary
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const finalized = finalizedAt !== null
  // Stable: the dialog's focus handling re-runs whenever onClose changes.
  const close = useCallback(() => setOpen(false), [])

  const run = () =>
    start(async () => {
      setError(null)
      const r = await setCostsMonthFinalized(month, !finalized).catch(() => ({ ok: false, error: OFFLINE }))
      if (!r.ok) return setError(r.error ?? 'Could not save.')
      setOpen(false)
      router.refresh()
    })

  return (
    <section
      aria-label={`${monthLabel} close`}
      className={cn('flex flex-wrap items-center justify-between gap-3 rounded-card-lg border px-5 py-4 sm:px-[22px]', finalized ? 'border-chart-1/40 bg-chart-1/[0.06]' : 'border-border bg-card')}
    >
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-[14px] font-semibold text-text-primary">
          {finalized ? <Lock size={15} className="text-chart-1" aria-hidden /> : <LockOpen size={15} className="text-text-secondary" aria-hidden />}
          {finalized ? `${monthLabel} is finalized` : `${monthLabel} · Draft`}
        </p>
        <p className="mt-0.5 text-[12.5px] leading-snug text-text-secondary">
          {finalized
            ? `Finalized ${closedAt(finalizedAt)} · every cost for the month is locked.`
            : canAct
              ? `Changes save automatically. ${tooEarly ?? 'Finalize when month-end entry is complete.'}`
              : 'Changes save automatically. The CEO finalizes the month.'}
        </p>
      </div>
      {canAct && (
        <button
          type="button"
          disabled={!finalized && tooEarly !== null}
          onClick={() => setOpen(true)}
          className={cn(finalized || tooEarly ? BTN_SECONDARY : BTN_PRIMARY, 'w-full justify-center disabled:opacity-60 sm:w-auto')}
        >
          {finalized ? 'Reopen month' : `Finalize ${monthLabel}`}
        </button>
      )}

      {open && (
        <BusinessDialog
          title={finalized ? `Reopen ${monthLabel}?` : `Finalize ${monthLabel} operating costs?`}
          onClose={close}
          busy={pending}
          footer={
            <div className="space-y-3">
              {error && (
                <p role="alert" className="text-[13px] font-medium text-fail">
                  {error}
                </p>
              )}
              <div className="flex gap-2.5 sm:justify-end">
                <button type="button" disabled={pending} onClick={() => setOpen(false)} className={cn(BTN_SECONDARY, 'flex-1 justify-center sm:flex-none')}>
                  Cancel
                </button>
                <button type="button" disabled={pending} onClick={run} className={cn(BTN_TEAL, 'flex-[2] sm:flex-none')}>
                  {pending ? 'Saving…' : finalized ? 'Reopen month' : `Finalize ${monthLabel}`}
                </button>
              </div>
            </div>
          }
        >
          {finalized ? (
            <p className="text-[13.5px] leading-snug text-text-secondary">The month goes back to Draft and its costs, fuel and Alaan figures become editable again.</p>
          ) : (
            <div className="space-y-3 text-left">
              <dl className="divide-y divide-border rounded-xl border border-border text-[13.5px]">
                {(
                  [
                    ['Fuel', summary.fuel],
                    ['Commission', summary.commission],
                    ['Alaan (Salik + parking)', summary.alaan],
                    ['Other costs', summary.other],
                  ] as const
                ).filter(([, v]) => v !== null).map(([label, v]) => (
                  <div key={label} className="flex items-center justify-between px-3.5 py-2.5">
                    <dt className="text-text-secondary">{label}</dt>
                    <dd className="font-semibold tabular-nums text-text-primary">{aed(v)}</dd>
                  </div>
                ))}
                <div className="flex items-center justify-between bg-subtle/60 px-3.5 py-2.5">
                  <dt className="font-semibold text-text-primary">Total operating costs</dt>
                  <dd className="font-bold tabular-nums text-text-primary">{aed(summary.total)}</dd>
                </div>
              </dl>
              {summary.blankBills > 0 && (
                <p className="rounded-xl bg-attention-muted px-3.5 py-2.5 text-[12.5px] leading-snug text-text-primary">
                  {summary.blankBills} fixed bill{summary.blankBills === 1 ? ' is' : 's are'} blank — blank counts as AED 0.
                </p>
              )}
              {summary.waitingDistance > 0 && (
                <p className="rounded-xl bg-attention-muted px-3.5 py-2.5 text-[12.5px] leading-snug text-text-primary">
                  {summary.waitingDistance} day{summary.waitingDistance === 1 ? '' : 's'} of extra distance still to approve — not answered pays only the allowed distance.
                </p>
              )}
              <p className="text-[12.5px] leading-snug text-text-secondary">Finalizing locks the month: no cost, bill, fuel or Alaan figure can change until you reopen it.</p>
            </div>
          )}
        </BusinessDialog>
      )}
    </section>
  )
}
