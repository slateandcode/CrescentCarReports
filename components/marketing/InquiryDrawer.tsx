'use client'

import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Phone, X } from 'lucide-react'
import { cn, normalizePhoneForWa } from '@/lib/utils'
import { BG } from '@/components/home/charts'
import { loadInquiry, logFollowUp, setInquiryOutcome, updateInquiryDetails } from '@/app/(app)/marketing/actions'
import {
  ATTRIBUTION_LABEL,
  CONTACT_LABEL,
  FOLLOW_UP_COLOR,
  FOLLOW_UP_LABEL,
  LOST_LABEL,
  SOCIAL,
  SOURCES,
  formatPhone,
  sourceColor,
  sourceLabel,
  type AdAttribution,
  type ContactMethod,
  type FollowUp,
  type InquiryEvent,
  type InquiryView,
  type LostReason,
  type Outcome,
  type Source,
} from '@/lib/marketing-types'

type Detail = { inquiry: InquiryView; events: InquiryEvent[] }

/**
 * Bookings' availability check, prefilled from the inquiry: the phone, the
 * channel (google | tiktok | meta | referral | other — Bookings maps it to its
 * source option) and, for social leads, the paid / organic tag.
 */
function createBookingHref(i: Pick<InquiryView, 'phone' | 'source' | 'ad_attribution'>): string {
  const p = new URLSearchParams({ enquiry: '1', phone: formatPhone(i.phone), source: i.source })
  if (i.ad_attribution) p.set('attribution', i.ad_attribution)
  return `/bookings?${p}#check`
}
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' })
const hm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' })

/**
 * Inquiry detail (Figma "Inquiry detail — drawer"). Right panel on desktop, full sheet on phones.
 * `onDelete` belongs to the list: it closes the drawer and runs the delete with an Undo window.
 */
export function InquiryDrawer({ id, onClose, onDelete }: { id: string; onClose: () => void; onDelete: (id: string, phone: string) => void }) {
  const router = useRouter()
  const [d, setD] = useState<Detail | null | undefined>(undefined)
  const [pending, start] = useTransition()
  const [err, setErr] = useState<string | null>(null)

  const reload = useCallback(async () => setD(await loadInquiry(id)), [id])
  useEffect(() => {
    let live = true
    loadInquiry(id).then((r) => live && setD(r))
    return () => {
      live = false
    }
  }, [id])
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [onClose])

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setErr(null)
      const r = await fn()
      if (!r.ok) return setErr(r.error ?? 'Could not save.')
      await reload()
      router.refresh()
    })

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal aria-label="Inquiry">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 animate-fade-in bg-black/35" />
      <aside className="absolute inset-y-0 right-0 flex w-full flex-col overflow-hidden bg-card shadow-[-8px_0_32px_rgba(0,0,0,0.18)] sm:w-[480px]">
        {d === undefined ? (
          <div className="flex flex-1 items-center justify-center text-sm text-text-muted">Loading…</div>
        ) : d === null ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-text-secondary">
            This inquiry no longer exists.
            <button type="button" onClick={onClose} className="font-semibold text-chart-1">
              Close
            </button>
          </div>
        ) : (
          <DrawerBody d={d} pending={pending} err={err} run={run} onClose={onClose} onDelete={onDelete} />
        )}
      </aside>
    </div>
  )
}

function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-3 border-t border-border px-6 py-[18px]">
      <div className="flex items-center justify-between">
        <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  )
}

function Select<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className="max-w-[180px] cursor-pointer rounded-md bg-transparent py-0.5 text-right text-[13px] font-medium text-text-primary hover:bg-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-chart-1/30"
    >
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  )
}

