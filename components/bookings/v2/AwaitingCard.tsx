'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Loader2, Phone } from 'lucide-react'
import { cn, normalizePhoneForWa } from '@/lib/utils'
import { IS_DEMO } from '@/lib/env'
import { cancelHold, confirmBankTransfer, moveHoldToTime, recheckHold, simulatePayment } from '@/app/(app)/bookings/actions'
import type { AvailabilityView, AwaitingState, OptionView } from '@/lib/bookings-data'
import { PAYMENT_METHOD_LABELS, paymentLink, type BookingPaymentMethod } from '@/lib/booking-types'
import { AvailabilityAnswer } from './AvailabilityAnswer'
import { aedText, agoText, slotLabel, whenText } from './bits'

export interface AwaitingItem {
  id: string
  customer: string
  phone: string
  total: number
  /** Deposit bookings: what the link takes now. */
  deposit: number | null
  method: BookingPaymentMethod
  /** "Premium". */
  jobLabel: string
  /** "Dubai Marina" — the area the availability check used. */
  area: string
  date: string
  slot: string
  /** "2021 Mercedes C200" — empty when not taken yet. */
  vehicle: string
  state: AwaitingState
  /** The inspector it's drawn on (tentative — nothing is reserved). */
  holdName: string | null
  /** First Paid Wins: the other customers competing for the same capacity. */
  rivals: string[]
  /** Time taken: who has it now. */
  takenBy: string[]
  callsCustomer: boolean
  /** Time taken: up to 3 times that work now (inspector first name). */
  alternatives: { date: string; slot: string; inspector: string }[]
  /** Time taken: what the customer has been told, or still needs to be. */
  told: { tone: 'todo' | 'done'; text: string } | null
  linkSentAt: string | null
}

/** Each state as a chip; the card's left rule repeats the colour. */
const STATE_CHIP: Record<AwaitingState, { text: string; cls: string; rule: string }> = {
  pending: { text: 'Pending payment', cls: 'bg-chart-2/20 text-text-primary', rule: 'bg-chart-2' },
  fpw: { text: 'First Paid Wins', cls: 'bg-chart-7/15 text-text-primary', rule: 'bg-chart-7' },
  taken: { text: 'Time taken', cls: 'bg-fail-muted text-fail', rule: 'bg-fail' },
}

/**
 * Awaiting payment card (v591): customer, payment method and the state chip;
 * Location / Time / Date as three boxes; car · package · price; the actions.
 * Pending payment reserves nothing — no countdown, no extension. In a First
 * Paid Wins race both customers can pay; the first to pay gets the time and
 * the other's card turns "Time taken": never charged, offered the closest
 * times, with the ready message in Customer updates. The rules live once, in
 * the lane's "Payment rules".
 *
 * `manager` (CEO / Admin) confirms transfers and moves a lost request to a new
 * time; an inspector can copy the link and cancel.
 */
