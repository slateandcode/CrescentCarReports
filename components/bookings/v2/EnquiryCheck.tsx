'use client'

import { useEffect, useState, useTransition } from 'react'
import { Loader2, MessageSquareText, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { BTN_PRIMARY } from '@/components/business/PageHeader'
import { Segmented } from '@/components/marketing/Segmented'
import { DatePicker, shiftDay } from '@/components/ui/DatePicker'
import { checkAvailability } from '@/app/(app)/bookings/actions'
import type { AvailabilityView, OptionView } from '@/lib/bookings-data'
import { BOOKABLE_TIMES, JOB_MINUTES, JOB_TYPE_LABELS, type BookingJobType, type TimingMode } from '@/lib/booking-types'
import { useBookingsCreated, useFinishBooking } from './FinishBooking'
import { HowBookingWorks } from './ProtocolDialog'
import { AvailabilityLogic } from './LogicExplainers'
import { AvailabilityAnswer } from './AvailabilityAnswer'
import { AiInquiry } from './AiInquiry'
import type { InquiryDraft } from '@/lib/booking-ai-types'
import type { ResolvedPlace } from '@/lib/place-types'
import { slotLabel } from './bits'
import { PlaceLine } from './PlaceLine'
import { PlaceInput } from './PlaceInput'

const JOBS: BookingJobType[] = ['standard', 'premium', 'supercar', 'alpha', 'cashandcars']

type Day = 'today' | 'tomorrow' | 'pick'

/** The client's "customer timing" (v456): each mode is a different question, not just a different time. */
const TIMINGS: { value: TimingMode; label: string }[] = [
  { value: 'asap', label: 'ASAP' },
  { value: 'exact', label: 'Exact time' },
  { value: 'window', label: 'Time window' },
  { value: 'any', label: 'Any time' },
]

const TIMING_HINT: Record<TimingMode, string> = {
  exact: '',
  window: '',
  asap: 'First realistic arrival today',
  any: 'Plans the cleanest day — not just the earliest',
}

const FIELD = 'block text-[12px] font-medium text-text-secondary'
/** A lead handed over from Marketing → Daily inquiries ("Create booking"). */
export interface EnquiryLead {
  phone: string
  sourceKey: string | null
  sourceLabel: string | null
}

const SELECT =
  'h-9 rounded-lg border border-border bg-card px-2.5 text-[13.5px] font-semibold text-text-primary focus:outline-none focus-visible:border-chart-1'

/**
 * Quick availability — "close the enquiry". Where · Job · Day · Customer
 * timing → the engine's answer: the time to offer, who'd go and why, the
 * closest alternatives, and Compare inspectors. Every choice opens Finish
 * booking prefilled. The client's 7-step booking workflow sits in the footer.
 */
export function EnquiryCheck({ today, lead: initialLead = null }: { today: string; lead?: EnquiryLead | null }) {
  const openFinish = useFinishBooking()
  const [lead, setLead] = useState<EnquiryLead | null>(initialLead)
  // After a booking is saved the answer belongs to that customer: clear it for the next one.
  const created = useBookingsCreated()
  const [clearedAt, setClearedAt] = useState(created)
  const justBooked = created > 0 && clearedAt !== created
  const [where, setWhere] = useState('')
  const [job, setJob] = useState<BookingJobType>('premium')
  const [day, setDay] = useState<Day>('today')
  const [picked, setPicked] = useState(shiftDay(today, 2))
  const [timing, setTiming] = useState<TimingMode>('exact')
  const [time, setTime] = useState('14:00')
  const [from, setFrom] = useState('10:00')
  const [to, setTo] = useState('14:00')
  const [result, setResult] = useState<AvailabilityView | null>(null)
  // Where the check understood the location to be (a Maps pin, a known area, or the AI).
  const [place, setPlace] = useState<ResolvedPlace | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  // ASAP always checks today, whatever day is selected (as in the client's brief).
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
      // A dropped connection must land as a message here, not throw into the page's error boundary.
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

  // The inquiry assistant's reading → this form, so the coordinator can adjust and re-check.
  const applyDraft = (d: InquiryDraft, p: ResolvedPlace | null) => {
    // A Maps link stays a link, so Check availability keeps the exact pin.
    if (p?.how === 'pin') setWhere(p.input)
    else if (d.location || d.area) setWhere(d.location ?? d.area ?? '')
    if (d.jobType) setJob(d.jobType)
    const tomorrow = shiftDay(today, 1)
    if (d.day === today || !d.day) setDay('today')
    else if (d.day === tomorrow) setDay('tomorrow')
    else {
      setDay('pick')
      setPicked(d.day)
    }
    setTiming(d.timing)
    if (d.time) setTime(d.time)
    if (d.from) setFrom(d.from)
    if (d.to) setTo(d.to)
    if (d.phone) setLead({ phone: d.phone, sourceKey: d.sourceKey, sourceLabel: null })
  }

  const fromLead = lead ? { customer_phone: lead.phone, sourceKey: lead.sourceKey ?? undefined } : {}
  // The inspector shown with the time is the one booked (v591 pinning) — Finish booking rechecks only them.
  const book = (o: OptionView) =>
    openFinish({ date: o.date, slot: o.slot, address: place?.label ?? where, emirate: place?.emirate, place, jobType: job, timing, inspector: { id: o.inspectorId, name: o.inspector }, ...fromLead })

  return (
    <section id="check" className="scroll-mt-32 overflow-hidden rounded-card-lg border border-border bg-card">
      {lead && (
        <div className="flex items-center gap-3 border-b border-border bg-chart-2/10 px-4 py-2.5 sm:px-5">
          <MessageSquareText size={15} className="shrink-0 text-chart-2" />
          <p className="min-w-0 flex-1 text-[13px] text-text-secondary">
            <span className="font-semibold text-text-primary">From an inquiry</span> · {lead.phone}
            {lead.sourceLabel && <> · {lead.sourceLabel}</>} — check their time, then finish the booking with these details filled in.
          </p>
          <button
            type="button"
            onClick={() => openFinish({ jobType: job, ...fromLead })}
            className="hidden shrink-0 text-[12.5px] font-semibold text-accent hover:underline sm:inline"
          >
            Skip the check
          </button>
          <button type="button" onClick={() => setLead(null)} aria-label="Clear the inquiry" className="shrink-0 rounded-md p-1 text-text-muted hover:bg-subtle hover:text-text-primary">
            <X size={14} />
          </button>
        </div>
      )}
      <AiInquiry today={today} onApply={applyDraft} />

      <div className="flex flex-wrap items-center justify-between gap-x-4 px-4 pt-2.5 sm:px-5">
        <h2 className="flex flex-wrap items-baseline gap-x-2.5 text-[15px] font-semibold text-text-primary">
          Quick availability
          <span className="text-[12.5px] font-normal text-text-secondary">Check their time first — take details once they agree.</span>
        </h2>
        <AvailabilityLogic />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          run()
        }}
        className="grid gap-3.5 px-4 pb-4 pt-2 sm:px-5 lg:grid-cols-[minmax(0,1.2fr)_auto] lg:gap-x-6"
      >
        <label className="block min-w-0">
          <span className={FIELD}>Inspection location</span>
          {/* Suggests known areas as you type and confirms a pasted Maps pin; once checked, the line under it says where it was placed. */}
          <PlaceInput value={where} onChange={setWhere} hint={!(place && !stale)} className="mt-1.5" />
          {place && !stale && <PlaceLine place={place} className="mt-1.5" />}
        </label>
        <div>
          <span className={FIELD}>Job type · {JOB_MINUTES[job]} min</span>
          <Segmented label="Job type" value={job} onChange={setJob} options={JOBS.map((j) => ({ value: j, label: JOB_TYPE_LABELS[j] }))} className="mt-1.5" />
        </div>

        <div className="flex flex-wrap items-end gap-x-6 gap-y-3.5 lg:col-span-2">
          <div>
            <span className={FIELD}>Day</span>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <Segmented
                label="Day"
                value={timing === 'asap' ? 'today' : day}
                onChange={(v) => {
                  setDay(v)
                  if (timing === 'asap') setTiming('any')
                }}
                options={[
                  { value: 'today' as const, label: 'Today' },
                  { value: 'tomorrow' as const, label: 'Tomorrow' },
                  { value: 'pick' as const, label: 'Pick date' },
                ]}
              />
              {day === 'pick' && timing !== 'asap' && <DatePicker value={picked} onChange={setPicked} min={today} label="Inspection date" className="w-[190px]" />}
            </div>
          </div>

          <div>
            <span className={FIELD}>Customer timing</span>
            <Segmented label="Customer timing" value={timing} onChange={setTiming} options={TIMINGS} className="mt-1.5" />
          </div>

          <div className="min-h-[36px]">
            {timing === 'exact' && (
              <select value={time} onChange={(e) => setTime(e.target.value)} aria-label="Requested time" className={SELECT}>
                {BOOKABLE_TIMES.map((t) => (
                  <option key={t} value={t}>
                    {slotLabel(t)}
                  </option>
                ))}
              </select>
            )}
            {timing === 'window' && (
              <span className="flex items-center gap-2 text-[13px] text-text-secondary">
                <select value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Window from" className={SELECT}>
                  {BOOKABLE_TIMES.map((t) => (
                    <option key={t} value={t}>
                      {slotLabel(t)}
                    </option>
                  ))}
                </select>
                to
                <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Window to" className={SELECT}>
                  {BOOKABLE_TIMES.map((t) => (
                    <option key={t} value={t}>
                      {slotLabel(t)}
                    </option>
                  ))}
                </select>
              </span>
            )}
            {TIMING_HINT[timing] && <p className="pt-2 text-[12.5px] text-text-secondary">{TIMING_HINT[timing]}</p>}
          </div>

          <button type="submit" disabled={pending} className={cn(BTN_PRIMARY, 'ml-auto justify-center px-6 py-2.5 text-[14px]')}>
            {pending && <Loader2 size={15} className="animate-spin" />}
            Check availability
          </button>
        </div>
      </form>

      {justBooked && !result && !error && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border bg-subtle px-4 py-3 sm:px-5">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-chart-positive">Booking created</span>
          <span className="text-[12.5px] text-text-secondary">Quick availability cleared — check the next customer.</span>
          <button type="button" onClick={() => setClearedAt(created)} className="ml-auto text-[12px] font-semibold text-text-secondary hover:text-text-primary">
            Dismiss
          </button>
        </div>
      )}
      {(result || error) && !stale && (
        <div className="border-t border-border bg-subtle px-4 py-3 sm:px-5">
          {error ? <p className="text-[13px] font-medium text-fail">{error}</p> : <AvailabilityAnswer result={result!} today={today} onPick={book} />}
        </div>
      )}

      <div className="border-t border-border px-4 py-1.5 sm:px-5">
        <HowBookingWorks steps />
      </div>
    </section>
  )
}
