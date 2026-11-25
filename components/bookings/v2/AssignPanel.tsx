'use client'

import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, CircleAlert, Loader2, X } from 'lucide-react'
import { cn, normalizePhoneForWa } from '@/lib/utils'
import { BTN_PRIMARY, BTN_SECONDARY } from '@/components/business/PageHeader'
import { assignBookingInspector } from '@/app/(app)/bookings/actions'
import { WEEKDAYS, formatMinutes, type Booking } from '@/lib/booking-types'
import { B2B_BLOCKER, type Candidate, type SchedItem } from '@/lib/scheduling'
import { Initial, WhyChips, aedText, dayWord, whenText } from './bits'
import { jobMessage } from './jobMessage'

export interface AssignBooking
  extends Pick<
    Booking,
    | 'id'
    | 'customer_name'
    | 'customer_phone'
    | 'address'
    | 'emirate'
    | 'location_lat'
    | 'location_lng'
    | 'inspection_date'
    | 'slot_time'
    | 'total_price'
    | 'paid_at'
    | 'assigned_inspector'
    | 'car_year'
    | 'car_make'
    | 'car_model'
    | 'payment_method'
    | 'cash_collected_at'
    | 'deposit_aed'
    | 'balance_paid_at'
  > {
  jobLabel: string
}

/**
 * Assign panel (Figma 105:2): right drawer on desktop, full-screen sheet on
 * phones. Paid jobs are dispatched automatically (v456) — this is the manual
 * override for Dispatch review and reassignments. The engine's best fit is
 * preselected with its route chain (real drive minutes) and why-chips; the
 * others show why they can't. The save goes through the capacity-checked
 * commit, so a busy inspector is refused. "Assign X & send on WhatsApp" then
 * opens a wa.me chat to the inspector with the job details.
 */