export function AwaitingCard({ item, today, serverNow, manager }: { item: AwaitingItem; today: string; serverNow: number; manager: boolean }) {
  const router = useRouter()
  const [copied, setCopied] = useState(false)
  const [check, setCheck] = useState<AvailabilityView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [pending, start] = useTransition()

  const linked = item.method === 'online' || item.method === 'deposit'
  const taken = item.state === 'taken'

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError(null)
      const r = await fn().catch(() => ({ ok: false, error: 'Could not reach the server. Try again.' }))
      if (!r.ok) return setError(r.error ?? 'Something went wrong.')
      setCheck(null)
      router.refresh()
    })

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(paymentLink(item.id))
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setError('Copy failed — open the booking to see the link.')
    }
  }

  const recheck = () =>
    start(async () => {
      setError(null)
      const r = await recheckHold(item.id).catch(() => ({ ok: false as const, error: 'Could not reach the server.' }))
      if (!r.ok || !('result' in r) || !r.result) return setError(r.error ?? 'Could not recheck.')
      setCheck(r.result)
      router.refresh()
    })

  // The same booking and link move to the time the customer picks — still unpaid, on that option's inspector.
  const pick = (o: OptionView) => act(() => moveHoldToTime(item.id, o.date, o.slot, o.inspectorId))

  const chip = STATE_CHIP[item.state]
  const first = (n: string) => n.split(' ')[0] || n
  const firstName = first(item.customer) || 'the customer'
  const wa = item.phone ? `https://wa.me/${normalizePhoneForWa(item.phone)}` : null
  const at = new Date(`${item.date}T12:00:00Z`)
  const price = item.deposit ? `${aedText(item.deposit)} deposit` : aedText(item.total)
  // Who chases it — the rule is in "Payment rules"; here it's a tooltip on the name.
  const followUp = item.callsCustomer ? `${item.holdName} follows up with the customer` : `${item.holdName ?? 'The inspector'} confirms with the manager — not the customer`

  // v591 card colours by state: Pending payment gold, First Paid Wins purple, Time taken red.
  const tone = {
    pending: 'border-[var(--bk-pend-border)] border-l-[var(--bk-pend-edge)] bg-[var(--bk-pend-bg)] shadow-[0_2px_8px_rgba(151,107,0,0.08)]',
    fpw: 'border-chart-7/45 border-l-chart-7 bg-chart-7/[0.07]',
    taken: 'border-fail/35 border-l-fail bg-fail/[0.05]',
  }[item.state]
  const badge = {
    pending: 'border-[var(--bk-pend-badge-border)] bg-[var(--bk-pend-badge-bg)] text-[var(--bk-pend-badge-text)]',
    fpw: 'border-chart-7/50 bg-chart-7/15 text-text-primary',
    taken: 'border-fail/40 bg-fail-muted text-fail',
  }[item.state]
  const dateTop = at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '').toUpperCase()

  return (
    <article className={cn('flex min-w-0 flex-col rounded-[14px] border border-l-[6px] p-[9px] pl-2.5', tone)}>
      {/* Who, how they pay, and the state. */}
      <div className="flex items-start gap-[7px]">
        <Link href={`/bookings/${item.id}`} title={item.holdName && !taken ? followUp : undefined} className="min-w-0 flex-1 truncate pt-0.5 text-[13.5px] font-extrabold text-text-primary hover:underline">
          {item.customer}
        </Link>
        <span className="mt-0.5 shrink-0 whitespace-nowrap rounded-full bg-[var(--bk-method-bg)] px-1.5 py-[3px] text-[10px] font-extrabold leading-none text-[var(--bk-method-text)]">{METHOD_BADGE[item.method]}</span>
        <span className={cn('shrink-0 whitespace-nowrap rounded-full border px-1.5 py-[3px] text-[10px] font-black uppercase leading-none tracking-[0.02em]', badge)}>{chip.text}</span>
      </div>

      {/* Location / Time / Date — v591's three coloured tiles. */}
      <div className="mt-2 grid grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)_minmax(0,1.25fr)] gap-1.5">
        <Tile tone="loc" label="Inspection location" value={item.area} />
        <Tile tone="time" label="Time" value={slotLabel(item.slot)} nowrap struck={taken} />
        <Tile tone="date" label="Date" value={dateTop} sub={at.getUTCFullYear().toString()} small />
      </div>

      <div className="mt-2 space-y-0.5 text-[12px] leading-snug">
        <p className="truncate font-bold text-[var(--bk-meta-strong)]">
          <b className="font-black tabular-nums">{slotLabel(item.slot)}</b> · {item.area}
        </p>
        <p className="text-[var(--bk-meta)]">
          {item.vehicle && <>{item.vehicle} · </>}
          {item.jobLabel} · <span className="whitespace-nowrap tabular-nums">{price}</span>
        </p>
      </div>

      {/* The link (or the transfer reference) in its box. */}
      <div className="mt-2 rounded-[5px] border border-[var(--bk-link-border)] bg-[var(--bk-link-bg)] px-[7px] py-[7px] text-[11px] font-semibold leading-tight text-[var(--bk-link-text)]">
        {linked ? (
          <a href={paymentLink(item.id)} target="_blank" rel="noreferrer" className="block truncate hover:underline">
            {paymentLink(item.id)}
          </a>
        ) : item.method === 'bank_transfer' ? (
          <span className="block truncate">
            Bank transfer · ref <span className="font-mono font-bold">{item.id}</span>
          </span>
        ) : (
          <span className="block truncate">{PAYMENT_METHOD_LABELS[item.method]}</span>
        )}
      </div>

      {item.state === 'fpw' && (
        <p className="mt-2 border-l-2 border-chart-7 pl-2.5 text-[12px] leading-snug text-text-secondary">
          Competing with <span className="font-semibold text-text-primary">{item.rivals.join(', ') || 'another customer'}</span> for the same capacity. Neither owns the slot — both can pay; the first successful payment gets it.
        </p>
      )}
      {taken && (
        <div className="mt-2 space-y-1 border-l-2 border-fail pl-2.5">
          <p className="text-[12px] font-medium leading-snug text-text-primary">
            {item.takenBy.length ? `${item.takenBy.join(', ')} paid first` : 'Another customer paid first'} — offer {firstName} another time. Their card was never charged.
          </p>
          {!check && (
            <p className="text-[12px] leading-snug text-text-secondary">
              <span className="font-semibold text-text-primary">{item.alternatives.length ? 'Free now:' : 'Nothing free nearby'}</span>{' '}
              {item.alternatives.map((a, i) => (
                <span key={`${a.date}-${a.slot}`}>
                  {i > 0 && ', '}
                  <span className="whitespace-nowrap">
                    <span className="font-medium text-text-primary tabular-nums">{whenText(a.date, a.slot, today)}</span> · {a.inspector}
                  </span>
                </span>
              ))}
              {!item.alternatives.length && '— check availability for other days.'}
            </p>
          )}
          {item.told && <p className={cn('text-[11.5px] leading-snug', item.told.tone === 'todo' ? 'font-medium text-text-primary' : 'text-text-secondary')}>{item.told.text}</p>}
        </div>
      )}

      {/* Actions, then v591's one-line rule. */}
      <div className="mt-auto pt-2">
        <div className="flex flex-wrap items-center gap-[5px]">
          {manager && item.method === 'bank_transfer' && !taken && (
            <Btn
              primary
              pending={pending}
              onClick={() => act(() => confirmBankTransfer(item.id))}
              title="Only confirm once the transfer shows in the bank account — confirming checks the time is still free, then dispatches automatically."
            >
              Confirm transfer received
            </Btn>
          )}
          {taken && manager && !check && (
            <Btn primary pending={pending} onClick={recheck}>
              Offer another time
            </Btn>
          )}
          {linked && !taken && (
            <Btn primary onClick={copy}>
              {copied ? 'Copied' : item.method === 'deposit' ? 'Copy deposit link' : 'Copy payment link'}
            </Btn>
          )}
          {/* Inspectors confirm with the manager — they don't contact the customer about it. */}
          {taken && manager && wa && (
            <a href={wa} target="_blank" rel="noreferrer" className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[var(--bk-chip-border)] px-2.5 text-[11.5px] font-semibold text-text-primary hover:bg-subtle">
              <Phone size={12} /> Contact
            </a>
          )}
          {/* Preview only: stands in for the customer paying on the link (the website checkout isn't wired to the demo). */}
          {IS_DEMO && manager && linked && !taken && (
            <button
              type="button"
              disabled={pending}
              onClick={() => act(() => simulatePayment(item.id))}
              title="Preview only — as if the customer paid on the link now"
              className="inline-flex min-h-[34px] items-center rounded-md border border-dashed border-[var(--bk-chip-border)] px-2.5 text-[11.5px] font-semibold text-text-secondary hover:bg-subtle hover:text-text-primary disabled:opacity-60"
            >
              Customer pays (preview)
            </button>
          )}
          {/* Cancelling ends their request — one tap shouldn't do it. */}
          {confirmCancel ? (
            <span className="flex items-center gap-0.5 text-[11.5px]">
              <span className="pr-1 font-semibold text-text-primary">Cancel {firstName}?</span>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setConfirmCancel(false)
                  act(() => cancelHold(item.id))
                }}
                className="min-h-[34px] rounded-md px-2 font-semibold text-fail hover:bg-fail-muted disabled:opacity-60"
              >
                Yes, cancel
              </button>
              <button type="button" onClick={() => setConfirmCancel(false)} className="min-h-[34px] rounded-md px-2 font-semibold text-text-secondary hover:bg-subtle hover:text-text-primary">
                Keep
              </button>
            </span>
          ) : (
            <Btn onClick={() => setConfirmCancel(true)} pending={pending}>
              Cancel
            </Btn>
          )}
        </div>
        {!taken && (
          <p className="mt-1.5 text-[10.5px] leading-snug text-[var(--bk-faint)]">
            {item.state === 'fpw' ? 'Neither owns the slot. The first successful payment gets it.' : 'No exclusive slot is reserved. If another customer needs the same capacity, the requests become First Paid Wins.'}
          </p>
        )}
      </div>

      {check && (
        <div className="mt-2.5 rounded-lg bg-card/70 px-3 py-2.5">
          <AvailabilityAnswer result={check} today={today} onPick={pick} pickLabel="Move to this time" />
          <p className="mt-2 text-[11.5px] text-text-secondary">Picking a time moves this same booking and link. It stays Pending payment until they pay.</p>
        </div>
      )}
      {error && <p className="mt-2 text-[12px] font-medium text-fail">{error}</p>}

      {/* v591 footer: the customer's page; when the link went out. */}
      <p className="mt-2 flex flex-wrap items-center justify-between gap-x-2 border-t border-[var(--bk-chip-border)] pt-[5px] text-[10.5px] text-[var(--bk-faint)]">
        <span className="whitespace-nowrap">Link sent {agoText(item.linkSentAt, serverNow)}</span>
        {linked && (
          <a href={paymentLink(item.id)} target="_blank" rel="noreferrer" className="-my-2 inline-flex min-h-8 items-center whitespace-nowrap font-bold text-[var(--bk-step-label)] hover:text-text-primary hover:underline">
            View customer&apos;s payment page →
          </a>
        )}
      </p>
    </article>
  )
}

