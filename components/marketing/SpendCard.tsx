'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { LockOpen } from 'lucide-react'
import { cn } from '@/lib/utils'
import { reopenMarketingMonth, saveAdSpend, saveAgencyFee } from '@/app/(app)/marketing/actions'
import { dayLabel, daysLate, dueDay, viewShort, type HalfLine, type HalfSpend } from '@/lib/marketing-halves'
import type { AdChannel } from '@/lib/marketing-types'

const OFFLINE = { ok: false, error: 'Could not reach the server. Try again.' }
const dubaiDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date(iso))

/** One channel's ad spend for one half month, on the CEO's channel page: what the admin sent, open to correction. */
export function SpendCard({ channel, label, ym, line, spend, today, locked }: { channel: AdChannel; label: string; ym: string; line: HalfLine; spend: HalfSpend; today: string; locked: boolean }) {
  const router = useRouter()
  const saved = spend.amount === null ? '' : String(spend.amount)
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? saved
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const late = daysLate(dueDay(ym, line), today)
  const same = value === saved && spend.amount !== null
  const save = () => {
    if (locked || pending || value === saved) return
    const amount = value.trim() === '' ? null : Number(value)
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return setError('Enter the amount in AED.')
    start(async () => {
      setError(null)
      const r = await saveAdSpend(ym, line, { [channel]: amount }).catch(() => OFFLINE)
      if (!r.ok) return setError(r.error ?? 'Could not save.')
      setDraft(null)
      router.refresh()
    })
  }
  const note =
    spend.amount === null ? (
      late > 0 ? (
        <span className="font-semibold text-fail">
          Admin is {late} day{late === 1 ? '' : 's'} overdue. Profit leaves out ad spend.
        </span>
      ) : (
        'Waiting for admin. Profit leaves out ad spend until it is in.'
      )
    ) : !spend.typed ? (
      'From the bank charges recorded earlier'
    ) : (
      `${spend.as === 'ceo' ? 'Edited by you' : 'Entered by admin'}${spend.at ? `, ${dayLabel(dubaiDay(spend.at))}` : ''}`
    )
  return (
    <div className="flex flex-col gap-4 rounded-card-lg border border-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h3 className="text-[17px] font-semibold text-text-primary">Ad spend · {viewShort(ym, line === 'ads_1' ? 'mid' : 'h2')}</h3>
        <p className="mt-0.5 text-[13px] text-text-secondary">{error ? <span className="font-medium text-fail">{error}</span> : note}</p>
      </div>
      <div className="flex items-center gap-2">
        <label className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-surface px-3 focus-within:border-accent sm:w-56 sm:flex-none">
          <span className="text-[13px] font-semibold text-text-muted">AED</span>
          <input
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            placeholder="0"
            aria-label={`${label} ad spend`}
            disabled={locked}
            value={value}
            onChange={(e) => {
              setError(null)
              setDraft(e.target.value)
            }}
            onKeyDown={(e) => e.key === 'Enter' && save()}
            className="no-spinner w-full min-w-0 bg-transparent text-right text-[20px] font-semibold tabular-nums text-text-primary outline-none disabled:opacity-60"
          />
        </label>
        <button type="button" onClick={save} disabled={locked || pending} className={same ? 'btn-secondary h-12 w-24 whitespace-nowrap !px-2 text-sm' : 'btn-primary h-12 w-24 text-sm'}>
          {pending ? 'Saving…' : same ? 'Saved ✓' : 'Save'}
        </button>
      </div>
    </div>
  )
}

/** Google's agency fee for the month (the halves each carry half of it). */
export function AgencyFeeCard({ ym, label, fee, locked }: { ym: string; label: string; fee: number; locked: boolean }) {
  const router = useRouter()
  const saved = fee ? String(fee) : ''
  const [value, setValue] = useState(saved)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [pending, start] = useTransition()
  const save = () =>
    start(async () => {
      setError(null)
      const r = await saveAgencyFee(ym, Number(value) || 0).catch(() => OFFLINE)
      if (!r.ok) return setError(r.error ?? 'Could not save.')
      setDone(true)
      router.refresh()
    })
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-card-lg border border-border bg-card px-4 py-3">
      <span className="text-[13px] font-semibold text-text-primary">Agency fee for {label} (AED)</span>
      <input
        type="number"
        min={0}
        step="any"
        inputMode="decimal"
        aria-label="Agency fee"
        placeholder="0"
        disabled={locked}
        value={value}
        onChange={(e) => {
          setDone(false)
          setError(null)
          setValue(e.target.value)
        }}
        onKeyDown={(e) => e.key === 'Enter' && !locked && save()}
        className="input-base no-spinner w-40 text-sm"
      />
      <button type="button" onClick={save} disabled={locked || pending} className="btn-primary h-11 px-4 text-sm">
        {pending ? 'Saving…' : 'Save fee'}
      </button>
      <span role="status" className={cn('text-[12.5px] font-medium', error ? 'text-fail' : 'text-pass')}>
        {error ?? (done && !pending ? 'Saved ✓' : '')}
      </span>
    </div>
  )
}

/** A month finalized before December 2026: its figures stay locked until the CEO reopens it. */
export function FinalizedNote({ ym, label }: { ym: string; label: string }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-card-lg border border-border bg-card px-4 py-3">
      <p className={cn('text-[13px]', error ? 'font-medium text-fail' : 'text-text-secondary')}>{error ?? `${label} was finalized, so its ad spend is locked.`}</p>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null)
            const r = await reopenMarketingMonth(ym).catch(() => OFFLINE)
            if (!r.ok) return setError(r.error ?? 'Could not reopen it.')
            router.refresh()
          })
        }
        className="btn-secondary h-10 min-h-0 px-4 text-[13px]"
      >
        <LockOpen size={15} /> {pending ? 'Opening…' : 'Reopen month'}
      </button>
    </div>
  )
}
