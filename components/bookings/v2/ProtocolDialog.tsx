'use client'

import { Fragment, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Info, X } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * "How booking works" footer + the client's booking protocol, scheduling
 * rules and travel-home policy (mockup v591 — Pending payment & First Paid
 * Wins replaced v456's 30-minute payment holds).
 */

const STEPS: [string, string][] = [
  ['Show packages', 'The customer chooses Standard, Premium or another package. Nothing is reserved yet.'],
  ['Gather the request', 'Name and contact, inspection location, vehicle, requested date and timing — exact, ASAP, a time window or any time.'],
  ['Check availability', 'Quick Availability finds a genuinely feasible inspector and time — travel from the job before included. If the request can’t be met, offer the closest times.'],
  ['Inform the customer', 'Tell them the available time. Nothing is reserved — not now, and not after the link goes out.'],
  ['Payment link', 'Card, deposit and bank-transfer bookings stay Pending payment behind one booking link until the funds are confirmed. Cash and invoice are confirmed straight away.'],
  ['Payment confirms', 'Card and deposit payments confirm on their own; a bank transfer is confirmed by the CEO or Admin once the funds are visible. A final live check runs first.'],
  ['Dispatch', 'Automatic: the inspector the request was drawn on while they’re still free, else the best feasible one. Only jobs nobody can take go to Dispatch review.'],
]

const UNPAID: string[] = [
  'A pending payment reserves nothing: no timer, no extension, and nobody travels for it.',
  'Two unpaid customers on the same capacity are First Paid Wins — both can pay, the first successful payment gets the time.',
  'The other customer is never charged: their card shows “Time taken” with the closest free times, and a ready message waits in Customer updates.',
  'Cancelling either customer ends the race. Moving one unpaid request onto another’s time starts one.',
  'Requests on Khalid: he follows up with the customer. On anyone else: they confirm with the manager, not the customer.',
]

const PRIORITIES: [string, string][] = [
  ['The customer’s timing', 'Exact and ASAP may compete with a pending payment (First Paid Wins); a time window and “any time” prefer times nobody is waiting to pay for.'],
  ['Cost and wasted time', 'Least driving and waiting — a wait over an hour counts extra; a home break needs at least 2 hours at home and at most 30 minutes of extra driving.'],
  ['Fairness, as a tie-break', 'Only among options within 10 minutes and AED 5 of fuel of the best: today’s load first, then the week, yesterday and commission.'],
]

/** The client's booking workflow (Reference.html, "Booking workflow"). */
const WORKFLOW = ['Show packages', 'Gather customer request', 'Check availability', 'Inform customer', 'Generate payment link', 'Payment confirms', 'Dispatch']

/**
 * The shell every Bookings explainer opens in: a sheet on phones, a centred
 * panel on desktop. Esc and the backdrop close it; the page behind stays put
 * while it's open; focus moves in, and back to the link on close.
 */
export function ExplainerDialog({ title, sub, onClose, children }: { title: string; sub?: string; onClose: () => void; children: React.ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null)
  // The latest onClose without re-running the open/close effect (that would steal focus back each render).
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current()
    document.addEventListener('keydown', k)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const opener = document.activeElement as HTMLElement | null
    panelRef.current?.focus()
    return () => {
      document.removeEventListener('keydown', k)
      document.body.style.overflow = prev
      opener?.focus()
    }
  }, [])

  // On <body>, so it can be opened from inside a heading or a sticky panel and still cover the page.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal aria-label={title}>
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 animate-fade-in bg-black/40" />
      <div ref={panelRef} tabIndex={-1} className="relative flex max-h-full w-full flex-col overflow-hidden bg-card shadow-2xl focus:outline-none sm:max-h-[88vh] sm:max-w-[680px] sm:rounded-card-lg">
        <header className="flex items-start gap-3 border-b border-border px-5 py-4 sm:px-6">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-text-primary">{title}</h2>
            {sub && <p className="text-[12.5px] text-text-secondary">{sub}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-text-secondary hover:bg-subtle">
            <X size={18} />
          </button>
        </header>
        <div className="space-y-6 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
      </div>
    </div>,
    document.body,
  )
}

