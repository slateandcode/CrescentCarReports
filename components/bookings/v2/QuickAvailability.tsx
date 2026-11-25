'use client'

import { useEffect, useState, useTransition } from 'react'
import { ChevronDown, Loader2, MessageSquareText, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { DatePicker, shiftDay } from '@/components/ui/DatePicker'
import { checkAvailability } from '@/app/(app)/bookings/actions'
import type { AvailabilityView, OptionView } from '@/lib/bookings-data'
import { BOOKABLE_TIMES, JOB_MINUTES, JOB_TYPE_LABELS, hmToMinutes, type BookingJobType, type TimingMode } from '@/lib/booking-types'
import type { ResolvedPlace } from '@/lib/place-types'
import { useBookingsCreated, useFinishBooking } from './FinishBooking'
import { AvailabilityLogic } from './LogicExplainers'
import { PlaceInput } from './PlaceInput'
import { PlaceLine } from './PlaceLine'
import { dayWord, slotLabel } from './bits'
import { LOGIC_BTN } from './v591Styles'

/** Standard / Premium / Alpha as in v591, plus Cash & Cars (B2B, billed like Alpha — added after v591). */
const JOBS: BookingJobType[] = ['standard', 'premium', 'alpha', 'cashandcars']
type Day = 'today' | 'tomorrow' | 'pick'
const TIMINGS: { value: TimingMode; label: string }[] = [
  { value: 'asap', label: 'ASAP' },
  { value: 'exact', label: 'Exact time' },
  { value: 'window', label: 'Time window' },
  { value: 'any', label: 'Any time' },
]
const BUTTON: Record<TimingMode, string> = { exact: 'Check availability', asap: 'Find earliest', window: 'Find best slot', any: 'Recommend slot' }
const IDLE: Record<TimingMode, string> = {
  exact: 'Enter a location, choose when the customer can do it, then check.',
  asap: 'ASAP today. Enter a location, then check.',
  window: 'Enter a location and the customer’s window, then find the best slot.',
  any: 'Enter a location — the system recommends the cleanest slot of the day.',
}

/** A lead handed over from Marketing → Daily inquiries ("Create booking"). */
export interface EnquiryLead {
  phone: string
  sourceKey: string | null
  sourceLabel: string | null
}

// v591's Quick availability, in the app's tokens (globals.css --bk-*). Its smallest type is lifted to stay readable on a phone.
const LABEL = 'block text-[10.5px] font-extrabold uppercase leading-none tracking-[0.07em] text-[var(--bk-label)]'
const SEG = 'inline-flex min-h-[39px] items-center justify-center whitespace-nowrap rounded-[9px] border px-3 text-[12.5px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-45'
const SEG_OFF = 'border-[var(--bk-field-border)] bg-card text-[var(--bk-seg-text)] hover:bg-subtle'
const FIELD = 'h-[39px] rounded-[9px] border border-[var(--bk-field-border)] bg-card px-2.5 text-[13px] font-bold text-text-primary focus:outline-none focus-visible:border-chart-1'
const GOLD = 'inline-flex min-h-[39px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] border border-[var(--bk-gold)] bg-[var(--bk-gold)] px-3.5 text-[12.5px] font-semibold text-[#171717] transition hover:brightness-95 disabled:opacity-60'

const at = (date: string, slot: string, today: string) => `${dayWord(date, today)} · ${slotLabel(slot)}`
/** "2:00" (no AM/PM — the select beside it carries that). */
const clock = (slot: string) => slotLabel(slot).replace(/\s?[AP]M$/, '')
const half = (slot: string) => (hmToMinutes(slot) >= 12 * 60 ? 'PM' : 'AM')

/** An option's effect on customers waiting to pay (v591 "soft-hold impact"). */
function impact(o: OptionView): { text: string; tone: 'clean' | 'fpw' | 'moves' } {
  if (!o.soft.length) return { text: 'No soft-hold impact', tone: 'clean' }
  const competing = o.soft.filter((s) => !s.movesTo)
  const names = (l: typeof o.soft) => l.map((s) => s.customer.split(' ')[0]).join(', ')
  return competing.length ? { text: `First Paid Wins with ${names(competing)}`, tone: 'fpw' } : { text: `Moves ${names(o.soft)}`, tone: 'moves' }
}

/** A time field the v591 way: "2:00" + an AM/PM select, over the bookable quarter hours. */
function TimeField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const ap = half(value)
  const inHalf = BOOKABLE_TIMES.filter((t) => half(t) === ap)
  const switchTo = (next: 'AM' | 'PM') => {
    if (next === ap) return
    const shifted = hmToMinutes(value) + (next === 'PM' ? 12 * 60 : -12 * 60)
    const pool = BOOKABLE_TIMES.filter((t) => half(t) === next)
    if (!pool.length) return
    const best = pool.reduce((a, t) => (Math.abs(hmToMinutes(t) - shifted) < Math.abs(hmToMinutes(a) - shifted) ? t : a), pool[0])
    onChange(best)
  }
  return (
    <span className="grid grid-cols-[minmax(0,1fr)_78px] gap-1.5">
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={FIELD}>
        {inHalf.map((t) => (
          <option key={t} value={t}>
            {clock(t)}
          </option>
        ))}
      </select>
      <select value={ap} onChange={(e) => switchTo(e.target.value as 'AM' | 'PM')} aria-label={`${label} AM or PM`} className={FIELD}>
        <option value="AM" disabled={!BOOKABLE_TIMES.some((t) => half(t) === 'AM')}>
          AM
        </option>
        <option value="PM">PM</option>
      </select>
    </span>
  )
}

