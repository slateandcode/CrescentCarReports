'use client'

import { useCallback, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Lock, LockOpen } from 'lucide-react'
import { markCashCollected, receiveCash, setCashMonthClose, undoCashCollected, undoCashReceipt } from '@/app/(app)/cash/actions'
import { toCents, fromCents } from '@/lib/cash-batch'
import { BusinessDialog, DialogLabel } from '@/components/business/Dialog'
import { BTN_SECONDARY } from '@/components/business/PageHeader'
import { DatePicker } from '@/components/ui/DatePicker'
import { cn } from '@/lib/utils'

const nf0 = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })
const nf2 = new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const num = (v: number) => (Number.isInteger(Math.round(v * 100) / 100) ? nf0 : nf2).format(v)
/** "AED 479" / "AED 12.50" (CashParts aedExact). */
const aedx = (v: number) => `AED ${num(v)}`
const OFFLINE = 'Could not reach the server. Check your connection and try again.'

/** Small text action on a job row: at least 36px tall for a thumb. */
const ROW_ACTION = 'inline-flex min-h-9 items-center whitespace-nowrap rounded-[10px] px-2.5 text-[12.5px] font-semibold transition-colors'

/**
 * The cash gate's "Mark collected" → confirm the amount → saved. Two steps so
 * a stray tap on a phone can't record money that wasn't taken.
 */
export function MarkCollectedButton({ bookingId, amount }: { bookingId: string; amount: number }) {
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  if (!confirming)
    return (
      <button
        type="button"
        onClick={() => {
          setError(null)
          setConfirming(true)
        }}
        className={cn(ROW_ACTION, 'border border-border text-text-primary hover:bg-subtle')}
      >
        Mark collected
      </button>
    )

  return (
    <div className="flex flex-col items-end gap-1">
      <span className="inline-flex flex-wrap items-center justify-end gap-x-2 text-[12.5px]">
        <span className="text-text-secondary">Taken {aedx(amount)}?</span>
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await markCashCollected(bookingId).catch(() => ({ ok: false, error: OFFLINE }))
              if (!r.ok) return setError(r.error ?? 'Could not save.')
              setConfirming(false)
              router.refresh()
            })
          }
          className={cn(ROW_ACTION, 'bg-chart-1 text-card hover:brightness-110 disabled:opacity-60')}
        >
          {pending ? 'Saving…' : 'Confirm'}
        </button>
        <button type="button" disabled={pending} onClick={() => setConfirming(false)} className={cn(ROW_ACTION, 'text-text-secondary hover:bg-subtle')}>
          Cancel
        </button>
      </span>
      {error && <span className="text-[11.5px] font-medium text-fail">{error}</span>}
    </div>
  )
}

/** One owed job, as the Receive dialog lists it (labels pre-formatted on the server). */
export interface OwedJobView {
  id: string
  customer: string
  /** "14 Oct · 2:00 PM" */
  when: string
  /** AED still owed. */
  owed: number
  /** AED taken on site. */
  amount: number
  /** A receipt can't be dated before the day the cash was taken. */
  collectedDay: string
}

/** Oldest job first, the same rule the server saves with. */
function allocate(jobs: OwedJobView[], amount: number, date: string): Map<string, number> {
  const out = new Map<string, number>()
  let left = toCents(amount)
  for (const j of jobs) {
    if (left <= 0) break
    if (j.collectedDay > date) continue
    const take = Math.min(left, toCents(j.owed))
    out.set(j.id, fromCents(take))
    left -= take
  }
  return out
}

/**
 * The CEO's "Receive from <name>" on a person's card: amount (defaults to what
 * they should have; partial is fine), date (today), note. Applied to their
 * oldest owed jobs first.
 */
export function ReceiveButton({
  personId,
  name,
  month,
  monthLabel,
  owed,
  jobs,
  today,
  disabled = false,
}: {
  personId: string
  name: string
  month: string
  monthLabel: string
  owed: number
  jobs: OwedJobView[]
  today: string
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <>
      <button type="button" disabled={disabled || owed <= 0} onClick={() => setOpen(true)} className="btn-primary w-full px-4 text-[13.5px] sm:w-auto">
        Receive from {name}
      </button>
      {open && <ReceiveDialog personId={personId} name={name} month={month} monthLabel={monthLabel} owed={owed} jobs={jobs} today={today} onClose={close} />}
    </>
  )
}