function DrawerBody({
  d,
  pending,
  err,
  run,
  onClose,
  onDelete,
}: {
  d: Detail
  pending: boolean
  err: string | null
  run: (fn: () => Promise<{ ok: boolean; error?: string }>) => void
  onClose: () => void
  onDelete: (id: string, phone: string) => void
}) {
  const i = d.inquiry
  const [notes, setNotes] = useState(i.notes ?? '')
  const [noteState, setNoteState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [otherReason, setOtherReason] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveNotes = (v: string) => {
    setNotes(v)
    setNoteState('saving')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      const r = await updateInquiryDetails(i.id, { notes: v })
      setNoteState(r.ok ? 'saved' : 'idle')
    }, 700)
  }
  const outcome = i.effective_outcome
  const attempts = d.events.filter((e) => e.kind === 'follow_up').length
  const sc = sourceColor(i.source)

  return (
    <>
      <div className="flex-1 overflow-y-auto">
        <header className="space-y-3.5 px-6 pb-5 pt-5">
          <div className="flex items-center">
            <p className="text-[12.5px] font-medium text-text-secondary">Received {when(i.received_at)}</p>
            <button type="button" onClick={onClose} aria-label="Close" className="ml-auto flex h-8 w-8 items-center justify-center rounded-full text-text-secondary hover:bg-subtle">
              <X size={18} />
            </button>
          </div>
          <p className="text-[26px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">{formatPhone(i.phone)}</p>
          <div className="flex flex-wrap gap-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-2 py-[3px] text-[11.5px] font-semibold text-text-primary">
              <span className={cn('h-1.5 w-1.5 rounded-full', sc ? BG[sc] : 'bg-text-muted')} />
              {sourceLabel(i.source)}
            </span>
            {i.ad_attribution && <span className="rounded-full bg-subtle px-2 py-[3px] text-[11.5px] font-semibold text-text-secondary">{ATTRIBUTION_LABEL[i.ad_attribution]}</span>}
            {i.is_returning && <span className="rounded-full bg-chart-2/15 px-2 py-[3px] text-[11.5px] font-semibold text-text-primary">Returning customer</span>}
            <span
              className={cn(
                'rounded-full px-2 py-[3px] text-[11.5px] font-semibold',
                outcome === 'booked' ? 'bg-teal-soft/10 text-chart-1' : outcome === 'lost' ? 'bg-subtle text-text-secondary' : 'bg-chart-2/15 text-text-primary',
              )}
            >
              {outcome === 'booked' ? `Booked${i.matched_booking ? ` · ${i.matched_booking.id}` : ''}` : outcome === 'lost' ? `Lost${i.lost_reason ? ` · ${LOST_LABEL[i.lost_reason]}` : ''}` : 'Open'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <a href={`https://wa.me/${normalizePhoneForWa(i.phone)}`} target="_blank" rel="noreferrer" className="flex h-10 items-center justify-center rounded-[10px] border border-border text-[13px] font-semibold text-chart-positive hover:bg-subtle">
              WhatsApp
            </a>
            <a href={`tel:+${i.phone}`} className="flex h-10 items-center justify-center gap-1.5 rounded-[10px] border border-border text-[13px] font-semibold text-text-primary hover:bg-subtle">
              <Phone size={14} /> Call
            </a>
            <Link href={createBookingHref(i)} className="flex h-10 items-center justify-center rounded-[10px] bg-chart-2 text-[13px] font-semibold text-[#103C3B] hover:brightness-95">
              Create booking
            </Link>
          </div>
          {err && <p className="text-[12.5px] font-medium text-fail">{err}</p>}
        </header>

        <Section title="Details">
          <dl className="space-y-2.5 text-[13px]">
            <Row k="Source">
              <Select<Source> label="Source" value={i.source} options={SOURCES.map((s) => [s.key, s.label])} onChange={(v) => run(() => updateInquiryDetails(i.id, { source: v }))} />
            </Row>
            {SOCIAL.includes(i.source) && (
              <Row k="From an ad?">
                <Select<AdAttribution>
                  label="From an ad?"
                  value={i.ad_attribution ?? 'unsure'}
                  options={(Object.keys(ATTRIBUTION_LABEL) as AdAttribution[]).map((k) => [k, ATTRIBUTION_LABEL[k]])}
                  onChange={(v) => run(() => updateInquiryDetails(i.id, { adAttribution: v }))}
                />
              </Row>
            )}
            <Row k="Inquiry">
              <Select<ContactMethod>
                label="Inquiry"
                value={i.contact_method}
                options={(Object.keys(CONTACT_LABEL) as ContactMethod[]).map((k) => [k, CONTACT_LABEL[k]])}
                onChange={(v) => run(() => updateInquiryDetails(i.id, { contactMethod: v }))}
              />
            </Row>
            <Row k="Logged by">{i.created_by_name ?? '–'}</Row>
            <Row k="Customer history">{i.is_returning ? 'Returning customer' : 'New — never inspected'}</Row>
          </dl>
        </Section>

        <Section title="Follow-up" right={<span className="text-xs font-medium text-text-secondary">{attempts} attempt{attempts === 1 ? '' : 's'}</span>}>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[12.5px] font-medium text-text-secondary">Log a call:</span>
            {(['called', 'no_answer', 'prefers_whatsapp'] as FollowUp[]).map((k) => (
              <button
                key={k}
                type="button"
                disabled={pending}
                onClick={() => run(() => logFollowUp(i.id, k))}
                className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-[12.5px] font-medium text-text-primary hover:bg-subtle disabled:opacity-60"
              >
                <span className={cn('h-[7px] w-[7px] rounded-full', BG[FOLLOW_UP_COLOR[k]])} />
                {FOLLOW_UP_LABEL[k]}
              </button>
            ))}
            <button type="button" onClick={() => setOtherReason('')} className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-[12.5px] font-medium text-text-primary hover:bg-subtle">
              <span className="h-[7px] w-[7px] rounded-full bg-chart-6" /> Other…
            </button>
          </div>
          {otherReason !== null && (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                run(() => logFollowUp(i.id, 'not_called_other', otherReason))
                setOtherReason(null)
              }}
            >
              <input autoFocus value={otherReason} onChange={(e) => setOtherReason(e.target.value)} placeholder="Why not called?" className="input-base min-h-0 py-2 text-[13px]" />
              <button type="submit" disabled={!otherReason.trim()} className="rounded-[10px] bg-chart-1 px-3 text-[12.5px] font-semibold text-card disabled:opacity-50">
                Save
              </button>
            </form>
          )}
          <ol className="pt-1">
            {d.events.map((e, idx) => (
              <li key={e.id} className="flex gap-3">
                <span className="flex flex-col items-center">
                  <span className={cn('mt-1 h-2.5 w-2.5 rounded-full', e.kind === 'follow_up' && e.value ? BG[FOLLOW_UP_COLOR[e.value as FollowUp]] ?? 'bg-chart-6' : 'bg-chart-6')} />
                  {idx < d.events.length - 1 && <span className="w-0.5 flex-1 bg-border" />}
                </span>
                <div className="flex-1 pb-3">
                  <p className="flex text-[13px] font-semibold text-text-primary">
                    {eventTitle(e)}
                    <span className="ml-auto pl-2 text-xs font-medium text-text-secondary tabular-nums">{hm(e.at)}</span>
                  </p>
                  <p className="text-xs text-text-secondary">
                    {e.note ? `“${e.note}” · ` : ''}
                    {new Date(e.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dubai' })}
                    {e.by_name ? ` · by ${e.by_name}` : ''}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </Section>

        <Section title="Notes" right={<span className="text-[11px] text-text-muted">{noteState === 'saving' ? 'Saving…' : noteState === 'saved' ? 'Saved' : 'Saves automatically'}</span>}>
          <textarea
            value={notes}
            onChange={(e) => saveNotes(e.target.value)}
            rows={3}
            placeholder="Car, location, what they asked about…"
            className="input-base resize-y text-[13px]"
          />
        </Section>

        <Section title="Outcome">
          <div role="radiogroup" aria-label="Outcome" className="grid grid-cols-3 gap-0.5 rounded-[10px] bg-subtle p-[3px]">
            {(['open', 'booked', 'lost'] as Outcome[]).map((o) => (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={outcome === o}
                disabled={pending || (o !== 'booked' && !!i.matched_booking)}
                onClick={() => run(() => setInquiryOutcome(i.id, o, o === 'lost' ? (i.lost_reason ?? null) : null))}
                className={cn('rounded-lg py-[7px] text-[12.5px] capitalize disabled:cursor-not-allowed', outcome === o ? 'bg-card font-semibold text-text-primary shadow-sm' : 'font-medium text-text-secondary')}
              >
                {o}
              </button>
            ))}
          </div>
          {outcome === 'lost' && (
            <>
              <p className="text-[12.5px] font-medium text-text-secondary">Why didn’t they book?</p>
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(LOST_LABEL) as LostReason[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    disabled={pending}
                    onClick={() => run(() => setInquiryOutcome(i.id, 'lost', r))}
                    className={cn('rounded-full px-3 py-1.5 text-[12.5px]', i.lost_reason === r ? 'bg-chart-1 font-semibold text-card' : 'border border-border font-medium text-text-primary hover:bg-subtle')}
                  >
                    {LOST_LABEL[r]}
                  </button>
                ))}
              </div>
            </>
          )}
          <p className="text-[11.5px] text-text-secondary">
            {i.matched_booking
              ? `Booked automatically — this phone paid for ${i.matched_booking.id}.`
              : '“Booked” is set automatically when this phone pays for a job — or use Create booking above.'}
          </p>
        </Section>
      </div>

      <footer className="flex items-center gap-3 border-t border-border px-6 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
        {/* No "are you sure?": the drawer closes, the row hides, and a 6 s Undo toast takes its place. */}
        <button type="button" disabled={pending} onClick={() => onDelete(i.id, i.phone)} className="-ml-2 min-h-9 rounded-lg px-2 text-[13px] font-semibold text-fail hover:bg-fail/10 disabled:opacity-60">
          Delete inquiry
        </button>
        <span className="ml-auto text-xs text-text-muted">Changes save automatically</span>
      </footer>
    </>
  )
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-text-secondary">{k}</dt>
      <dd className="font-medium text-text-primary">{children}</dd>
    </div>
  )
}

function eventTitle(e: InquiryEvent): string {
  if (e.kind === 'logged') return 'Inquiry logged'
  if (e.kind === 'follow_up') return e.value ? `Follow-up: ${FOLLOW_UP_LABEL[e.value as FollowUp] ?? e.value}` : 'Follow-up'
  if (e.kind === 'outcome') {
    const [o, r] = (e.value ?? '').split(':')
    return `Marked ${o}${r ? ` · ${LOST_LABEL[r as LostReason] ?? r}` : ''}`
  }
  return 'Details edited'
}