/**
 * Quick availability — the client's v591 card, 1:1: location and job type;
 * date, customer timing, the time and the check; then the engine's answer —
 * "exact time not available" with the closest feasible times, or the
 * recommended slot with its inspector, who else could go, why, and Compare
 * inspectors. Every choice opens Finish booking prefilled with that inspector.
 */
export function QuickAvailability({ today, lead: initialLead = null }: { today: string; lead?: EnquiryLead | null }) {
  const openFinish = useFinishBooking()
  const [lead, setLead] = useState<EnquiryLead | null>(initialLead)
  const created = useBookingsCreated()
  const [clearedAt, setClearedAt] = useState(created)
  const justBooked = created > 0 && clearedAt !== created
  const [where, setWhere] = useState('')
  const [job, setJob] = useState<BookingJobType>('premium')
  const [day, setDay] = useState<Day>('today')
  const [picked, setPicked] = useState(shiftDay(today, 2))
  const [timing, setTiming] = useState<TimingMode>('exact')
  const [time, setTime] = useState('14:00')
  const [from, setFrom] = useState('13:00')
  const [to, setTo] = useState('16:00')
  const [result, setResult] = useState<AvailabilityView | null>(null)
  const [place, setPlace] = useState<ResolvedPlace | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  // ASAP always checks today (the client's brief).
  const date = timing === 'asap' ? today : day === 'today' ? today : day === 'tomorrow' ? shiftDay(today, 1) : picked
  // A stale answer must never be offered to the next customer: any change to the question clears it.
  const asked = `${where}|${job}|${date}|${timing}|${time}|${from}|${to}`
  const [answeredFor, setAnsweredFor] = useState<string | null>(null)
  const stale = answeredFor !== null && answeredFor !== asked
  useEffect(() => {
    if (!stale && !justBooked) return
    const t = setTimeout(() => {
      setResult(null)
      setPlace(null)
      setError(null)
      setAnsweredFor(null)
      if (justBooked) {
        setLead(null)
        setWhere('')
      }
    }, 0)
    return () => clearTimeout(t)
  }, [stale, justBooked])

  const run = () =>
    start(async () => {
      setError(null)
      if (!where.trim()) {
        setResult(null)
        return setError('Enter the inspection location first — travel decides who can go.')
      }
      const r = await checkAvailability({ date, address: where, jobType: job, timing, time, from, to, resolve: true }).catch(() => ({
        ok: false as const,
        error: 'Could not reach the server — try again.',
        result: undefined,
        place: null,
      }))
      setAnsweredFor(asked)
      setClearedAt(created)
      setPlace(r.place ?? null)
      if (!r.ok || !r.result) {
        setResult(null)
        setError(r.error ?? 'Could not check availability.')
        return
      }
      setResult(r.result)
    })

  const fromLead = lead ? { customer_phone: lead.phone, sourceKey: lead.sourceKey ?? undefined } : {}
  // The inspector shown with the time is the one booked (v591 pinning) — Finish booking rechecks only them.
  const book = (o: OptionView) =>
    openFinish({ date: o.date, slot: o.slot, address: place?.label ?? where, emirate: place?.emirate, place, jobType: job, timing, inspector: { id: o.inspectorId, name: o.inspector }, ...fromLead })

  const seg = (on: boolean, tone: 'ink' | 'teal' | 'gold') =>
    cn(
      SEG,
      !on && SEG_OFF,
      on && tone === 'ink' && 'border-[var(--bk-ink)] bg-[var(--bk-ink)] text-[var(--bk-ink-text)] shadow-[0_1px_0_rgba(0,0,0,0.08)]',
      on && tone === 'teal' && 'border-[var(--bk-teal)] bg-[var(--bk-teal)] text-[var(--bk-teal-text)] shadow-[0_1px_0_rgba(0,0,0,0.08)]',
      on && tone === 'gold' && 'border-[var(--bk-gold-border)] bg-[var(--bk-gold)] text-[#171717] shadow-[0_1px_0_rgba(0,0,0,0.08)]',
    )

  return (
    <section
      id="check"
      className="scroll-mt-32 rounded-xl border border-[var(--bk-card-border)] bg-card px-[18px] pb-3.5 pt-[17px] shadow-[0_6px_24px_rgba(18,48,39,0.04)]"
    >
      {lead && (
        <div className="-mx-[18px] -mt-[17px] mb-4 flex items-center gap-3 rounded-t-xl border-b border-[var(--bk-rule)] bg-chart-2/10 px-[18px] py-2.5">
          <MessageSquareText size={15} className="shrink-0 text-chart-2" />
          <p className="min-w-0 flex-1 text-[12.5px] text-text-secondary">
            <span className="font-semibold text-text-primary">From an inquiry</span> · {lead.phone}
            {lead.sourceLabel && <> · {lead.sourceLabel}</>} — check their time, then finish the booking with these details filled in.
          </p>
          <button type="button" onClick={() => openFinish({ jobType: job, ...fromLead })} className="hidden shrink-0 text-[12px] font-semibold text-accent hover:underline sm:inline">
            Skip the check
          </button>
          <button type="button" onClick={() => setLead(null)} aria-label="Clear the inquiry" className="shrink-0 rounded-md p-1 text-text-muted hover:bg-subtle hover:text-text-primary">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Heading: the title, its eyebrow and line; the logic button in the corner. */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-[22px] font-bold leading-[22px] tracking-[-0.025em] text-text-primary">Quick availability</h2>
          <p className="mt-1.5 text-[10px] font-black uppercase tracking-[0.13em] text-[var(--bk-eyebrow)]">Close the enquiry</p>
          <p className="mt-1 text-[12px] text-[var(--bk-faint)]">Find the best slot and inspector in seconds.</p>
        </div>
        <AvailabilityLogic label="View availability + dispatch logic" className={LOGIC_BTN} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          run()
        }}
        className="mt-3.5"
      >
        {/* Where + what. */}
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <label className="block min-w-0">
            <span className={LABEL}>Inspection location</span>
            <PlaceInput
              value={where}
              onChange={setWhere}
              hint={!(place && !stale)}
              placeholder="Dubai, Sharjah, Ajman, Souq Al Haraj…"
              className="mt-[7px]"
              boxClassName="h-[43px] rounded-[10px] border border-[var(--bk-field-border)] bg-card px-[13px] text-[13.5px]"
            />
            {place && !stale && <PlaceLine place={place} className="mt-1.5" />}
          </label>
          <div className="min-w-0">
            <span className={LABEL}>Job type</span>
            <div role="radiogroup" aria-label="Job type" className="mt-[7px] grid grid-cols-2 gap-[5px] sm:grid-cols-4">
              {JOBS.map((j) => {
                const on = job === j
                return (
                  <button
                    key={j}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setJob(j)}
                    className={cn(seg(on, 'ink'), 'min-h-[43px] flex-col gap-px px-2 leading-tight')}
                  >
                    {JOB_TYPE_LABELS[j]}
                    <small className={cn('text-[10px] font-bold', on ? 'text-[var(--bk-ink-sub)]' : 'text-[var(--bk-seg-sub)]')}>{JOB_MINUTES[j]} min</small>
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* When: date · customer timing · the time · the check (v591's one row; the window gets its own row). */}
        <div
          className={cn(
            'mt-3.5 grid gap-3 border-t border-[var(--bk-rule)] pt-[13px]',
            timing === 'window' ? 'lg:grid-cols-[auto_minmax(0,1fr)]' : 'lg:grid-cols-[auto_auto_minmax(170px,1fr)_minmax(150px,auto)] lg:items-end',
          )}
        >
          <div className="min-w-0">
            <span className={LABEL}>Date</span>
            <div className="mt-[7px] flex flex-wrap items-center gap-[5px]">
              {(
                [
                  ['today', 'Today'],
                  ['tomorrow', 'Tomorrow'],
                  ['pick', 'Pick date'],
                ] as const
              ).map(([v, l]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={(timing === 'asap' ? 'today' : day) === v}
                  disabled={timing === 'asap' && v !== 'today'}
                  onClick={() => setDay(v)}
                  className={seg((timing === 'asap' ? 'today' : day) === v, 'teal')}
                >
                  {l}
                </button>
              ))}
              {day === 'pick' && timing !== 'asap' && <DatePicker value={picked} onChange={setPicked} min={today} label="Inspection date" className="w-[170px]" buttonClassName="min-h-[39px] rounded-[9px]" />}
            </div>
          </div>

          <div className="min-w-0">
            <span className={LABEL}>Customer timing</span>
            <div className="mt-[7px] flex gap-[5px] overflow-x-auto scrollbar-hide">
              {TIMINGS.map((t) => (
                <button key={t.value} type="button" aria-pressed={timing === t.value} onClick={() => setTiming(t.value)} className={cn(seg(timing === t.value, 'gold'), 'shrink-0')}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {timing === 'window' ? (
            <div className="min-w-0 lg:col-span-2">
              <span className={LABEL}>Customer window</span>
              <div className="mt-[7px] grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_24px_minmax(0,1fr)]">
                <span className="block">
                  <small className="mb-1 block text-[10.5px] font-black tracking-[0.08em] text-[var(--bk-faint)]">FROM</small>
                  <TimeField value={from} onChange={setFrom} label="Window from" />
                </span>
                <span aria-hidden className="hidden h-[39px] items-center justify-center text-[12px] font-black text-[var(--bk-arrow)] sm:flex">
                  →
                </span>
                <span className="block">
                  <small className="mb-1 block text-[10.5px] font-black tracking-[0.08em] text-[var(--bk-faint)]">TO</small>
                  <TimeField value={to} onChange={setTo} label="Window to" />
                </span>
              </div>
              <div className="mt-3 flex justify-end">
                <button type="submit" disabled={pending} className={cn(GOLD, 'w-full sm:w-[220px] sm:justify-start')}>
                  {pending && <Loader2 size={14} className="animate-spin" />}
                  {BUTTON.window}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="min-w-0">
                <span className={LABEL}>{timing === 'exact' ? 'Requested time' : 'Time'}</span>
                <div className="mt-[7px]">
                  {timing === 'exact' ? (
                    <TimeField value={time} onChange={setTime} label="Requested time" />
                  ) : (
                    <span className="flex h-[39px] items-center rounded-[9px] border border-dashed border-[var(--bk-field-border)] bg-subtle/50 px-3 text-[11.5px] font-bold text-[var(--bk-faint)]">
                      {timing === 'asap' ? 'Earliest realistic arrival' : 'System chooses best slot'}
                    </span>
                  )}
                </div>
              </div>
              <button type="submit" disabled={pending} className={cn(GOLD, 'w-full justify-start')}>
                {pending && <Loader2 size={14} className="animate-spin" />}
                {BUTTON[timing]}
              </button>
            </>
          )}
        </div>
      </form>

      {/* The answer (or the hint) under a rule. */}
      <div className="mt-3.5 border-t border-[var(--bk-rule)] pt-2.5">
        {stale || (!result && !error) ? (
          justBooked ? (
            <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-[var(--bk-faint)]">
              <span className="text-[10.5px] font-black uppercase tracking-[0.08em] text-chart-positive">Booking created</span>
              Quick availability cleared — check the next customer.
              <button type="button" onClick={() => setClearedAt(created)} className="font-semibold text-text-secondary hover:text-text-primary">
                Dismiss
              </button>
            </p>
          ) : (
            <p className="text-[12px] text-[var(--bk-faint)]">{IDLE[timing]}</p>
          )
        ) : error ? (
          <p className="text-[12.5px] font-semibold text-fail">{error}</p>
        ) : (
          <QuickResult result={result!} today={today} where={place?.label ?? where} job={job} timing={timing} asked={time} onPick={book} />
        )}
      </div>
    </section>
  )
}

/** v591's answer: either "exact time not available" + the closest feasible times, or the recommended slot panel. */
function QuickResult({
  result,
  today,
  where,
  job,
  timing,
  asked,
  onPick,
}: {
  result: AvailabilityView
  today: string
  where: string
  job: BookingJobType
  timing: TimingMode
  asked: string
  onPick: (o: OptionView) => void
}) {
  const rec = result.recommended
  if (!rec) {
    const req = result.requested
    const askedMin = hmToMinutes(asked)
    return (
      <div role="status" className="max-w-full">
        <p className="text-[10px] font-black uppercase tracking-[0.08em] text-[var(--bk-eyebrow)]">{timing === 'exact' ? 'Exact time not available' : 'Nothing available'}</p>
        <p className="mt-0.5 text-[13px] font-bold text-text-primary">{timing === 'exact' ? `${slotLabel(asked)} cannot be promised` : result.note}</p>
        {(req?.whyNot.length ?? 0) > 0 && <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--bk-meta)]">{req!.whyNot.join(' ')}</p>}
        {timing === 'exact' && result.note && !req?.whyNot.length && <p className="mt-0.5 text-[11.5px] text-[var(--bk-meta)]">{result.note}</p>}
        {result.alternatives.length > 0 && (
          <>
            <p className="mt-2.5 text-[10px] font-black uppercase tracking-[0.07em] text-[var(--bk-step-label)]">Closest feasible times</p>
            <div className="mt-1.5 grid max-w-[540px] grid-cols-2 gap-1.5 sm:grid-cols-3">
              {result.alternatives.map((a, i) => {
                const fx = impact(a)
                const tag = i === 0 ? 'Closest' : a.date !== today && a.date > (result.requested?.date ?? today) ? 'Another day' : hmToMinutes(a.slot) < askedMin ? 'Earlier' : 'Later'
                return (
                  <button
                    key={`${a.date}-${a.slot}-${a.inspectorId}`}
                    type="button"
                    onClick={() => onPick(a)}
                    title={`Book ${at(a.date, a.slot, today)} with ${a.inspector}`}
                    className="rounded-lg border border-[var(--bk-rec-border)] bg-[var(--bk-rec-bg)] px-2.5 py-2 text-left transition hover:brightness-[0.98]"
                  >
                    <span className="block text-[9.5px] font-black uppercase tracking-[0.07em] text-[var(--bk-chip-text)]">{tag}</span>
                    <b className="mt-0.5 block text-[13px] font-bold text-text-primary tabular-nums">{at(a.date, a.slot, today)}</b>
                    <em className="block text-[11px] not-italic text-[var(--bk-rec-sub)]">{a.inspector} can cover</em>
                    <span
                      className={cn(
                        'mt-1.5 block rounded-md border px-1.5 py-1 text-[10.5px] font-bold leading-tight',
                        fx.tone === 'clean' && 'border-[var(--bk-chip-border)] bg-card text-[var(--bk-chip-text)]',
                        fx.tone === 'fpw' && 'border-chart-7/40 bg-chart-7/10 text-text-primary',
                        fx.tone === 'moves' && 'border-[var(--bk-chip-border)] bg-card text-text-secondary',
                      )}
                    >
                      {fx.tone === 'clean' ? '✓ ' : ''}
                      {fx.text}
                    </span>
                  </button>
                )
              })}
            </div>
          </>
        )}
      </div>
    )
  }
  return <Recommended result={result} rec={rec} today={today} where={where} job={job} onPick={onPick} />
}

function Recommended({ result, rec, today, where, job, onPick }: { result: AvailabilityView; rec: OptionView; today: string; where: string; job: BookingJobType; onPick: (o: OptionView) => void }) {
  const [compare, setCompare] = useState(false)
  const [reasons, setReasons] = useState(false)
  const also = rec.compare.filter((r) => r.feasible && !r.best)
  const waiting = rec.soft.filter((s) => !s.movesTo)
  const moved = rec.soft.filter((s) => s.movesTo)
  const pickAs = (row: { id: string; name: string }) => onPick({ ...rec, inspectorId: row.id, inspector: row.name.replace(/ \(trainee\)$/, '') })
  const area = where.split(',')[0]?.trim() || where

  return (
    <article role="status" className="grid gap-[18px] rounded-[14px] border border-[var(--bk-rec-border)] bg-[var(--bk-rec-bg)] px-4 py-4 sm:px-5 sm:py-[18px] lg:grid-cols-[minmax(0,1fr)_180px]">
      <div className="min-w-0">
        <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--bk-rec-sub)]">Recommended</p>
        <p className="text-[18px] font-bold leading-tight text-[var(--bk-rec-text)] tabular-nums">{at(rec.date, rec.slot, today)}</p>
        <p className="text-[11.5px] text-[var(--bk-rec-sub)]">
          {area} · {JOB_TYPE_LABELS[job]} · {JOB_MINUTES[job]} min
        </p>

        {/* The inspector panel: who, who else, why, the comparison. */}
        <div className="mt-3 overflow-hidden rounded-2xl border border-[var(--bk-chip-border)] bg-card shadow-[0_3px_10px_rgba(44,64,53,0.05)]">
          <div className="grid gap-4 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_210px] sm:gap-[22px] sm:px-[19px]">
            <div className="min-w-0">
              <p className="text-[10.5px] font-black uppercase tracking-[0.08em] text-[var(--bk-rec-sub)]">Recommended inspector</p>
              <p className="mt-1 flex flex-wrap items-baseline gap-x-3">
                <b className="text-[19px] font-bold text-[var(--bk-teal-ink)]">{rec.inspector}</b>
                <span className="text-[13px] text-[var(--bk-rec-sub)]">Best operational fit for this slot</span>
              </p>
            </div>
            <div className="min-w-0 sm:border-l sm:border-[var(--bk-chip-border)] sm:pl-[22px]">
              <p className="text-[10.5px] font-black uppercase tracking-[0.08em] text-[var(--bk-rec-sub)]">Also feasible</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {also.length ? (
                  also.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => pickAs(r)}
                      title={`Book ${at(rec.date, rec.slot, today)} with ${r.name}`}
                      className="rounded-full bg-[var(--bk-chip-bg)] px-[11px] py-[7px] text-[12px] font-extrabold text-[var(--bk-chip-text)] hover:brightness-95"
                    >
                      {r.name}
                    </button>
                  ))
                ) : (
                  <span className="rounded-full bg-[var(--bk-chip-bg)] px-[11px] py-[7px] text-[12px] font-extrabold text-[var(--bk-chip-text)]">None</span>
                )}
              </div>
            </div>
          </div>

          {rec.why.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5 border-t border-[var(--bk-chip-border)] bg-[var(--bk-panel-row)] px-4 py-[13px] sm:px-[19px]">
              <small className="text-[10.5px] font-black uppercase tracking-[0.08em] text-[var(--bk-rec-sub)]">Why this inspector</small>
              <span className="flex flex-wrap gap-2">
                {rec.why.map((w) => (
                  <span key={w} className="rounded-[9px] border border-[var(--bk-chip-border)] bg-card px-2.5 py-[7px] text-[12px] text-[var(--bk-chip-text)]">
                    {w}
                  </span>
                ))}
              </span>
            </div>
          )}

          {/* v591 payment conflict: customers already waiting to pay for this time. */}
          {waiting.length > 0 && (
            <div className="border-t border-[var(--bk-chip-border)] bg-chart-7/[0.06] px-4 py-3 sm:px-[19px]">
              <p className="text-[10.5px] font-black uppercase tracking-[0.07em] text-text-primary">Payment conflict · First Paid Wins if sold</p>
              <p className="mt-1 text-[12.5px] leading-snug text-text-secondary">
                <span className="font-semibold text-text-primary">{waiting.map((s) => s.customer).join(', ')}</span> {waiting.length === 1 ? 'is' : 'are'} already waiting to pay for {rec.inspector} at this time. You can still offer it — the first successful payment gets the slot.
              </p>
            </div>
          )}
          {moved.map((s) => (
            <p key={s.customer} className="border-t border-[var(--bk-chip-border)] px-4 py-2.5 text-[12px] text-text-secondary sm:px-[19px]">
              {s.customer} is waiting to pay for this time too — their request moves to {s.movesTo}, so nobody competes.
            </p>
          ))}

          <div className="border-t border-[var(--bk-chip-border)]">
            <button type="button" onClick={() => setCompare((c) => !c)} aria-expanded={compare} className="flex min-h-[46px] w-full items-center gap-[7px] px-4 text-left sm:px-[18px]">
              <span className="rounded-full bg-[var(--bk-chip-bg)] px-[9px] py-1 text-[11px] font-extrabold text-[var(--bk-chip-text)]">Compare inspectors</span>
              <span className="rounded-full bg-[var(--bk-chip-bg)] px-[9px] py-1 text-[11px] font-extrabold text-[var(--bk-chip-text)] tabular-nums">{rec.compare.length}</span>
              <ChevronDown size={14} className={cn('ml-auto text-[var(--bk-rec-sub)] transition-transform', compare && 'rotate-180')} />
            </button>
            {compare && (
              <div className="overflow-x-auto border-t border-[var(--bk-chip-border)] bg-[var(--bk-panel-row)]">
                <table className="w-full min-w-[620px] border-collapse text-[12px]">
                  <thead>
                    <tr className="bg-subtle/50 text-left text-[10.5px] font-black uppercase tracking-[0.05em] text-[var(--bk-rec-sub)]">
                      <th className="px-3.5 py-2.5">Inspector</th>
                      <th className="px-3.5 py-2.5">Route</th>
                      <th className="px-3.5 py-2.5">Waiting to pay</th>
                      <th className="px-3.5 py-2.5">Load</th>
                      <th className="px-3.5 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rec.compare.map((r) => (
                      <tr key={r.id} className={cn('border-t border-[var(--bk-chip-border)]', r.best ? 'bg-[var(--bk-rec-bg)]' : 'bg-card', !r.feasible && 'text-text-muted')}>
                        <td className={cn('px-3.5 py-2.5 font-semibold', r.best ? 'text-[var(--bk-teal-ink)]' : r.feasible ? 'text-text-primary' : '')}>{r.name}</td>
                        <td className="px-3.5 py-2.5 text-[var(--bk-meta)]">{r.route}</td>
                        <td className="px-3.5 py-2.5 text-[var(--bk-meta)]">{r.soft}</td>
                        <td className="px-3.5 py-2.5 text-[var(--bk-meta)]">{r.load}</td>
                        <td className="px-3.5 py-2.5">
                          <span className={cn('whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold', r.best ? 'bg-[var(--bk-teal)] text-[var(--bk-teal-text)]' : r.feasible ? 'bg-subtle text-text-secondary' : 'bg-fail-muted text-fail')}>
                            {r.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <p className="border-t border-[var(--bk-chip-border)] px-4 pb-[11px] pt-[9px] text-[11.5px] text-[var(--bk-rec-sub)] sm:px-[18px]">Rechecked when the booking is committed.</p>
        </div>

        {/* Slot reasoning: the engine's note, a better fit, and the other free times. */}
        <button type="button" onClick={() => setReasons((r) => !r)} aria-expanded={reasons} className="mt-2.5 inline-flex min-h-8 items-center gap-1 text-[11.5px] font-extrabold text-[var(--bk-rec-sub)]">
          Slot reasoning <ChevronDown size={12} className={cn('transition-transform', reasons && 'rotate-180')} />
        </button>
        {reasons && (
          <div className="mt-1 space-y-1.5 rounded-[7px] bg-[var(--bk-chip-bg)] px-2.5 py-2 text-[11.5px] leading-snug text-[var(--bk-chip-text)]">
            {result.note && <p>{result.note}</p>}
            {result.betterFit && (
              <button type="button" onClick={() => onPick(result.betterFit!.option)} className="block text-left font-semibold text-[var(--bk-teal-ink)] hover:underline">
                Better fit: {at(result.betterFit.option.date, result.betterFit.option.slot, today)} — {result.betterFit.note}
              </button>
            )}
            {result.laterChoice && (
              <button type="button" onClick={() => onPick(result.laterChoice!.option)} className="block text-left font-semibold text-[var(--bk-teal-ink)] hover:underline">
                Or {at(result.laterChoice.option.date, result.laterChoice.option.slot, today)} — {result.laterChoice.note}
              </button>
            )}
            {result.alternatives.length > 0 && (
              <p className="flex flex-wrap items-center gap-1.5">
                Also free:
                {result.alternatives.map((a) => (
                  <button key={`${a.date}-${a.slot}-${a.inspectorId}`} type="button" onClick={() => onPick(a)} className="rounded-full border border-[var(--bk-chip-border)] bg-card px-2 py-0.5 font-semibold text-text-primary hover:bg-subtle">
                    {at(a.date, a.slot, today)} · {a.inspector}
                  </button>
                ))}
              </p>
            )}
            {!result.note && !result.betterFit && !result.laterChoice && !result.alternatives.length && <p>The cleanest fit for the route and the day’s other jobs.</p>}
          </div>
        )}
      </div>

      <div className="lg:pt-[25px]">
        <button type="button" onClick={() => onPick(rec)} className={cn(GOLD, 'min-h-[43px] w-full rounded-[11px] px-3.5 text-[13px]')}>
          Book {slotLabel(rec.slot)} →
        </button>
      </div>
    </article>
  )
}
