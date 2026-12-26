'use client'

import { useState, useTransition } from 'react'
import { BusinessDialog } from '@/components/business/Dialog'
import { DatePicker } from '@/components/ui/DatePicker'
import { daysOverdue, money, plainDay, type OwedInvoice } from '@/lib/home-types'
import { addDays, dayText } from '@/lib/routines'
import { viewDays } from '@/lib/marketing-halves'
import { saveRoutineOp } from '@/lib/routines-client'
import { receiveInvoice } from '@/app/(app)/dashboard/routine-actions'

const OFFLINE = { ok: false, error: 'Could not reach the server. Check your connection and try again.' }
const month = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })
/** "1–15 November", "20 Nov – 4 Dec" */
const periodOf = (i: OwedInvoice) => {
  if (i.from.slice(0, 7) !== i.to.slice(0, 7)) return `${plainDay(i.from)} – ${plainDay(i.to)}`
  const whole = i.from.endsWith('-01') && i.to === viewDays(i.to.slice(0, 7), 'end').to
  return whole ? month(i.to) : `${+i.from.slice(8)}–${+i.to.slice(8)} ${month(i.to)}`
}
const ADVICE = ['Not paid yet — chase them', 'Chased once and still not paid — chase again, then call', 'Chased twice — call them now', 'Chased 3 times — pause new bookings until paid']
const messageFor = (i: OwedInvoice) =>
  `Hi, a friendly reminder that our invoice for inspections ${plainDay(i.from)} to ${plainDay(i.to)} (${money(i.amount)}) is still unpaid. Could you please confirm when we can expect payment? Thank you, Crescent Car Check`

const PLAIN = 'h-8 rounded-lg border border-border bg-card px-3 text-[12.5px] font-semibold text-text-primary hover:bg-subtle'

/** The unpaid business invoices: mark one received, or chase it on WhatsApp. */
export function OwedDialog({
  invoices,
  account,
  today,
  onClose,
  onReceived,
  onChased,
  flash,
}: {
  invoices: OwedInvoice[]
  /** One client's only; null = everyone's. */
  account: OwedInvoice['account'] | null
  today: string
  onClose: () => void
  onReceived: (id: string, paidOn: string) => void
  onChased: (id: string) => void
  flash: (message: string) => void
}) {
  const [open, setOpen] = useState<{ id: string; as: 'paid' | 'chase' } | null>(null)
  const [paidOn, setPaidOn] = useState(today)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const list = invoices.filter((i) => !i.paidOn && (!account || i.account === account)).sort((a, b) => a.issued.localeCompare(b.issued))
  const clients = [...new Set(list.map((i) => i.client))]
  const name = account && invoices.find((i) => i.account === account)?.client

  const show = (id: string, as: 'paid' | 'chase') => {
    setError(null)
    setPaidOn(today)
    setOpen((o) => (o?.id === id && o.as === as ? null : { id, as }))
  }
  const receive = (i: OwedInvoice) =>
    start(async () => {
      setError(null)
      const r = await receiveInvoice(i.id, paidOn).catch(() => OFFLINE)
      if (!r.ok) return setError(r.error ?? 'Could not save. Try again.')
      setOpen(null)
      flash(`${i.client} · ${money(i.amount)} marked received`)
      onReceived(i.id, paidOn)
      if (list.length === 1) onClose()
    })
  const chase = (i: OwedInvoice) => {
    // Opened by the tap itself, or the phone's browser blocks it.
    window.open(`https://wa.me/?text=${encodeURIComponent(messageFor(i))}`, '_blank', 'noopener')
    start(async () => {
      setError(null)
      const r = await saveRoutineOp('chase', i.id)
      if (!r.ok) return setError(r.error ?? 'Could not save the chase.')
      onChased(i.id)
      flash('Chase logged · follow up in 3 days')
    })
  }

  return (
    <BusinessDialog title={name ? `${name} · payments received` : 'Owed by businesses'} sub="Invoices not yet paid" onClose={onClose} busy={pending} className="sm:max-w-[640px]">
      {!clients.length && <p className="rounded-xl border border-dashed border-border py-6 text-center text-[13px] text-text-secondary">Nothing owed.</p>}
      {clients.map((client) => {
        const own = list.filter((i) => i.client === client)
        return (
          <div key={client} className="mb-4 last:mb-0">
            <div className="mb-1.5 flex items-baseline justify-between">
              <h3 className="text-[13px] font-semibold text-text-primary">{client}</h3>
              <span className="text-[13px] font-semibold tabular-nums text-text-primary">{money(own.reduce((a, i) => a + i.amount, 0))}</span>
            </div>
            <div className="divide-y divide-border rounded-xl border border-border">
              {own.map((i) => {
                const late = daysOverdue(i, today)
                const as = open?.id === i.id ? open.as : null
                const times = i.chased.length
                return (
                  <div key={i.id} data-invoice={i.number} className="px-3 py-2.5">
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-semibold text-text-primary">{periodOf(i)}</p>
                        <p className="text-[12px] text-text-secondary">
                          Invoiced {dayText(i.issued)} · due {dayText(i.due)}
                          {late > 0 && (
                            <span className="font-semibold text-fail">
                              {' '}
                              · {late} {late === 1 ? 'day' : 'days'} overdue
                            </span>
                          )}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2 sm:gap-3">
                        <span className="mr-auto text-[13.5px] font-semibold tabular-nums text-text-primary sm:mr-0">{money(i.amount)}</span>
                        <button type="button" aria-expanded={as === 'paid'} onClick={() => show(i.id, 'paid')} className="h-8 rounded-lg bg-chart-1 px-3 text-[12.5px] font-semibold text-background">
                          Mark received
                        </button>
                        <button type="button" aria-expanded={as === 'chase'} onClick={() => show(i.id, 'chase')} className={PLAIN}>
                          Not received
                        </button>
                      </div>
                    </div>
                    {as === 'chase' && (
                      <div className="mt-2 space-y-2 rounded-lg bg-subtle p-2.5 text-[12.5px]">
                        <p className="font-semibold text-text-primary">{ADVICE[Math.min(times, 3)]}</p>
                        {times > 0 && (
                          <p className="text-text-secondary">
                            Chased {i.chased.map(dayText).join(', ')} · next follow up {dayText(i.nextOn ?? addDays(i.chased[times - 1], 3))}
                          </p>
                        )}
                        <button type="button" disabled={pending} onClick={() => chase(i)} className="h-9 rounded-lg bg-chart-1 px-3 font-semibold text-background disabled:opacity-60">
                          {times ? 'Chase again on WhatsApp' : 'Chase on WhatsApp'}
                        </button>
                      </div>
                    )}
                    {as === 'paid' && (
                      <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-subtle p-2.5">
                        <span className="text-[12px] text-text-secondary">Received on</span>
                        <DatePicker value={paidOn} onChange={setPaidOn} min={i.issued} max={today} label="Received on" buttonClassName="h-9 min-h-0 py-0 text-[13px]" />
                        <button type="button" disabled={pending} onClick={() => receive(i)} className="h-9 rounded-lg border border-border bg-card px-3 text-[12.5px] font-semibold text-text-primary hover:bg-surface disabled:opacity-60">
                          {pending ? 'Saving…' : 'Confirm'}
                        </button>
                      </div>
                    )}
                    {as && error && (
                      <p role="alert" className="mt-2 text-[12.5px] font-medium text-fail">
                        {error}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
    </BusinessDialog>
  )
}
