'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'
import { POLICY } from '@/lib/scheduling'
import { ExplainerDialog } from './ProtocolDialog'

/**
 * The three focused explainers (mockup v591 "Quick Availability & Dispatch"
 * and "Payment rules" — Pending payment & First Paid Wins — and v456 "View
 * travel-home logic"), each opened from where its rules apply. The wording is ours and follows OUR engine (lib/scheduling.ts)
 * — where the mockup's spec and the engine differ, these describe the engine.
 */

/** A quiet text link that opens one explainer. */
function Explainer({ label, title, sub, className, children }: { label: string; title: string; sub: string; className?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cn('inline-flex min-h-9 items-center whitespace-nowrap text-[12.5px] font-semibold text-chart-1 hover:underline', className)}>
        {label}
      </button>
      {open && (
        <ExplainerDialog title={title} sub={sub} onClose={() => setOpen(false)}>
          {children}
        </ExplainerDialog>
      )}
    </>
  )
}

// ── Shared pieces (hierarchy by headings and rules — no boxes inside the panel) ──

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-t border-border pt-5 first:border-t-0 first:pt-0">
      <h3 className="text-[14px] font-semibold text-text-primary">{title}</h3>
      {children}
    </section>
  )
}

/** Numbered rules: a bold lead, then the plain-English detail. */
function Rules({ items, start = 1 }: { items: [string, React.ReactNode][]; start?: number }) {
  return (
    <ol className="space-y-2.5">
      {items.map(([t, d], i) => (
        <li key={t} className="flex gap-3">
          <span className="w-5 shrink-0 pt-px text-right text-[12.5px] font-semibold text-chart-1 tabular-nums">{start + i}</span>
          <p className="min-w-0 text-[12.5px] leading-snug text-text-secondary">
            <span className="font-semibold text-text-primary">{t}</span> {d}
          </p>
        </li>
      ))}
    </ol>
  )
}

/** Two or three facts side by side, split by rules (stacked on phones). */
function Facts({ items }: { items: [string, string, string][] }) {
  return (
    <div className="grid divide-y divide-border sm:grid-flow-col sm:auto-cols-fr sm:divide-x sm:divide-y-0">
      {items.map(([k, v, d]) => (
        <div key={k} className="py-2.5 first:pt-0 last:pb-0 sm:px-4 sm:py-0 sm:first:pl-0 sm:last:pr-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-text-secondary">{k}</p>
          <p className="mt-0.5 text-[13.5px] font-semibold leading-snug text-text-primary">{v}</p>
          <p className="mt-0.5 text-[12px] leading-snug text-text-secondary">{d}</p>
        </div>
      ))}
    </div>
  )
}

function Example({ children }: { children: React.ReactNode }) {
  return <p className="border-l-2 border-chart-2 pl-3 text-[12.5px] leading-snug text-text-secondary">{children}</p>
}

function Flow({ steps }: { steps: string[] }) {
  return (
    <p className="text-[12.5px] leading-relaxed text-text-secondary">
      {steps.map((s, i) => (
        <span key={s}>
          {i > 0 && (
            <span className="px-1 text-text-muted" aria-hidden>
              →
            </span>
          )}
          <span className="font-medium text-text-primary">{s}</span>
        </span>
      ))}
    </p>
  )
}

// ── Quick Availability & Dispatch ──────────────────────────────────────────

export function AvailabilityLogic({ className, label = 'Quick Availability & Dispatch' }: { className?: string; label?: string }) {
  return (
    <Explainer
      label={label}
      title="Quick Availability & Dispatch"
      sub="One scheduling engine, two moments: Quick Availability previews what we can safely sell; after payment, Dispatch rechecks the live schedule and assigns the best safe inspector"
      className={className}
    >
      <Part title="Operating rules">
        <Rules
          items={[
            ['Remove impossible inspectors.', `Day off, confirmed work in the way, can’t get there from the job before, would make the next customer late, B2B jobs — Alpha and Cash & Cars (Khalid only), or the day is full — ${POLICY.dailyTarget} jobs is normal, a 5th or 6th only when every drive around it is within ${POLICY.extendedMaxLegMin} min or ${POLICY.extendedMaxLegKm} km, never a ${POLICY.hardDailyCap}th.`],
            ['Meet the customer’s request.', 'Exact time tests that time, then the nearest within 2 hours and the next days. ASAP is the first realistic arrival today. A window picks the cleanest route inside it. Any time plans the day — a time up to 60 min later wins only when it saves 30 min of driving and waiting.'],
            ['Optimise operations.', `The least driving and waiting (a wait over an hour counts half as much again). Fairness is only a tie-break, among options within ${POLICY.similarMin} min and AED ${POLICY.similarFuelAed} of fuel of the best.`],
            ['Unpaid demand stays flexible.', 'A pending payment never blocks anyone. If a time you’d sell is one another customer is waiting to pay for, Quick availability says so — sell it anyway and the two become First Paid Wins.'],
          ]}
        />
        <Example>Important: never reshuffle confirmed customer commitments just to manufacture availability.</Example>
      </Part>

      <Part title="The inspector you pick sticks">
        <p className="text-[12.5px] leading-snug text-text-secondary">
          Booking a time from Quick availability keeps that inspector. When the booking is created only they are rechecked — if they’re no longer free, nothing is created and availability is refreshed. We never silently switch the booking to somebody else.
        </p>
      </Part>

      <Part title="After payment">
        <Rules
          items={[
            ['When.', 'As soon as a card or deposit payment succeeds, a bank transfer is confirmed, or a cash / invoice booking is made.'],
            ['How.', 'It reads the live schedule again and applies the same checks. The inspector the request was drawn on keeps the job while they can still do it; otherwise the best safe inspector gets it.'],
            ['Never forced.', 'If nobody can safely take it, the job waits in Dispatch review with the reasons.'],
          ]}
        />
        <Flow steps={['Request', 'Quick availability', 'Offer a safe time', 'Payment link', 'First successful payment', 'Live re-check', 'Automatic dispatch']} />
      </Part>
    </Explainer>
  )
}