/** v591's method badge text. */
const METHOD_BADGE: Record<BookingPaymentMethod, string> = {
  online: 'Card / Stripe',
  deposit: 'Deposit',
  bank_transfer: 'Bank transfer',
  cash: 'Cash',
  invoice: 'Invoice / B2B',
}

/** One of v591's three glance tiles: green location, gold time, blue date. */
function Tile({ tone, label, value, sub, nowrap, struck, small }: { tone: 'loc' | 'time' | 'date'; label: string; value: string; sub?: string; nowrap?: boolean; struck?: boolean; small?: boolean }) {
  const c = {
    loc: 'border-[var(--bk-loc-border)] bg-[var(--bk-loc-bg)] text-[var(--bk-loc-text)]',
    time: 'border-[var(--bk-time-border)] bg-[var(--bk-time-bg)] text-[var(--bk-time-text)]',
    date: 'border-[var(--bk-date-border)] bg-[var(--bk-date-bg)] text-[var(--bk-date-text)]',
  }[tone]
  return (
    <div className={cn('min-w-0 rounded-lg border px-2 py-[7px]', c)}>
      <p className="truncate text-[9.5px] font-black uppercase leading-none tracking-[0.05em]">{label}</p>
      <p className={cn('mt-1 font-bold leading-tight tracking-[-0.02em] tabular-nums', small ? 'text-[12.5px]' : 'text-[15px]', nowrap ? 'whitespace-nowrap' : 'truncate', struck && 'line-through opacity-70')}>{value}</p>
      {sub && <p className="text-[10px] leading-tight">{sub}</p>}
    </div>
  )
}

function Btn({ children, onClick, primary, pending, title }: { children: React.ReactNode; onClick: () => void; primary?: boolean; pending?: boolean; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      title={title}
      className={cn(
        'inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-[11.5px] font-semibold disabled:opacity-60',
        primary ? 'border-[var(--bk-gold)] bg-[var(--bk-gold)] text-[#171717] hover:brightness-95' : 'border-[var(--bk-chip-border)] text-[var(--bk-step-text)] hover:bg-subtle hover:text-text-primary',
      )}
    >
      {primary && pending && <Loader2 size={13} className="animate-spin" />}
      {children}
    </button>
  )
}
