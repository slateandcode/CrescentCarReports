'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Plus, Trash2 } from 'lucide-react'
import { addSpendCharge, deleteSpendCharge } from '@/app/(app)/marketing/actions'
import { SPEND_CHANNELS, SPEND_KINDS, SPEND_KIND_LABEL, type SpendChannel, type SpendKind } from '@/lib/marketing-types'
import { Segmented } from './Segmented'
import { DatePicker, formatDay, shiftDay } from '@/components/ui/DatePicker'
import { cn } from '@/lib/utils'
import { useDeferredDelete, useHideAncestor } from '@/components/ui/UndoToast'

const Label = ({ children }: { children: React.ReactNode }) => (
  <span className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">{children}</span>
)

/** Short labels for the type switch ("Ad charge" reads better than "Ads" on a form). */
const KIND_OPTION: Record<SpendKind, string> = { ads: 'Ad charge', agency_fee: 'Agency fee', creative: 'Creative / content', other: 'Other marketing' }

/**
 * "Add a charge" — one bank-statement debit at a time, for the channel selected at the top of Spend.
 * No box of its own: it sits inside the channel's spend panel, between the total and the ledger.
 */
export function AddChargeForm({
  today,
  defaultDate = today,
  channel,
  kinds: only,
}: {
  today: string
  /** Starting date — the period's first day when back-filling a period that has ended. */
  defaultDate?: string
  channel: SpendChannel
  /** Limit the type switch (Spend's "Agency fee & other marketing" leaves out ad charges). */
  kinds?: SpendKind[]
}) {
  const router = useRouter()
  const label = SPEND_CHANNELS.find((c) => c.key === channel)!.label
  const kinds = only ?? SPEND_KINDS[channel]
  const [kind, setKind] = useState<SpendKind>(kinds[0])
  const [date, setDate] = useState(defaultDate)
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [error, setError] = useState<string | null>(null)
  // "Added AED 1,441" confirmation, cleared after a few seconds.
  const [saved, setSaved] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const amountRef = useRef<HTMLInputElement>(null)
  const value = Number(amount)
  const ready = value > 0 && !pending

  useEffect(() => {
    if (!saved) return
    const t = setTimeout(() => setSaved(null), 4000)
    return () => clearTimeout(t)
  }, [saved])

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!ready) return
        setError(null)
        start(async () => {
          const k = kinds.includes(kind) ? kind : kinds[0]
          const r = await addSpendCharge({ channel, kind: k, chargeDate: date, amount: value, reference }).catch(() => ({
            ok: false,
            error: 'Could not reach the server. Check your connection and try again.',
          }))
          if (!r.ok) return setError(r.error ?? 'Could not save.')
          const what = k === 'ads' ? `${label} ads` : `${channel === 'shared' ? 'shared ' : ''}${SPEND_KIND_LABEL[k].toLowerCase()}`
          setSaved(`Added AED ${value.toLocaleString('en-AE', { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 })} · ${what} · ${date === today ? 'today' : formatDay(date, false)}`)
          setAmount('')
          setReference('')
          // Ready for the next debit straight away.
          amountRef.current?.focus()
          router.refresh()
        })
      }}
    >
      <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[14px] font-semibold text-text-primary">{channel === 'shared' ? 'Add a shared marketing cost' : `Add a ${label} charge`}</h3>
        {saved ? (
          <span role="status" className="inline-flex animate-scale-in items-center gap-1.5 text-xs font-semibold text-chart-positive">
            <Check size={14} /> {saved}
          </span>
        ) : (
          <span className="text-xs text-text-secondary">
            {channel === 'shared'
              ? 'Costs for every channel (tools, content) — they come off the blended contribution only'
              : 'Copy each ad debit exactly as it appears on the business bank statement'}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-3.5">
        <div className="w-[196px]">
          <span className="mb-1.5 flex items-baseline justify-between">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">Date</span>
            <span className="flex gap-2.5 text-[11.5px] font-semibold">
              {[
                ['Today', today],
                ['Yesterday', shiftDay(today, -1)],
              ].map(([l, v]) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setDate(v)}
                  // A 36px-tall hit area on the small text; the negative margin keeps the label row as it was.
                  className={cn('-my-2.5 inline-flex min-h-9 items-center', date === v ? 'text-chart-1' : 'text-text-secondary hover:text-text-primary')}
                >
                  {l}
                </button>
              ))}
            </span>
          </span>
          <DatePicker value={date} onChange={setDate} max={today} label="Charge date" />
        </div>
        {kinds.length > 1 && (
          <div>
            <Label>Type</Label>
            <Segmented label="Type" options={kinds.map((k) => ({ value: k, label: KIND_OPTION[k] }))} value={kind} onChange={setKind} />
          </div>
        )}
        <label>
          <Label>Amount</Label>
          <span className="flex h-[42px] w-[140px] items-center gap-2 rounded-input border border-border bg-card px-3 focus-within:border-chart-1">
            <span className="text-[13px] font-semibold text-text-secondary">AED</span>
            <input
              ref={amountRef}
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
              inputMode="decimal"
              placeholder="0.00"
              aria-label="Amount in AED"
              className="w-full self-stretch bg-transparent text-[13px] font-medium text-text-primary outline-none placeholder:text-text-muted"
              required
            />
          </span>
        </label>
        <label className="min-w-[200px] flex-1">
          {/* One field for both (v456 "Campaign / supplier"): who or what it paid for, plus any note. */}
          <Label>Campaign / supplier · notes</Label>
          <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder={
              kind === 'agency_fee'
                ? 'e.g. Agency monthly retainer — October'
                : kind === 'creative'
                  ? 'e.g. Content shoot — ad videos'
                  : kind === 'other'
                    ? 'e.g. Canva subscription'
                    : `e.g. ${label} Search campaign · ${label.toUpperCase()} ADS 27 SEP`
            } className="input-base h-[42px] min-h-0 py-0 text-[13px]" />
        </label>
        <button
          type="submit"
          disabled={!ready}
          title={value > 0 ? undefined : 'Enter an amount first'}
          className="h-[42px] rounded-[10px] bg-chart-1 px-[18px] text-[13px] font-semibold text-card transition-opacity disabled:opacity-40"
        >
          {pending ? 'Saving…' : 'Add charge'}
        </button>
      </div>
      {error && <p className="mt-3 text-[12.5px] font-medium text-fail">{error}</p>}
    </form>
  )
}