const parseAed = (s: string) => (s.trim() === '' ? null : Number(s))

function ReceiveDialog({
  personId,
  name,
  month,
  monthLabel,
  owed,
  jobs,
  today,
  onClose,
}: {
  personId: string
  name: string
  month: string
  monthLabel: string
  owed: number
  jobs: OwedJobView[]
  today: string
  onClose: () => void
}) {
  const router = useRouter()
  const earliest = jobs.map((j) => j.collectedDay).sort()[0] ?? today
  const [amount, setAmount] = useState(String(owed))
  const [date, setDate] = useState(today)
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const v = parseAed(amount)
  const byDate = fromCents(jobs.filter((j) => j.collectedDay <= date).reduce((a, j) => a + toCents(j.owed), 0))
  const problem =
    v === null || !Number.isFinite(v) || toCents(v) <= 0
      ? 'Enter the amount actually received.'
      : toCents(v) > toCents(owed)
        ? `${name} should have ${aedx(owed)} — it can’t be more.`
        : toCents(v) > toCents(byDate)
          ? `Only ${aedx(byDate)} of it had been collected by then. Pick a later date.`
          : null
  const lines = problem ? new Map<string, number>() : allocate(jobs, v!, date)
  const stays = problem ? 0 : fromCents(toCents(owed) - toCents(v!))

  const save = () =>
    start(async () => {
      setError(null)
      const r = await receiveCash({ personId, month, amount: v ?? 0, date, note, expectedOwed: owed }).catch(() => ({ ok: false, error: OFFLINE }))
      if (!r.ok) return setError(r.error ?? 'Could not save.')
      onClose()
      router.refresh()
    })

  return (
    <BusinessDialog
      title={`Receive from ${name}`}
      sub={
        <span className="tabular-nums">
          {monthLabel} · should have <span className="font-semibold text-text-primary">{aedx(owed)}</span>
        </span>
      }
      onClose={onClose}
      busy={pending}
      footer={
        <div className="space-y-3">
          {error && (
            <p role="alert" className="text-[13px] font-medium text-fail">
              {error}
            </p>
          )}
          <div className="flex gap-2.5 sm:justify-end">
            <button type="button" disabled={pending} onClick={onClose} className={cn(BTN_SECONDARY, 'flex-1 justify-center sm:flex-none')}>
              Cancel
            </button>
            <button type="button" disabled={pending || Boolean(problem)} onClick={save} className="btn-primary flex-[2] px-4 text-[13.5px] sm:flex-none">
              {pending ? 'Saving…' : `Confirm received from ${name}`}
            </button>
          </div>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 xs:grid-cols-2">
        <div>
          <DialogLabel htmlFor="receive-amount">Amount received</DialogLabel>
          <span className={cn('flex h-[42px] items-center gap-2 rounded-input border bg-card px-3 focus-within:border-chart-1', problem && amount !== '' ? 'border-fail/60' : 'border-border')}>
            <span className="text-[13px] font-semibold text-text-secondary">AED</span>
            <input
              id="receive-amount"
              value={amount}
              onChange={(e) => {
                setError(null)
                setAmount(e.target.value.replace(/[^\d.]/g, ''))
              }}
              inputMode="decimal"
              placeholder="0"
              className="w-full min-w-0 bg-transparent text-[14px] font-medium text-text-primary outline-none tabular-nums placeholder:text-text-muted"
            />
          </span>
          {problem ? (
            <span className="mt-1 block text-[11.5px] font-medium text-fail">{problem}</span>
          ) : toCents(v ?? 0) !== toCents(owed) ? (
            <button type="button" onClick={() => setAmount(String(owed))} className="mt-0.5 inline-flex min-h-8 items-center text-[11.5px] font-semibold text-chart-1 hover:underline">
              All of it · {aedx(owed)}
            </button>
          ) : (
            <span className="mt-1 block text-[11.5px] text-text-secondary">Change it if you only received part.</span>
          )}
        </div>
        <div>
          <DialogLabel>Date received</DialogLabel>
          <DatePicker value={date} onChange={setDate} min={earliest} max={today} label="Date received" />
        </div>
      </div>

      <div className="mt-4">
        <DialogLabel htmlFor="receive-note">Note · optional</DialogLabel>
        <input
          id="receive-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={250}
          placeholder="e.g. rest next week"
          className="input-base h-[42px] min-h-0 py-0 text-[14px]"
        />
      </div>

      {stays > 0 && (
        <p className="mt-4 rounded-xl bg-subtle px-3.5 py-2.5 text-[12.5px] text-text-secondary">
          <span className="font-semibold text-text-primary tabular-nums">{aedx(stays)}</span> stays with {name}.
        </p>
      )}

      <p className="mt-5 pb-2 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">Applied to the oldest jobs first</p>
      <ul className="-mx-5 divide-y divide-border border-y border-border sm:-mx-6">
        {jobs.map((j) => {
          const got = lines.get(j.id) ?? 0
          const after = fromCents(toCents(j.owed) - toCents(got))
          const already = fromCents(toCents(j.amount) - toCents(j.owed))
          return (
            <li key={j.id} className="flex items-start gap-3 px-5 py-2.5 sm:px-6">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold text-text-primary">{j.customer || j.id}</span>
                <span className="block text-[11.5px] text-text-secondary">
                  {j.when} · {j.id}
                </span>
              </span>
              <span className="flex flex-col items-end text-right">
                <span className="whitespace-nowrap text-[13px] font-semibold text-text-primary tabular-nums">{aedx(j.owed)}</span>
                <span className={cn('mt-0.5 whitespace-nowrap text-[11px] font-semibold tabular-nums', got <= 0 ? 'text-text-secondary' : after <= 0 ? 'text-chart-positive' : 'text-text-primary')}>
                  {got <= 0
                    ? j.collectedDay > date
                      ? 'Collected after this date'
                      : 'Stays owed'
                    : after <= 0
                      ? 'Received in full'
                      : `AED ${num(already + got)} of ${num(j.amount)} received`}
                </span>
              </span>
            </li>
          )
        })}
      </ul>
    </BusinessDialog>
  )
}

/** "Record as received" on one job: everything still owed on it, dated today. Two taps. */
export function RecordJobReceived({ personId, month, bookingId, owed, today }: { personId: string; month: string; bookingId: string; owed: number; today: string }) {
  const router = useRouter()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  if (!asking)
    return (
      <button type="button" onClick={() => setAsking(true)} className={cn(ROW_ACTION, '-mr-2.5 text-chart-1 hover:bg-subtle')}>
        Record as received
      </button>
    )
  return (
    <div className="flex flex-col items-end gap-1">
      <span className="inline-flex flex-wrap items-center justify-end gap-x-1.5 text-[12.5px]">
        <span className="text-text-secondary tabular-nums">Received {aedx(owed)}?</span>
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null)
              const r = await receiveCash({ personId, month, amount: owed, date: today, expectedOwed: owed, bookingId }).catch(() => ({ ok: false, error: OFFLINE }))
              if (!r.ok) return setError(r.error ?? 'Could not save.')
              setAsking(false)
              router.refresh()
            })
          }
          className={cn(ROW_ACTION, 'bg-chart-1 text-card hover:brightness-110 disabled:opacity-60')}
        >
          {pending ? 'Saving…' : 'Confirm'}
        </button>
        <button type="button" disabled={pending} onClick={() => setAsking(false)} className={cn(ROW_ACTION, 'text-text-secondary hover:bg-subtle')}>
          Cancel
        </button>
      </span>
      {error && <span className="max-w-[260px] text-right text-[11.5px] font-medium text-fail">{error}</span>}
    </div>
  )
}

