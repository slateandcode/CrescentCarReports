'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Briefcase, Loader2, MapPin, Navigation } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SOURCE_OPTIONS } from '@/lib/booking-types'
import type { JobContext } from '@/lib/report-job'
import { saveJobSource } from '@/app/(app)/reports/job-actions'
import { SectionAccordion } from './SectionAccordion'
import { isB2B } from '@/lib/b2b-accounts'

/**
 * The job behind the report — read-only context for inspectors ("never
 * re-entered", v291). On a trainee's training report it's the session's job:
 * the same customer, time and place, payment "Training" and no source (v338).
 */
export function JobContextCard({ job }: { job: JobContext }) {
  const rows: [string, string][] = [
    ['Customer', `${job.customer}${job.phone ? ` · ${job.phone}` : ''}`],
    ['When', job.when],
    // Who inspects, under When (client mockup v456 job context).
    ['Inspector', job.inspector ?? '–'],
    ['Vehicle', job.vehicle || '–'],
    ['Package', job.packageLabel],
    ['Payment', job.payment],
    job.training
      ? ['Main inspector', job.training.mainName]
      : ['Source', job.source ?? (job.returningSource ? `Returning · ${job.returningSource}` : 'Not recorded yet')],
  ]
  if (job.sellerPhone) rows.splice(1, 0, ['Seller', job.sellerPhone])
  const subtitle = job.training ? 'Training inspection — from the booking' : job.locked ? 'From the booking — not re-entered' : 'From the booking'
  return (
    <SectionAccordion title="Job" subtitle={subtitle} icon={<Briefcase size={18} />} defaultOpen>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 sm:grid-cols-2">
        {rows.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{k}</dt>
            <dd className="truncate text-sm text-text-primary">{v}</dd>
          </div>
        ))}
        <div className="min-w-0 sm:col-span-2">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Location</dt>
          <dd className="flex items-start gap-2 text-sm text-text-primary">
            <MapPin size={14} className="mt-0.5 shrink-0 text-text-muted" />
            <span className="min-w-0 flex-1">{job.location}</span>
            <a href={job.mapsUrl} target="_blank" rel="noreferrer" className="-my-2 -mr-2 inline-flex min-h-9 shrink-0 items-center gap-1 px-2 text-[12.5px] font-semibold text-accent hover:underline">
              <Navigation size={12} /> Map
            </a>
          </dd>
        </div>
      </dl>
    </SectionAccordion>
  )
}

/** Source choices — min 36px tall so it's a fair thumb target on a phone. */
const chip = (on: boolean) =>
  cn(
    'inline-flex min-h-[36px] items-center rounded-full border px-3 py-1.5 text-[12.5px] font-semibold transition-colors',
    on ? 'border-accent bg-accent text-[#103C3B]' : 'border-border bg-card text-text-secondary hover:text-text-primary',
  )

/** The detail an option asks for: its label and an example (mockup v456 "B2B account *"). */
const DETAIL_FIELD: Record<string, { label: string; placeholder: string }> = {
  referral: { label: 'Who referred them?', placeholder: 'Name / customer / partner who referred them' },
  other: { label: 'Where exactly did they find us?', placeholder: 'e.g. Dubizzle, showroom, event, other website' },
}

/**
 * v284 — "One missing customer detail": where a NEW customer found us, asked
 * once. When the inquiry log already knows the customer's number, that source
 * comes pre-selected (mockup v456 "Matched automatically from inquiry log") —
 * the inspector can still change it, and nothing is saved until they press Save.
 */
export function SourcePrompt({ job, onSaved }: { job: JobContext; onSaved: (label: string) => void }) {
  const router = useRouter()
  const matched = job.inquirySource && SOURCE_OPTIONS.some((o) => o.key === job.inquirySource && !isB2B(o.source)) ? job.inquirySource : null
  const [key, setKey] = useState(matched ?? '')
  const [detail, setDetail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const opt = SOURCE_OPTIONS.find((o) => o.key === key)
  const field = opt?.detail ? (DETAIL_FIELD[opt.key] ?? { label: opt.detail, placeholder: opt.detail }) : null
  return (
    <section className="rounded-card border border-accent/40 bg-accent-muted p-4">
      <p className="text-sm font-semibold text-text-primary">One missing customer detail</p>
      <p className="mt-0.5 text-[13px] text-text-secondary">How did {job.customer.startsWith('Walk-in') ? 'the customer' : job.customer.split(' ')[0] || 'the customer'} find Crescent? Ask once — it’s needed to complete the report.</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {/* Lead sources only: a B2B job (Alpha, Cash & Cars) is set when it is booked, never here —
            picking one would drop the job's revenue from P&L and from customer invoicing. */}
        {SOURCE_OPTIONS.filter((o) => !isB2B(o.source)).map((o) => (
          <button
            key={o.key}
            type="button"
            onClick={() => {
              setKey(o.key)
              setError(null)
            }}
            aria-pressed={key === o.key}
            className={chip(key === o.key)}
          >
            {o.label}
          </button>
        ))}
      </div>
      {matched && (
        <p className="mt-2 text-[12.5px] text-text-secondary">
          {key === matched ? (
            <>
              <span className="font-semibold text-text-primary">Matched automatically from inquiry log</span> — change it if the customer says otherwise.
            </>
          ) : (
            `The inquiry log said ${SOURCE_OPTIONS.find((o) => o.key === matched)?.label ?? 'something else'}.`
          )}
        </p>
      )}
      {field && (
        <label className="mt-3 block">
          <span className="label-base">
            {field.label} <span className="text-fail">*</span>
          </span>
          <input value={detail} onChange={(e) => setDetail(e.target.value)} placeholder={field.placeholder} maxLength={120} className="input-base" />
        </label>
      )}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          disabled={!key || pending}
          onClick={() =>
            start(async () => {
              setError(null)
              // The detail is required (the server refuses without it) — say so here instead of a round trip.
              if (field && !detail.trim()) return setError(`Enter ${field.label === 'B2B account' ? 'the B2B account' : 'the detail'} first.`)
              const r = await saveJobSource(job.bookingId, key, detail).catch(() => ({ ok: false, error: 'Could not reach the server. Try again.' }))
              if (!r.ok) return setError(r.error ?? 'Could not save.')
              // Hand the label up so the Job card shows it at once, then refresh
              // so the server copy replaces it (it said "Not recorded yet" until
              // a full reload).
              onSaved(opt ? `${opt.label}${opt.detail && detail.trim() ? ` · ${detail.trim().slice(0, 120)}` : ''}` : '')
              router.refresh()
            })
          }
          className="btn-primary h-9 px-4 text-sm"
        >
          {pending && <Loader2 size={14} className="animate-spin" />} Save
        </button>
        {error && <span className="text-[12.5px] font-medium text-fail">{error}</span>}
      </div>
    </section>
  )
}
