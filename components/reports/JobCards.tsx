'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Briefcase, Check, Loader2, MapPin, Navigation, Pencil, Route } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SOURCE_OPTIONS } from '@/lib/booking-types'
import { estimateDrive, knownAreas } from '@/lib/travel'
import { LEG_TYPE_LABELS, NEXT_REASONS, type LegType } from '@/lib/travel-legs-types'
import type { JobContext, TravelPlace } from '@/lib/report-job'
import { saveJobSource, saveJobTravel } from '@/app/(app)/reports/job-actions'
import { SectionAccordion } from './SectionAccordion'
import { isB2B } from '@/lib/b2b-accounts'

const AREAS = knownAreas()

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

/** Chip look shared by the Source and Travel choices — min 36px tall so it's a fair thumb target on a phone. */
const chip = (on: boolean) =>
  cn(
    'inline-flex min-h-[36px] items-center rounded-full border px-3 py-1.5 text-[12.5px] font-semibold transition-colors',
    on ? 'border-accent bg-accent text-[#103C3B]' : 'border-border bg-card text-text-secondary hover:text-text-primary',
  )

/**
 * Km as typed on a phone → a plain decimal string. Arabic-locale keyboards send
 * Arabic-Indic digits (٠-٩ / ۰-۹) and a comma or ٫ as the decimal point; the old
 * filter dropped them, so "12,5" became 125 km on the fuel allowance. Keeps one
 * decimal point.
 */
function normaliseKm(raw: string): string {
  const s = raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[,٫]/g, '.')
    .replace(/[^\d.]/g, '')
  const [whole, ...frac] = s.split('.')
  return frac.length ? `${whole}.${frac.join('')}` : whole
}

/**
 * The job's start in minutes from midnight, read off the booking slot that ends
 * `job.when` ("Wed 15 Oct · 2:30 PM"). Null when it can't be read.
 */
function slotMinutes(when: string): number | null {
  const m = when.match(/(\d{1,2}):(\d{2})\s*([AP]M)\s*$/i)
  if (!m) return null
  return ((Number(m[1]) % 12) + (m[3].toUpperCase() === 'PM' ? 12 : 0)) * 60 + Number(m[2])
}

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

type FromChoice = 'home' | 'prev' | 'last' | 'custom'

/** The saved-travel summary: from the server's legs, or from the save this card just made. */
interface SavedTravel {
  fromLabel: string
  legType: LegType
  toLabel: string
  inKm: number | null
  outKm: number | null
  manual: boolean
}

/**
 * Travel (v310): where the inspector came from and where they're going next.
 * Two legs on their day — the fuel allowance is the day's km × the car's AED/km.
 * Km are an estimate from the area model; type them in (with a reason) when
 * it's wrong or the place isn't known.
 */