export function AssignPanel({
  booking: b,
  job,
  candidates,
  queuePos,
  today,
  closeHref,
  phones,
}: {
  booking: AssignBooking
  job: SchedItem
  candidates: Candidate[]
  queuePos: number | null
  today: string
  closeHref: string
  /** Inspector id → phone, for the WhatsApp hand-off. */
  phones: Record<string, string>
}) {
  const router = useRouter()
  const best = candidates.find((c) => c.feasible) ?? null
  const [selected, setSelected] = useState<string | null>(b.assigned_inspector ?? best?.crew.id ?? candidates[0]?.crew.id ?? null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const close = useCallback(() => router.push(closeHref, { scroll: false }), [router, closeHref])
  const panelRef = useRef<HTMLElement>(null)

  // The page behind stays put while the drawer is open; focus starts inside it.
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panelRef.current?.focus()
    return () => {
      document.body.style.overflow = prev
    }
  }, [])
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [close])

  const chosen = candidates.find((c) => c.crew.id === selected) ?? null
  const chosenFirst = chosen?.crew.name ?? ''
  const dayW = dayWord(b.inspection_date, today)
  const dayNoun = dayW === 'Today' ? 'today' : 'that day'
  const vehicle = [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' ')
  const phone = chosen ? normalizePhoneForWa(phones[chosen.crew.id] ?? '') : ''
  const already = chosen && b.assigned_inspector === chosen.crew.id

  const message = () => jobMessage(b, job.startMin, job.durationMin)

  const assign = () => {
    if (!chosen) return
    setError(null)
    // Open the WhatsApp tab inside the click so popup blockers allow it; point
    // it at the chat only once the assignment has saved.
    const w = phone ? window.open('', '_blank') : null
    start(async () => {
      const r = await assignBookingInspector(b.id, chosen.crew.id).catch(() => ({ ok: false as const, error: 'Could not reach the server. Check your connection and try again.' }))
      if (!r.ok) {
        w?.close()
        return setError(r.error ?? 'Could not assign.')
      }
      if (w) w.location.href = `https://wa.me/${phone}?text=${encodeURIComponent(message())}`
      router.push(closeHref, { scroll: false })
      router.refresh()
    })
  }

  const warnings = chosen && !chosen.feasible ? chosen.blockers : []
  // B2B work (Alpha, Cash & Cars) is the manager's — a hard rule, not an override (v456).
  const alphaBlocked = warnings.includes(B2B_BLOCKER)

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal aria-label="Assign an inspector">
      <button type="button" aria-label="Close" onClick={close} className="absolute inset-0 animate-fade-in bg-black/35" />
      <aside ref={panelRef} tabIndex={-1} className="absolute inset-y-0 right-0 flex w-full flex-col overflow-hidden bg-card shadow-[-8px_0_32px_rgba(0,0,0,0.18)] focus:outline-none sm:w-[520px]">
        <div className="flex-1 overflow-y-auto">
          <header className="space-y-4 border-b border-border px-6 pb-5 pt-5">
            <div className="flex items-center gap-2">
              {queuePos !== null ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-chart-2/15 px-2.5 py-1 text-[11.5px] font-semibold text-text-primary">
                  <span className="h-1.5 w-1.5 rounded-full bg-chart-2" />#{queuePos} in queue
                  {b.paid_at && ` · paid ${new Date(b.paid_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' })}`}
                </span>
              ) : (
                <span className="rounded-full bg-subtle px-2.5 py-1 text-[11.5px] font-semibold text-text-secondary">
                  {b.assigned_inspector ? 'Reassign' : 'Awaiting payment'}
                </span>
              )}
              <button type="button" onClick={close} aria-label="Close" className="ml-auto flex h-8 w-8 items-center justify-center rounded-full text-text-secondary hover:bg-subtle">
                <X size={18} />
              </button>
            </div>
            <h2 className="text-[22px] font-semibold tracking-tight text-text-primary">Assign an inspector</h2>
            {/* The job in one line of figures, split by rules — no box per fact. */}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 sm:gap-x-0">
              <Fact k="When" v={whenText(b.inspection_date, b.slot_time, today)} className="sm:pr-4" />
              <Fact k="Where" v={job.area} className="sm:border-l sm:border-border sm:px-4" />
              <Fact k="Job" v={`${b.jobLabel} · ${aedText(b.total_price)}`} className="col-span-2 sm:col-span-1 sm:border-l sm:border-border sm:pl-4" />
            </dl>
            <p className="text-[12.5px] text-text-secondary">
              {b.customer_name} · {vehicle || 'Vehicle –'}
            </p>
          </header>

          <section className="space-y-2.5 px-6 py-5">
            <h3 className="text-[14px] font-semibold text-text-primary">Choose who goes</h3>
            {candidates.length === 0 && <p className="text-[13px] text-text-secondary">No active inspectors.</p>}
            {candidates.map((c) => {
              const on = c.crew.id === selected
              const name = c.crew.name
              const isBest = c === best
              return (
                <button
                  key={c.crew.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setSelected(c.crew.id)}
                  className={cn(
                    'block w-full rounded-xl border p-3.5 text-left transition-colors',
                    on ? 'border-chart-1 bg-teal-soft/[0.07] ring-1 ring-chart-1' : 'border-border hover:bg-subtle/60',
                    !c.feasible && !on && 'opacity-70',
                  )}
                >
                  <span className="flex items-center gap-3">
                    <span className={cn('flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-2', on ? 'border-chart-1' : 'border-border')}>
                      {on && <span className="h-2 w-2 rounded-full bg-chart-1" />}
                    </span>
                    <Initial name={c.crew.name} muted={c.dayOff} className="h-8 w-8 text-[13px]" />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className={cn('text-[14.5px] font-semibold', c.dayOff ? 'text-text-muted' : 'text-text-primary')}>{name}</span>
                        {isBest && <Badge tone="teal">Best fit</Badge>}
                        {c.crew.trainee && <Badge tone="muted">Trainee</Badge>}
                        {c.dayOff && <Badge tone="muted">Day off</Badge>}
                        {!c.dayOff && !c.feasible && <Badge tone="fail">Can’t</Badge>}
                        {c.jobNumber > DAILY && c.feasible && <Badge tone="gold">Job {c.jobNumber} of the day</Badge>}
                        {b.assigned_inspector === c.crew.id && <Badge tone="muted">Assigned now</Badge>}
                      </span>
                      <span className="block text-[12px] text-text-secondary tabular-nums">
                        {c.dayOff
                          ? `Off on ${WEEKDAYS[c.crew.dayOff ?? 0]}s`
                          : `${c.dayJobs} job${c.dayJobs === 1 ? '' : 's'} ${dayNoun} · ${c.history.week} this week`}
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="block text-[13.5px] font-semibold text-text-primary tabular-nums">{c.dayOff ? '–' : `${c.before.driveMin} min`}</span>
                      <span className="block text-[11px] text-text-secondary">{c.before.known ? 'travel' : 'estimate'}</span>
                    </span>
                  </span>

                  {on && !c.dayOff && (
                    <span className="mt-3 block space-y-2.5">
                      <RouteChain c={c} job={job} />
                      {isBest && <WhyChips items={c.why} />}
                    </span>
                  )}
                  {on && warnings.length > 0 && (
                    <span className="mt-3 block space-y-1 rounded-lg bg-fail-muted px-3 py-2">
                      {warnings.map((w) => (
                        <span key={w} className="flex items-center gap-2 text-[12.5px] text-fail">
                          <CircleAlert size={13} className="shrink-0" />
                          {w}
                        </span>
                      ))}
                    </span>
                  )}
                </button>
              )
            })}
          </section>
          <p className="border-t border-border px-6 py-4 text-[12px] text-text-secondary">
            Assigning opens WhatsApp with the job details ready to send to the inspector. Travel times are road estimates (area distance and
            time-of-day speeds) until Google Maps routing is connected.
          </p>
        </div>

        <footer className="space-y-2 border-t border-border px-6 py-4">
          {error && <p className="text-[12.5px] font-medium text-fail">{error}</p>}
          {chosen && !phone && <p className="text-[12px] text-text-secondary">{chosenFirst} has no phone number on file — assign only.</p>}
          <div className="flex gap-2">
            <button type="button" onClick={close} className={cn(BTN_SECONDARY, 'justify-center')}>
              Cancel
            </button>
            <button type="button" onClick={assign} disabled={!chosen || pending || !!already || alphaBlocked} className={cn(BTN_PRIMARY, 'flex-1 justify-center')}>
              {pending && <Loader2 size={15} className="animate-spin" />}
              {!chosen ? 'Pick an inspector' : already ? `${chosenFirst} is assigned` : phone ? `Assign ${chosenFirst} & send on WhatsApp` : `Assign ${chosenFirst}`}
            </button>
          </div>
        </footer>
      </aside>
    </div>
  )
}