// ── Payment rules (Pending payment & First Paid Wins) ─────────────────────

export function PaymentRules({ className }: { className?: string }) {
  return (
    <Explainer label="Payment rules" title="Pending payment & First Paid Wins" sub="An unpaid customer doesn’t own capacity — payment is the moment it becomes real" className={className}>
      <Part title="The rules">
        <Rules
          items={[
            ['Pending payment.', 'The request shows in Awaiting payment and on the team calendar. It reserves nothing — no timer, no hold — and never creates travel instructions.'],
            ['First Paid Wins.', 'If two unpaid customers genuinely compete for the same capacity, both stay live and both can pay. The first successful payment gets the slot.'],
            ['Payment succeeds.', 'A final live capacity check, committed in one step; the booking is confirmed and dispatched to the best safe inspector.'],
            ['The other customer.', 'Isn’t charged. They stay in Awaiting payment marked “Time taken”, with the closest free times and a ready message to send.'],
            ['Inspectors.', 'Pending payment and First Paid Wins mean “confirm with the manager” — never “drive to the customer”. Only confirmed work gets drive or wait instructions.'],
          ]}
        />
      </Part>

      <Part title="When a race starts — and ends">
        <Rules
          items={[
            ['Selling a time someone is waiting to pay for.', 'Quick availability warns first. If another inspector can cover the waiting customer at the same time, their request simply moves there — no race.'],
            ['Moving one unpaid request onto another’s time.', 'CEO and Admin can (drag, or Change time); the two become First Paid Wins.'],
            ['Cancelling either customer', 'ends the race — the other keeps the time.'],
            ['Bank transfer', 'is confirmed by the CEO or Admin once the funds show; confirming runs the same final check.'],
          ]}
        />
      </Part>
    </Explainer>
  )
}

// ── Travel + home breaks ───────────────────────────────────────────────────

export function TravelHomeLogic({ className, label = 'How travel & home breaks work' }: { className?: string; label?: string }) {
  const atHome = POLICY.minHomeBreakMin / 60
  const extra = POLICY.maxHomeExtraDriveMin
  return (
    <Explainer label={label} title="How travel & home breaks work" sub="Between two jobs — go home, or drive toward the next job and wait nearby" className={className}>
      <Part title="Both must pass">
        <Facts
          items={[
            ['Time at home', `At least ${atHome} full hours`, 'Physically at home — neither drive counts toward it.'],
            ['Extra driving', `No more than ${extra} minutes`, 'Going via home compared with driving straight to the next job.'],
            ['Result', 'Home break, or wait nearby', 'If either fails, they drive toward the next job and wait nearby.'],
          ]}
        />
      </Part>

      <Part title="How a gap is planned">
        <Rules
          items={[
            ['The break starts after the report.', 'Only once the job and its report are done — inspection or report time is never a break.'],
            ['Only real jobs are destinations.', 'The next confirmed job assigned to them. Pending payments and paid jobs waiting for dispatch show on the schedule, but nobody drives or waits for them — unpaid work means “confirm with the manager”.'],
            ['The direct drive.', 'This job → the next one. The baseline.'],
            ['The drive via home, as two legs.', 'This job → home, then home → the next job. The second leg is estimated for when they’d actually leave home, not for now — traffic then may be different.'],
            [`At least ${atHome} hours at home.`, `The gap minus both drives must leave ${POLICY.minHomeBreakMin} minutes at home.`],
            [`At most ${extra} minutes extra.`, `Both legs together may add no more than ${extra} minutes of driving over the direct drive.`],
            ['Both pass: home break.', 'The schedule shows the drive home, the time at home and exactly when to leave for the next job.'],
            ['Either fails: drive, then wait nearby.', 'Drive to the next job’s area and wait somewhere comfortable nearby — the drive and the wait are shown separately.'],
            ['Never ask the next customer to start early.', 'Arriving early means waiting nearby. The customer’s time only moves if they agree to it separately.'],
            ['No later job.', 'After the report, drive home. Nothing else is planned for the end of the day.'],
            ['Route unknown — flagged, not guessed.', 'When a place can’t be located, no home break is invented: the leg shows “Travel needs checking”. If the direct drive is longer than the gap, the day is flagged for dispatch — the next job can’t be reached on time.'],
          ]}
        />
      </Part>

      <Part title="One rule everywhere">
        <p className="text-[12.5px] leading-snug text-text-secondary">
          Dispatch ranking, the Team schedule and each inspector’s My Jobs use this same calculation, so a break instruction never contradicts the schedule their work was assigned on. Dispatch also counts a home break’s driving plus {POLICY.splitDayMin} minutes for splitting the day.
        </p>
        <p className="text-[12.5px] leading-snug text-text-secondary">
          Travel times are road estimates — area distances, slower 7–10 AM and 4–7:30 PM — until Google Maps routing is connected. Inspectors should still check live traffic before they leave.
        </p>
      </Part>
    </Explainer>
  )
}