export function TravelCard({ job, reportId, disabled, onSaved }: { job: JobContext; reportId: string; disabled?: boolean; onSaved: (saved: boolean) => void }) {
  const t = job.travel
  const router = useRouter()
  // What this card just saved. The server copy (t.incoming / t.outgoing) only
  // arrives with the router.refresh() below — on mobile data that can take a
  // while, and a FIRST save used to leave the form sitting there with no sign it
  // had worked. This shows the saved summary straight away.
  const [justSaved, setJustSaved] = useState<SavedTravel | null>(null)
  const view: SavedTravel | null =
    justSaved ??
    (t.incoming && t.outgoing
      ? {
          fromLabel: t.incoming.from_label,
          legType: t.outgoing.leg_type as LegType,
          toLabel: t.outgoing.to_label,
          inKm: Number(t.incoming.distance_km),
          outKm: Number(t.outgoing.distance_km),
          manual: t.incoming.distance_source === 'manual' || t.outgoing.distance_source === 'manual',
        }
      : null)
  const saved = Boolean(view)
  const [editing, setEditing] = useState(!saved)
  // Estimates depart when the server's do (saveJobTravel): 45 min before the
  // slot for the drive in, 90 min after it for the drive out. They used to
  // depart 9:00 whatever the slot, so "≈ N min" disagreed with the saved legs.
  // 9:45 (→ a 9:00 departure, the old behaviour) only if the slot can't be read.
  const startMin = useMemo(() => slotMinutes(job.when) ?? 9 * 60 + 45, [job.when])

  // A stop saved after the last job (fuel, lunch, masjid…) — where this drive really started.
  const stopAfterPrev = Boolean(t.lastStop && !t.prevJobLeadsHere && t.lastStop.label !== t.prevJob?.label && t.lastStop.label !== t.job.label)
  const initialFrom: FromChoice = t.incoming
    ? t.incoming.from_label === t.home.label
      ? 'home'
      : t.prevJob && t.incoming.from_label === t.prevJob.label
        ? 'prev'
        : t.lastStop && t.incoming.from_label === t.lastStop.label
          ? 'last'
          : 'custom'
    : // Default to the last stop when one was saved after the last job: "Last job"
      // would count the job → here drive on top of the job → fuel-stop leg.
      stopAfterPrev
      ? 'last'
      : t.prevJob
        ? 'prev'
        : t.lastStop && t.lastStop.label !== t.job.label
          ? 'last'
          : 'home'
  const [fromChoice, setFromChoice] = useState<FromChoice>(initialFrom)
  const [fromCustom, setFromCustom] = useState(initialFrom === 'custom' ? (t.incoming?.from_label ?? '') : '')
  const [nextType, setNextType] = useState<LegType>((t.outgoing?.leg_type as LegType | undefined) ?? (t.nextJob ? 'next_job' : 'home'))
  const [nextCustom, setNextCustom] = useState(t.outgoing && t.outgoing.leg_type !== 'next_job' && t.outgoing.leg_type !== 'home' ? t.outgoing.to_label : '')
  const [fromKm, setFromKm] = useState<string>('')
  const [nextKm, setNextKm] = useState<string>('')
  const [fromReason, setFromReason] = useState('')
  const [nextReason, setNextReason] = useState('')
  const [manual, setManual] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const from: TravelPlace | null =
    fromChoice === 'home' ? t.home : fromChoice === 'prev' ? t.prevJob : fromChoice === 'last' ? t.lastStop : fromCustom.trim() ? { label: fromCustom.trim(), lat: null, lng: null } : null
  const next: (TravelPlace & { bookingId?: string }) | null =
    nextType === 'next_job'
      ? t.nextJob
        ? { ...t.nextJob, bookingId: t.nextJob.id }
        : null
      : nextType === 'home'
        ? t.home
        : nextCustom.trim()
          ? { label: nextCustom.trim(), lat: null, lng: null }
          : null
  const inEst = from ? estimateDrive(from, t.job, startMin - 45) : null
  const outEst = next ? estimateDrive(t.job, next, startMin + 90) : null

  const save = () =>
    start(async () => {
      setError(null)
      if (!from) return setError('Where did you come from?')
      if (!next) return setError(nextType === 'next_job' ? 'No later job that day — pick another reason.' : 'Where are you going next?')
      const r = await saveJobTravel({
        bookingId: job.bookingId,
        reportId,
        from,
        fromPrevJob: fromChoice === 'prev',
        fromKm: manual && fromKm.trim() ? Number(fromKm) : null,
        fromReason,
        next: { type: nextType, label: next.label, lat: next.lat, lng: next.lng, bookingId: 'bookingId' in next ? next.bookingId : null },
        nextKm: manual && nextKm.trim() ? Number(nextKm) : null,
        nextReason,
      }).catch((): Awaited<ReturnType<typeof saveJobTravel>> => ({ ok: false, error: 'Could not reach the server — your answers are still here; try again.' }))
      if (!r.ok) {
        // "We can't place … — type the km and why": show the km boxes it asks for (hidden until now).
        if (/type the km|km differ|km as a number/i.test(r.error ?? '')) setManual(true)
        return setError(r.error ?? 'Could not save the travel.')
      }
      setJustSaved({
        fromLabel: from.label,
        legType: nextType,
        toLabel: next.label,
        inKm: r.incomingKm ?? null,
        outKm: r.outgoingKm ?? null,
        manual: manual && Boolean(fromKm.trim() || nextKm.trim()),
      })
      setEditing(false)
      onSaved(true)
      router.refresh()
    })

  const estText = (d: ReturnType<typeof estimateDrive> | null) => (!d ? '' : d.known ? `≈ ${d.km} km · ${d.minutes} min` : 'Unknown place — type the km')

  return (
    <SectionAccordion
      title="Travel"
      subtitle={
        job.training && !job.ownJob
          ? 'The trainee’s own drive to this training inspection'
          : job.training
            ? 'Your own drive to this training inspection — it sets your fuel allowance'
            : 'Where you came from and where you’re going next — it sets your fuel allowance'
      }
      icon={<Route size={18} />}
      defaultOpen={!saved}
    >
      {!editing && view ? (
        <div className="space-y-2">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-text-primary">
            <span className="inline-flex items-center gap-1 rounded-full bg-pass-muted px-2 py-0.5 text-[12px] font-semibold text-pass">
              <Check size={12} /> Saved
            </span>
            {view.fromLabel.split(',')[0]} → <span className="font-semibold">{t.job.area}</span> → {LEG_TYPE_LABELS[view.legType]}
            {view.legType !== 'home' ? ` · ${view.toLabel.split(',')[0]}` : ''}
          </p>
          {view.inKm != null && view.outKm != null && (
            <p className="text-[12.5px] text-text-muted">
              {view.inKm} km in · {view.outKm} km out
              {view.manual ? ' · typed in' : ' · estimated'}
            </p>
          )}
          {!disabled && (
            <button type="button" onClick={() => setEditing(true)} className="inline-flex min-h-[36px] items-center gap-1.5 text-[13px] font-semibold text-accent hover:underline">
              <Pencil size={13} /> Change travel
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          <div>
            <p className="label-base">Where did you come from?</p>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => setFromChoice('home')} className={chip(fromChoice === 'home')}>
                Home · {t.home.label}
              </button>
              {t.prevJob && (
                <button type="button" onClick={() => setFromChoice('prev')} className={chip(fromChoice === 'prev')}>
                  Last job · {t.prevJob.area}
                </button>
              )}
              {t.lastStop && t.lastStop.label !== t.prevJob?.label && t.lastStop.label !== t.job.label && (
                <button type="button" onClick={() => setFromChoice('last')} className={chip(fromChoice === 'last')}>
                  Last stop · {t.lastStop.label.split(',')[0]}
                </button>
              )}
              <button type="button" onClick={() => setFromChoice('custom')} className={chip(fromChoice === 'custom')}>
                Somewhere else
              </button>
            </div>
            {fromChoice === 'custom' && (
              <input list="travel-areas" value={fromCustom} onChange={(e) => setFromCustom(e.target.value)} placeholder="Area, e.g. Al Quoz, Dubai" className="input-base mt-2" />
            )}
            <p className="mt-1.5 text-[12px] text-text-muted">
              {fromChoice === 'prev' && t.prevJobLeadsHere ? 'Already counted on your last job’s travel — no km added here.' : estText(inEst)}
            </p>
          </div>

          <div>
            <p className="label-base">Where are you going next?</p>
            <div className="flex flex-wrap gap-1.5">
              {NEXT_REASONS.filter((r) => r !== 'next_job' || t.nextJob).map((r) => (
                <button key={r} type="button" onClick={() => setNextType(r)} className={chip(nextType === r)}>
                  {r === 'next_job' && t.nextJob ? `Next job · ${t.nextJob.area}` : r === 'home' ? `Home · ${t.home.label}` : LEG_TYPE_LABELS[r]}
                </button>
              ))}
            </div>
            {nextType !== 'next_job' && nextType !== 'home' && (
              <input list="travel-areas" value={nextCustom} onChange={(e) => setNextCustom(e.target.value)} placeholder="Where? e.g. ADNOC Al Quoz" className="input-base mt-2" />
            )}
            <p className="mt-1.5 text-[12px] text-text-muted">{estText(outEst)}</p>
          </div>
          <datalist id="travel-areas">
            {AREAS.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>

          {manual ? (
            <div className="grid grid-cols-1 gap-3 rounded-input border border-border bg-surface p-3 sm:grid-cols-2">
              <label className="block">
                <span className="label-base">Km in (came from)</span>
                <input value={fromKm} onChange={(e) => setFromKm(normaliseKm(e.target.value))} inputMode="decimal" placeholder={inEst?.km != null ? String(inEst.km) : 'km'} className="input-base" />
                {fromKm && <input value={fromReason} onChange={(e) => setFromReason(e.target.value)} placeholder="Why it differs (e.g. road closed)" className="input-base mt-2" />}
              </label>
              <label className="block">
                <span className="label-base">Km out (going next)</span>
                <input value={nextKm} onChange={(e) => setNextKm(normaliseKm(e.target.value))} inputMode="decimal" placeholder={outEst?.km != null ? String(outEst.km) : 'km'} className="input-base" />
                {nextKm && <input value={nextReason} onChange={(e) => setNextReason(e.target.value)} placeholder="Why it differs" className="input-base mt-2" />}
              </label>
            </div>
          ) : (
            <button type="button" onClick={() => setManual(true)} className="min-h-[36px] text-[12.5px] font-semibold text-text-secondary hover:text-text-primary">
              The estimate is wrong — enter km
            </button>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={save} disabled={pending || disabled} className="btn-primary h-10 px-4 text-sm">
              {pending && <Loader2 size={14} className="animate-spin" />} Save travel
            </button>
            {saved && (
              <button type="button" onClick={() => setEditing(false)} className="btn-secondary h-10 px-4 text-sm">
                Cancel
              </button>
            )}
            {error && <span className="text-[12.5px] font-medium text-fail">{error}</span>}
          </div>
        </div>
      )}
    </SectionAccordion>
  )
}