function Fact({ k, v, className }: { k: string; v: string; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="text-[12px] font-medium text-text-secondary">{k}</dt>
      <dd className="text-[14px] font-semibold leading-snug text-text-primary tabular-nums">
        {v}
      </dd>
    </div>
  )
}

function Badge({ tone, children }: { tone: 'teal' | 'muted' | 'fail' | 'gold'; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'whitespace-nowrap rounded-full px-2 py-px text-[11px] font-semibold',
        tone === 'teal' && 'bg-chart-1 text-card',
        tone === 'muted' && 'bg-subtle text-text-secondary',
        tone === 'fail' && 'bg-fail-muted text-fail',
        tone === 'gold' && 'bg-chart-2/15 text-text-primary',
      )}
    >
      {children}
    </span>
  )
}

function Stop({ area, sub, current }: { area: string; sub: string; current?: boolean }) {
  return (
    <span className={cn('block min-w-0 flex-1 rounded-lg border px-2.5 py-1.5', current ? 'border-chart-1 bg-chart-1 text-card' : 'border-border bg-card')}>
      <span className={cn('line-clamp-2 block break-words text-[12px] font-semibold leading-tight sm:text-[12.5px]', current ? 'text-card' : 'text-text-primary')}>{area}</span>
      <span className={cn('block text-[11px] tabular-nums', current ? 'text-card/80' : 'text-text-secondary')}>{sub}</span>
    </span>
  )
}

function Hop({ min }: { min: number | null }) {
  return (
    <span className="flex shrink-0 flex-col items-center text-text-secondary">
      <ArrowRight size={13} />
      <span className="text-[10px] tabular-nums">{min === null ? '–' : `${min} min`}</span>
    </span>
  )
}

/** previous job (or home) → this job → next job that day, with the drives between. */
function RouteChain({ c, job }: { c: Candidate; job: SchedItem }) {
  const from = c.prev
    ? { area: c.prev.area, sub: `ends ${formatMinutes(c.prev.startMin + c.prev.durationMin)}` }
    : { area: c.crew.home.label || 'Home', sub: `leave ${formatMinutes(c.before.leaveAt)}` }
  return (
    <span className="flex items-center gap-1.5">
      <Stop area={from.area} sub={c.before.kind === 'home' ? `home break · ${c.before.homeMin} min` : from.sub} />
      <Hop min={c.before.kind === 'home' ? c.before.outMin : c.before.driveMin} />
      <Stop area={job.area} sub={formatMinutes(job.startMin)} current />
      <Hop min={c.after ? (c.after.kind === 'home' ? c.after.backMin : c.after.driveMin) : null} />
      {c.next ? <Stop area={c.next.area} sub={formatMinutes(c.next.startMin)} /> : <Stop area="Free after" sub="no later job" />}
    </span>
  )
}

const DAILY = 4
