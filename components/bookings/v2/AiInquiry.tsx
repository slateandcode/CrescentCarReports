'use client'

import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { AlertTriangle, ArrowRight, Copy, Loader2, MessageCircle, Sparkles, X } from 'lucide-react'
import { cn, normalizePhoneForWa } from '@/lib/utils'
import { adviseInquiryAction, readInquiryAction } from '@/app/(app)/bookings/ai-actions'
import { JOB_TYPE_LABELS, SOURCE_OPTIONS, timeLabel } from '@/lib/booking-types'
import type { AvailabilityView, OptionView } from '@/lib/bookings-data'
import type { InquiryAdvice, InquiryDraft, InquiryOption } from '@/lib/booking-ai-types'
import type { ResolvedPlace } from '@/lib/place-types'
import { useBookingsCreated, useFinishBooking } from './FinishBooking'
import { AvailabilityAnswer } from './AvailabilityAnswer'

const dayText = (d: string | null, today: string) => {
  if (!d) return 'Day not said'
  if (d === today) return 'Today'
  const t = new Date(`${today}T12:00:00Z`)
  t.setUTCDate(t.getUTCDate() + 1)
  if (d === t.toISOString().slice(0, 10)) return 'Tomorrow'
  return new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
}
const timingText = (d: InquiryDraft) =>
  d.timing === 'exact' && d.time ? `at ${timeLabel(d.time)}` : d.timing === 'window' && d.from && d.to ? `${timeLabel(d.from)}–${timeLabel(d.to)}` : d.timing === 'asap' ? 'as soon as possible' : 'any time'

/**
 * AI inquiry assistant (v456 booking enquiry, Fahad 2026-10-12). Paste the
 * customer's WhatsApp message or call notes: the model reads what they want,
 * the scheduling engine checks what's actually possible, then the model
 * recommends which of those times to offer and drafts the reply. The engine
 * decides capacity — the assistant never offers a time it didn't clear.
 */