/** Undo a receipt recorded by mistake (CEO): "Undo" → "Undo receipt?" → done. */
export function UndoReceiptButton({ receiptId, month }: { receiptId: string; month: string }) {
  const router = useRouter()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  return (
    <span className="flex flex-col items-end">
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (!asking) return setAsking(true)
          start(async () => {
            setError(null)
            const r = await undoCashReceipt(receiptId, month).catch(() => ({ ok: false, error: OFFLINE }))
            if (!r.ok) {
              setAsking(false)
              return setError(r.error ?? 'Could not undo.')
            }
            router.refresh()
          })
        }}
        onBlur={() => !pending && setAsking(false)}
        className={cn(ROW_ACTION, '-mr-2.5', asking ? 'text-fail hover:bg-fail-muted' : 'text-text-secondary hover:bg-subtle hover:text-text-primary')}
      >
        {pending ? 'Undoing…' : asking ? 'Undo receipt?' : 'Undo'}
      </button>
      {error && <span className="max-w-[220px] text-right text-[11.5px] font-medium text-fail">{error}</span>}
    </span>
  )
}

/** CEO / manager undo for a mistaken "Mark collected", while none of the cash has been received. */
export function UndoCollectionButton({ bookingId, customer, amount, holderName, collected }: { bookingId: string; customer: string; amount: number; holderName: string | null; collected: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const close = useCallback(() => {
    setOpen(false)
    setError(null)
  }, [])

  const undo = () =>
    start(async () => {
      setError(null)
      const r = await undoCashCollected(bookingId).catch(() => ({ ok: false, error: OFFLINE }))
      if (!r.ok) return setError(r.error ?? 'Could not undo.')
      setOpen(false)
      router.refresh()
    })

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cn(ROW_ACTION, '-mr-2.5 text-text-secondary hover:bg-subtle hover:text-fail')}>
        Undo collection
      </button>
      {open && (
        <BusinessDialog
          title="Undo this collection?"
          sub={`${bookingId} · ${customer}`}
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
                <button type="button" disabled={pending} onClick={close} className={cn(BTN_SECONDARY, 'flex-1 justify-center sm:flex-none')}>
                  Keep it
                </button>
                <button type="button" disabled={pending} onClick={undo} className="btn-danger flex-[2] px-4 text-[13px] sm:flex-none">
                  {pending ? 'Undoing…' : 'Undo collection'}
                </button>
              </div>
            </div>
          }
        >
          <div className="space-y-3 text-[13.5px] leading-relaxed text-text-secondary">
            <p>
              {aedx(amount)} was marked collected{holderName ? ` by ${holderName}` : ''} on {collected}. Undoing moves the job back to{' '}
              <span className="font-semibold text-text-primary">not collected</span>
              {holderName ? `, and ${holderName} no longer has to hand it over` : ''}.
            </p>
            <p className="rounded-xl bg-subtle px-3.5 py-2.5 text-[12.5px]">Use this only when “Mark collected” was tapped by mistake and the customer hasn’t actually paid.</p>
          </div>
        </BusinessDialog>
      )}
    </>
  )
}

