'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { cn } from '@/lib/utils'
import { saveFuelCardSpend } from '@/app/(app)/operating-costs/actions'
import { DASH, aed0 } from './parts'

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * The person grid's Alaan cells for the CEO (Payroll): the month's Alaan
 * petrol as an input, and the recovery it implies — previewed live while
 * typing (client v456 "Potential fuel recovery"), saved on blur or Enter
 * through Operating costs' Alaan action (CEO only). Blank = "Not entered":
 * nothing is recovered; a saved 0 is a real figure.
 */
export function AlaanEntryCells({
  inspectorId,
  month,
  monthShort,
  initial,
  fuelCredit,
  gross,
}: {
  inspectorId: string
  /** YYYY-MM */
  month: string
  monthShort: string
  initial: number | null
  fuelCredit: number
  gross: number
}) {
  const router = useRouter()
  const [value, setValue] = useState(initial === null ? '' : String(initial))
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [message, setMessage] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const typed = value.trim() === '' ? null : Number(value)
  const valid = typed === null || (Number.isFinite(typed) && typed >= 0)
  const dirty = valid && typed !== initial
  const recovery = typed === null || !valid ? null : round2(Math.max(0, typed - fuelCredit))
  const capped = recovery !== null && recovery > Math.max(0, gross)
  // What net would actually take: it floors gross − recovery at 0 (lib/payroll.ts fuelRecovered).
  const recovered = recovery === null ? null : round2(Math.min(recovery, Math.max(0, gross)))

  const save = () => {
    if (!valid) {
      setState('error')
      setMessage('Enter the amount in AED.')
      return
    }
    if (!dirty && state !== 'error') return
    setState('saving')
    setMessage(null)
    start(async () => {
      const r = await saveFuelCardSpend(inspectorId, `${month}-01`, typed).catch(() => ({ ok: false, error: 'could not reach the server' }))
      if (!r.ok) {
        setState('error')
        setMessage(r.error ?? 'Could not save the Alaan fuel spend.')
        return
      }
      setState('saved')
      router.refresh()
    })
  }

  const alaanNote =
    state === 'saving' || pending
      ? 'Saving…'
      : state === 'error'
        ? `Not saved — ${message ?? 'press Enter to retry'}`
        : dirty
          ? 'Press Enter (or leave the field) to save'
          : state === 'saved'
            ? 'Saved'
            : initial === null
              ? `The ${monthShort} card total isn’t in yet`
              : 'Fuel-card total'

  const recoverNote =
    recovery === null
      ? 'Nothing until Alaan is entered'
      : recovery > 0
        ? capped
          ? `${dirty ? 'Would be capped' : 'Capped'} at gross pay`
          : `Alaan above justified fuel${dirty ? ' — not saved yet' : ''}`
        : 'Within justified fuel'

  return (
    <>
      <div className="min-w-0 bg-card px-4 py-3.5 sm:px-5">
        <dt>
          <label htmlFor={`alaan-${inspectorId}`} className="text-[12px] font-medium text-text-secondary">
            Alaan fuel spend
          </label>
        </dt>
        <dd className="mt-1">
          <span
            className={cn(
              'flex h-9 items-center gap-1.5 rounded-input border bg-card px-2.5 transition-colors focus-within:border-chart-1',
              state === 'error' || !valid ? 'border-fail' : 'border-border',
            )}
          >
            <span className="text-[12px] font-semibold text-text-muted">AED</span>
            <input
              id={`alaan-${inspectorId}`}
              value={value}
              onChange={(e) => {
                setValue(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))
                if (state !== 'error') setState('idle')
              }}
              onBlur={save}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  save()
                }
              }}
              inputMode="decimal"
              placeholder="Not entered"
              className="w-full min-w-0 bg-transparent text-[15px] font-semibold text-text-primary outline-none tabular-nums placeholder:text-[13px] placeholder:font-normal placeholder:text-text-muted"
            />
          </span>
        </dd>
        <p role={state === 'error' ? 'alert' : undefined} className={cn('mt-1 text-[11.5px] leading-snug', state === 'error' ? 'font-medium text-fail' : 'text-text-secondary')}>
          {alaanNote}
        </p>
      </div>
      <div className="min-w-0 bg-card px-4 py-3.5 sm:px-5" aria-live="polite">
        <dt className="text-[12px] font-medium text-text-secondary">{dirty ? 'Recover from salary · not saved' : 'Recover from salary'}</dt>
        <dd className={cn('mt-0.5 whitespace-nowrap text-[18px] font-semibold tracking-tight tabular-nums', recovered ? 'text-fail' : 'text-text-muted')}>{recovered ? `− ${aed0(recovered)}` : DASH}</dd>
        <p className="mt-0.5 text-[11.5px] leading-snug text-text-secondary">{recoverNote}</p>
      </div>
    </>
  )
}