export function AiInquiry({ today, onApply }: { today: string; onApply: (d: InquiryDraft, place: ResolvedPlace | null) => void }) {
  const openFinish = useFinishBooking()
  const [message, setMessage] = useState('')
  const [draft, setDraft] = useState<InquiryDraft | null>(null)
  const [place, setPlace] = useState<ResolvedPlace | null>(null)
  const [by, setBy] = useState<'ai' | 'rules'>('ai')
  const [result, setResult] = useState<AvailabilityView | null>(null)
  const [options, setOptions] = useState<InquiryOption[]>([])
  const [advice, setAdvice] = useState<InquiryAdvice | null>(null)
  const [reply, setReply] = useState('')
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [adviseError, setAdviseError] = useState<string | null>(null)
  const [reading, startRead] = useTransition()
  const [advising, startAdvise] = useTransition()
  // Each read (and Clear) bumps this: a late answer for an older message is dropped, never shown under the next one.
  const reqRef = useRef(0)

  const reset = useCallback(() => {
    setDraft(null)
    setPlace(null)
    setResult(null)
    setOptions([])
    setAdvice(null)
    setReply('')
    setError(null)
    setAdviseError(null)
  }, [])

  // After a booking is saved the reading belongs to that customer: clear it for the next one.
  const created = useBookingsCreated()
  const [clearedAt, setClearedAt] = useState(created)
  useEffect(() => {
    if (created === clearedAt) return
    const t = setTimeout(() => {
      reqRef.current++
      reset()
      setMessage('')
      setClearedAt(created)
    }, 0)
    return () => clearTimeout(t)
  }, [created, clearedAt, reset])

  const read = () =>
    startRead(async () => {
      const id = ++reqRef.current
      reset()
      const r = await readInquiryAction(message).catch(() => ({ ok: false as const, error: 'Could not reach the server — try again.' }))
      if (id !== reqRef.current) return
      if (!r.ok || !('draft' in r) || !r.draft) return setError(r.error ?? 'Could not read the message.')
      setDraft(r.draft)
      setPlace(r.place ?? null)
      setBy(r.by ?? 'rules')
      setResult(r.result ?? null)
      setOptions(r.options ?? [])
      // Second step runs on its own so each request stays short.
      const d = r.draft
      startAdvise(async () => {
        const a = await adviseInquiryAction(message, d).catch(() => ({ ok: false as const, error: 'Could not reach the server for a recommendation — pick a time below.', advice: undefined }))
        if (id !== reqRef.current) return
        if (!a.ok || !a.advice) return setAdviseError(a.error ?? 'Could not draft a recommendation — pick a time below.')
        setAdvice(a.advice)
        setReply(a.advice.reply)
        if (a.result) setResult(a.result)
        if (a.options) setOptions(a.options)
        if (a.place !== undefined) setPlace(a.place)
      })
    })

  // An option that names its inspector books them (v591 pinning); the assistant's own picks leave it to the engine.
  const book = (o: { date: string; slot: string; inspectorId?: string; inspector?: string }) =>
    draft &&
    openFinish({
      date: o.date,
      slot: o.slot,
      address: place?.label ?? draft.location ?? draft.area ?? undefined,
      emirate: place?.emirate,
      place,
      jobType: draft.jobType ?? 'premium',
      customer_name: draft.customerName ?? undefined,
      customer_phone: draft.phone ?? undefined,
      vehicle: draft.vehicle ?? undefined,
      sourceKey: draft.sourceKey ?? undefined,
      timing: draft.timing,
      inspector: o.inspectorId && o.inspector ? { id: o.inspectorId, name: o.inspector } : null,
    })

  const picked = advice?.pick != null ? options.find((o) => o.id === advice.pick) ?? null : null
  const rec = result?.recommended ?? null
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reply)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setError('Copy failed — select the text instead.')
    }
  }
  const wa = draft?.phone ? `https://wa.me/${normalizePhoneForWa(draft.phone)}?text=${encodeURIComponent(reply)}` : null
  const source = draft?.sourceKey ? SOURCE_OPTIONS.find((s) => s.key === draft.sourceKey)?.label : null

  return (
    <div className="border-b border-border bg-subtle/40 px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold text-text-primary">
          <Sparkles size={15} className="shrink-0 text-accent" />
          Inquiry assistant
        </h3>
        <span className="text-[12.5px] text-text-secondary">Paste the customer’s message — AI reads it and drafts your reply.</span>
      </div>

      {/* One line on desktop (it grows as you type or drag); two on phones, where the example needs the room. */}
      <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-start">
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={2}
          maxLength={2000}
          placeholder="e.g. Hi, can you check a 2020 Nissan Patrol in JVC tomorrow after 4pm? It’s at a dealer. Found you on Google — Omar, 050 123 4567"
          className="min-h-[64px] w-full flex-1 resize-y rounded-lg border border-border bg-card px-3 py-2 text-[13.5px] text-text-primary placeholder:text-text-muted focus:border-chart-1 focus:outline-none sm:h-10 sm:min-h-10 sm:py-2"
        />
        <div className="flex gap-2">
          {(draft || error) && (
            <button
              type="button"
              onClick={() => {
                reqRef.current++
                reset()
                setMessage('')
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-[13px] font-semibold text-text-secondary hover:bg-subtle hover:text-text-primary"
            >
              <X size={14} /> Clear
            </button>
          )}
          <button
            type="button"
            onClick={read}
            disabled={reading || advising || message.trim().length < 6}
            className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent px-4 text-[13.5px] font-semibold text-black hover:brightness-95 disabled:opacity-50 sm:flex-none"
          >
            {reading ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
            Read message
          </button>
        </div>
      </div>

      {error && <p className="mt-2 text-[12.5px] font-medium text-fail">{error}</p>}

      {draft && (
        // Calmer after a read (Fahad: "too cluttered"): what they asked for in one strip, then the time to offer
        // beside the reply. One Book button — the engine's answer, with the AI's view folded into it.
        <div className="mt-4 space-y-3">
          {/* What they asked for */}
          <section className="rounded-xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <p className="flex items-center gap-2 text-[13px] font-semibold text-text-primary">
                They asked for
                <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', by === 'ai' ? 'bg-accent/15 text-accent' : 'bg-subtle text-text-secondary')}>
                  {by === 'ai' ? 'Read by AI' : 'Quick reader · AI unavailable'}
                </span>
              </p>
              <button type="button" onClick={() => onApply(draft, place)} className="-my-2 inline-flex min-h-9 items-center text-[12.5px] font-semibold text-chart-1 hover:underline">
                Adjust in Quick availability →
              </button>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-5 gap-y-3 text-[13px] sm:grid-cols-3">
              <Fact
                k="Where"
                v={place?.label ?? draft.location ?? 'Not said'}
                warn={!draft.areaKnown}
                note={
                  place?.how === 'pin'
                    ? 'Map pin from the message'
                    : (place?.how === 'ai' || place?.how === 'map') && place.precision !== 'rough'
                      ? 'Found on the map'
                      : draft.location && !draft.areaKnown
                        ? 'Rough — ask for their Maps pin'
                        : undefined
                }
                noteTone={place && place.precision !== 'rough' ? 'quiet' : 'warn'}
              />
              <Fact k="When" v={`${dayText(draft.day, today)} · ${timingText(draft)}`} warn={!draft.day} />
              <Fact k="Package" v={draft.jobType ? JOB_TYPE_LABELS[draft.jobType] : 'Premium (assumed)'} />
              <Fact k="Car" v={draft.vehicle ?? 'Not said'} warn={!draft.vehicle} />
              <Fact k="Customer" v={[draft.customerName, draft.phone].filter(Boolean).join(' · ') || 'Not said'} />
              <Fact k="Found us via" v={source ?? 'Not said'} />
            </dl>
            {(draft.atDealer || draft.notes.length > 0 || draft.missing.length > 0) && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border pt-3 text-[12.5px]">
                {draft.atDealer && <span className="rounded-full bg-subtle px-2.5 py-1 text-text-secondary">At a dealership — the time can usually flex</span>}
                {draft.notes.map((n) => (
                  <span key={n} className="rounded-full bg-subtle px-2.5 py-1 text-text-secondary">
                    {n}
                  </span>
                ))}
                {draft.missing.length > 0 && <span className="ml-1 font-semibold text-attention">Ask them:</span>}
                {draft.missing.map((m) => (
                  <span key={m} className="rounded-full bg-attention-muted px-2.5 py-1 font-medium text-text-primary">
                    {m}
                  </span>
                ))}
              </div>
            )}
          </section>

          <div className="grid gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
            {/* The time to offer: the engine's answer, the AI's view on top of it */}
            <section className="min-w-0 rounded-xl border border-border bg-card p-4">
              <p className="text-[13px] font-semibold text-text-primary">Time to offer</p>
              {advising && !advice ? (
                <p className="mt-2 flex items-center gap-2 text-[12.5px] text-text-secondary">
                  <Loader2 size={13} className="animate-spin" /> AI is weighing the options against what they asked…
                </p>
              ) : advice ? (
                <div className="mt-2 rounded-lg bg-accent/[0.07] px-3 py-2.5">
                  <p className="flex items-start gap-2 text-[13px] font-semibold leading-snug text-text-primary">
                    <Sparkles size={14} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                    {advice.headline}
                  </p>
                  {advice.flags.length > 0 && (
                    <p className="mt-1.5 flex flex-wrap gap-1.5 pl-[22px]">
                      {advice.flags.map((f) => (
                        <span key={f} className="inline-flex items-center gap-1 rounded-full bg-attention-muted px-2 py-0.5 text-[11.5px] font-medium text-text-primary">
                          <AlertTriangle size={11} className="text-attention" aria-hidden /> {f}
                        </span>
                      ))}
                    </p>
                  )}
                  {advice.reasons.length > 0 && <p className="mt-1.5 pl-[22px] text-[12px] leading-snug text-text-secondary">{advice.reasons.join(' · ')}</p>}
                  {/* The AI only ever picks a time the engine cleared; when it isn't the engine's first choice, offer it too. */}
                  {picked && !(rec && picked.date === rec.date && picked.slot === rec.slot) && (
                    <button type="button" onClick={() => book(picked)} className="ml-[22px] mt-2 inline-flex items-center gap-1 text-[12.5px] font-semibold text-chart-1 hover:underline">
                      Book the AI’s pick · {picked.label} <ArrowRight size={13} />
                    </button>
                  )}
                </div>
              ) : (
                adviseError && <p className="mt-2 text-[12.5px] font-medium text-fail">{adviseError}</p>
              )}
              <div className="mt-3">
                {result ? (
                  <AvailabilityAnswer result={result} today={today} onPick={(o: OptionView) => book(o)} />
                ) : (
                  <p className="text-[13px] text-text-secondary">Couldn’t check the schedule — use Quick availability below.</p>
                )}
              </div>
            </section>

            {/* The reply */}
            <section className="flex min-w-0 flex-col rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[13px] font-semibold text-text-primary">
                  Reply to the customer {advice?.by === 'rules' && <span className="font-normal text-text-secondary">· template (AI unavailable)</span>}
                </p>
                <div className="flex gap-2">
                  <button type="button" onClick={copy} disabled={!reply} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-[12.5px] font-semibold text-text-primary hover:bg-subtle disabled:opacity-50">
                    <Copy size={13} /> {copied ? 'Copied' : 'Copy'}
                  </button>
                  {wa && reply && (
                    <a href={wa} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#25D366] px-3 text-[12.5px] font-semibold text-white hover:brightness-95">
                      <MessageCircle size={13} /> WhatsApp
                    </a>
                  )}
                </div>
              </div>
              {reply ? (
                <textarea
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  rows={6}
                  dir={draft.language === 'ar' ? 'rtl' : 'ltr'}
                  className="mt-2 w-full flex-1 resize-y rounded-lg border border-border bg-subtle/40 px-3 py-2 text-[13.5px] leading-relaxed text-text-primary focus:border-chart-1 focus:outline-none"
                />
              ) : advising ? (
                <p className="mt-2 flex items-center gap-2 text-[13px] text-text-secondary">
                  <Loader2 size={14} className="animate-spin" /> Drafting…
                </p>
              ) : (
                <p className="mt-2 text-[13px] text-text-secondary">No reply drafted — pick a time and write your own.</p>
              )}
              <p className="mt-2 text-[11.5px] text-text-secondary">Only times the schedule cleared are offered. Nothing is held until you send the payment link.</p>
            </section>
          </div>
        </div>
      )}
    </div>
  )
}

function Fact({ k, v, warn, note, noteTone = 'warn' }: { k: string; v: string; warn?: boolean; note?: string; noteTone?: 'warn' | 'quiet' }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11.5px] text-text-secondary">{k}</dt>
      <dd className={cn('truncate font-semibold', warn ? 'text-attention' : 'text-text-primary')} title={v}>
        {v}
      </dd>
      {note && <dd className={cn('text-[11px]', noteTone === 'warn' ? 'text-attention' : 'text-text-secondary')}>{note}</dd>}
    </div>
  )
}