/** `steps`: the 7-step workflow as a compact numbered row (Quick availability footer). */
export function HowBookingWorks({ steps = false, card = false }: { steps?: boolean; card?: boolean }) {
  const [open, setOpen] = useState(false)

  return (
    <>
      {card ? (
        // v591 "Booking workflow": the seven steps as numbered chips, Check availability (where you are) lit.
        <section className="rounded-xl border border-[var(--bk-card-border)] bg-card">
          <div className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5">
            <div className="min-w-0">
              <b className="block text-[13px] font-bold text-text-primary">Booking workflow</b>
              <span className="block text-[11px] text-[var(--bk-step-label)]">This is the operating sequence the system should enforce.</span>
            </div>
            <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-8 items-center whitespace-nowrap px-1.5 text-[11px] font-black text-[var(--bk-teal-ink)] hover:underline">
              View payment-hold protocol
            </button>
          </div>
          <ol className="flex items-center gap-[3px] overflow-x-auto px-3.5 pb-2 pt-1 scrollbar-hide lg:grid lg:grid-cols-[repeat(6,minmax(0,1fr)_18px)_auto]">
            {WORKFLOW.map((t, i) => {
              const on = i === 2
              return (
                <Fragment key={t}>
                  <li className={cn('flex shrink-0 items-center gap-1.5 text-[11px] font-extrabold leading-tight', on ? 'text-[var(--bk-teal-ink)]' : 'text-[var(--bk-step-label)]')}>
                    <b className={cn('grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full text-[10px] font-black', on ? 'bg-[var(--bk-teal)] text-[var(--bk-teal-text)]' : 'bg-[var(--bk-step-bg)] text-[var(--bk-step-text)]')}>{i + 1}</b>
                    <span className="whitespace-nowrap lg:whitespace-normal">{t}</span>
                  </li>
                  {i < WORKFLOW.length - 1 && (
                    <i aria-hidden className="grid w-[18px] shrink-0 place-items-center text-[13px] not-italic text-[var(--bk-arrow)]">
                      →
                    </i>
                  )}
                </Fragment>
              )
            })}
          </ol>
          <p className="px-3 pb-2.5 text-[11px] leading-snug text-[var(--bk-step-label)]">
            Gather the customer’s package, location, preferred date/time or window and contact details first. Then check live capacity against that request. Only after the customer accepts the available slot should Crescent generate the payment link — nothing is reserved until they pay.
          </p>
        </section>
      ) : steps ? (
        // Reference, so it reads as one quiet line — numbers in the text, not in badges. Narrow screens scroll it sideways instead of wrapping.
        <div className="flex items-center gap-x-3 text-[12px]">
          <span className="flex min-w-0 flex-1 items-center gap-x-1.5 overflow-x-auto scrollbar-hide">
            {WORKFLOW.map((t, i) => (
              <span key={t} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-text-secondary">
                <span className="font-semibold text-text-primary tabular-nums">{i + 1}</span>
                {t}
                {i < WORKFLOW.length - 1 && (
                  <span className="pl-0.5 text-text-muted" aria-hidden>
                    →
                  </span>
                )}
              </span>
            ))}
          </span>
          <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-9 shrink-0 items-center whitespace-nowrap font-semibold text-chart-1 hover:underline">
            Booking protocol
          </button>
        </div>
      ) : (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-text-secondary">
          <Info size={13} className="shrink-0" />
          How booking works — packages → availability → payment link (pending, nothing reserved) → first payment wins → dispatch
          <button type="button" onClick={() => setOpen(true)} className="font-semibold text-chart-1 hover:underline">
            Read the protocol
          </button>
        </p>
      )}
      {open && (
        <ExplainerDialog title="Booking & payment protocol" sub="From the client’s brief — how an enquiry becomes a paid, dispatched job" onClose={() => setOpen(false)}>
          <ol className="space-y-3">
            {STEPS.map(([t, d], i) => (
              <li key={t} className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-soft/15 text-[12px] font-semibold text-chart-1">{i + 1}</span>
                <div>
                  <p className="text-[13.5px] font-semibold text-text-primary">{t}</p>
                  <p className="text-[12.5px] text-text-secondary">{d}</p>
                </div>
              </li>
            ))}
          </ol>
          <section className="space-y-2 rounded-xl bg-subtle p-4">
            <h3 className="text-[13.5px] font-semibold text-text-primary">Until they pay — Pending payment & First Paid Wins</h3>
            <ul className="list-disc space-y-1 pl-5 text-[12.5px] text-text-secondary">
              {UNPAID.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
            <p className="text-[12.5px] font-semibold text-text-primary">Core rule: an unpaid customer doesn’t own capacity — payment is the moment it becomes real.</p>

          </section>
          <section className="space-y-2">
            <h3 className="text-[13.5px] font-semibold text-text-primary">Dispatch priorities</h3>
            <ol className="space-y-1.5 text-[12.5px] text-text-secondary">
              {PRIORITIES.map(([t, d], i) => (
                <li key={t}>
                  <span className="font-semibold text-text-primary">
                    {i + 1}. {t}
                  </span>{' '}
                  — {d}
                </li>
              ))}
            </ol>
          </section>
          <section className="space-y-1.5 border-t border-border pt-4 text-[12.5px] text-text-secondary">
            <h3 className="text-[13.5px] font-semibold text-text-primary">Travel & limits</h3>
            <p>
              Starts on any quarter hour — from 9:30 AM in Sharjah, Ajman and UAQ and 10:00 AM in Dubai, until 9:00 PM. Four jobs a day is
              the normal load; a 5th or 6th only when every drive around it is within 25 minutes or 18 km; never a 7th. B2B jobs (Alpha,
              Cash &amp; Cars) go to Khalid. Travel times are road estimates (area distances and time-of-day speeds) until Google Maps routing is connected.
            </p>
          </section>
        </ExplainerDialog>
      )}
    </>
  )
}