/**
 * The CEO's Finalize / Reopen for a cash month. While anything is still out the
 * button is disabled and says why; otherwise two taps — the first spells out
 * the month's totals (the same figures as the page), the second does it.
 */
export function CashCloseButton({
  month,
  monthLabel,
  finalized,
  blocker,
  confirmText,
}: {
  month: string
  monthLabel: string
  finalized: boolean
  /** Why it can't be finalized yet; null = it can. */
  blocker: string | null
  confirmText: string
}) {
  const router = useRouter()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const run = () =>
    start(async () => {
      setError(null)
      const r = await setCashMonthClose(month, !finalized).catch(() => ({ ok: false, error: OFFLINE }))
      if (!r.ok) return setError(r.error ?? 'Could not save.')
      setAsking(false)
      router.refresh()
    })

  if (!asking)
    return (
      <div className="flex w-full flex-col items-stretch gap-1.5 sm:w-auto sm:items-end">
        <button
          type="button"
          disabled={!finalized && Boolean(blocker)}
          onClick={() => setAsking(true)}
          className={cn('px-4 text-[13.5px]', finalized || blocker ? 'btn-secondary' : 'btn-primary')}
        >
          {finalized ? <LockOpen size={16} aria-hidden /> : <Lock size={16} aria-hidden />}
          {finalized ? 'Reopen month' : `Finalize ${monthLabel}`}
        </button>
        {!finalized && blocker && <p className="text-[12px] font-medium text-text-secondary sm:text-right">{blocker}</p>}
        {error && <p className="text-[12px] font-medium text-fail sm:text-right">{error}</p>}
      </div>
    )
  return (
    <div role="alertdialog" aria-label={finalized ? 'Reopen month' : `Finalize ${monthLabel}`} className="w-full rounded-card border border-border bg-subtle/60 p-3.5 sm:max-w-md">
      <p className="text-[13px] leading-snug text-text-primary">{confirmText}</p>
      {error && <p className="mt-2 text-[12px] font-medium text-fail">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={pending} onClick={run} className={cn('px-4 text-[13.5px]', finalized ? 'btn-secondary' : 'btn-primary')}>
          {pending ? 'Saving…' : finalized ? 'Reopen' : `Finalize ${monthLabel}`}
        </button>
        <button type="button" disabled={pending} onClick={() => setAsking(false)} className="btn-secondary px-4 text-[13.5px]">
          Cancel
        </button>
      </div>
    </div>
  )
}