/**
 * The ad-charge row of an "<Channel> Ads bank charges" card (v591): charge date,
 * amount (fils allowed — 742.18), bank reference / note, "+ Add charge". Always an
 * ad charge ('ads') for that channel; the agency fee and other costs live on Spend.
 */
export function AddAdChargeRow({ channel, label, today, defaultDate }: { channel: 'google' | 'tiktok' | 'meta'; label: string; today: string; defaultDate: string }) {
  const router = useRouter()
  const [date, setDate] = useState(defaultDate)
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const amountRef = useRef<HTMLInputElement>(null)
  const value = Number(amount)
  const ready = value > 0 && !pending

  useEffect(() => {
    if (!saved) return
    const t = setTimeout(() => setSaved(null), 4000)
    return () => clearTimeout(t)
  }, [saved])

  return (
    <form
      aria-label={`Add a ${label} Ads charge`}
      onSubmit={(e) => {
        e.preventDefault()
        if (!ready) return
        setError(null)
        start(async () => {
          const r = await addSpendCharge({ channel, kind: 'ads', chargeDate: date, amount: value, reference }).catch(() => ({
            ok: false,
            error: 'Could not reach the server. Check your connection and try again.',
          }))
          if (!r.ok) return setError(r.error ?? 'Could not save.')
          setSaved(`Added AED ${value.toLocaleString('en-AE', { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 })} · ${date === today ? 'today' : formatDay(date, false)}`)
          setAmount('')
          setReference('')
          amountRef.current?.focus()
          router.refresh()
        })
      }}
      className="flex flex-wrap items-end gap-3"
    >
      <div className="w-full sm:w-[176px]">
        <Label>Charge date</Label>
        <DatePicker value={date} onChange={setDate} max={today} label="Charge date" />
      </div>
      <label className="w-[150px]">
        <Label>Amount (AED)</Label>
        <span className="flex h-[42px] items-center gap-2 rounded-input border border-border bg-card px-3 focus-within:border-chart-1">
          <span className="text-[13px] font-semibold text-text-secondary">AED</span>
          <input
            ref={amountRef}
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
            inputMode="decimal"
            placeholder="e.g. 742.18"
            aria-label="Amount in AED"
            className="w-full min-w-0 self-stretch bg-transparent text-[13px] font-medium text-text-primary outline-none placeholder:text-text-muted"
            required
          />
        </span>
      </label>
      <label className="min-w-[180px] flex-1">
        <Label>Bank reference / note</Label>
        <input
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder={`e.g. ${label.toUpperCase()} ADS 123456`}
          aria-label="Bank reference or note"
          className="input-base h-[42px] min-h-0 py-0 text-[13px]"
        />
      </label>
      <button
        type="submit"
        disabled={!ready}
        title={value > 0 ? undefined : 'Enter an amount first'}
        className="inline-flex h-[42px] items-center gap-1.5 rounded-[10px] bg-chart-1 px-[18px] text-[13px] font-semibold text-card transition-opacity disabled:opacity-40"
      >
        <Plus size={15} strokeWidth={2.5} />
        {pending ? 'Saving…' : 'Add charge'}
      </button>
      {(saved || error) && (
        <p role="status" className={cn('w-full text-[12.5px] font-semibold', error ? 'text-fail' : 'text-chart-positive')}>
          {error ?? (
            <span className="inline-flex items-center gap-1.5">
              <Check size={14} /> {saved}
            </span>
          )}
        </p>
      )}
    </form>
  )
}

/**
 * One tap deletes the ledger line (its row hides at once) with a 6 s Undo —
 * the delete reaches the server only when that window closes.
 */
export function DeleteChargeButton({ id, label }: { id: string; /** Shown in the toast: "Deleted · AED 1,441 · 7 Oct". */ label?: string }) {
  const router = useRouter()
  const del = useDeferredDelete()
  const ref = useRef<HTMLButtonElement>(null)
  // The row is server-rendered; hide it while the delete can still be undone.
  useHideAncestor(ref, del.isHidden(id))
  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={() => del.remove(id, { label, commit: () => deleteSpendCharge(id), onDone: () => router.refresh() })}
        aria-label="Delete charge"
        className="-my-1.5 inline-flex h-9 w-9 items-center justify-center rounded-md text-text-muted hover:bg-subtle hover:text-fail"
      >
        <Trash2 size={14} />
      </button>
      {del.toast}
    </>
  )
}
