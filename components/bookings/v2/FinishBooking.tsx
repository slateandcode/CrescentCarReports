'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, CircleAlert, Copy, Loader2, Plus, Star, X } from 'lucide-react'
import { WHOLE_AED_HINT, amountChars, cn, fullUaePhone, normalizePhoneForWa, wholeAed } from '@/lib/utils'
import { BTN_PRIMARY, BTN_SECONDARY } from '@/components/business/PageHeader'
import { checkAvailability, createManualBooking } from '@/app/(app)/bookings/actions'
import type { AvailabilityView } from '@/lib/bookings-data'
import { PACKAGES } from '@/lib/report-templates'
import { EMIRATES } from '@/lib/options'
import { guessEmirate } from '@/lib/dispatch'
import { pinOf, pointFor, type ResolvedPlace } from '@/lib/place-types'
import { LATEST_START_MIN, earliestStartMin } from '@/lib/travel'
import { PlaceLine } from './PlaceLine'
import {
  BOOKABLE_TIMES,
  DEFAULT_DEPOSIT_AED,
  DEPOSIT_PRESETS,
  JOB_MINUTES,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  SOURCE_OPTIONS,
  TRAVEL_FEE_AED,
  areaOf,
  hmToMinutes,
  isPendingMethod,
  isLongDistance,
  minutesToHm,
  paymentLink,
  type BookingJobType,
  type BookingPaymentMethod,
  type BookingSource,
  type SlotTime,
  type TimingMode,
} from '@/lib/booking-types'
import { WhyChips, aedText, dayWord, slotLabel, whenText } from './bits'
import { isB2B } from '@/lib/b2b-accounts'
import { mapsLinkIn } from '@/lib/maps-link'
import { PlaceInput } from './PlaceInput'

/**
 * Finish booking (Figma 101:3). One dialog for every way a booking is made
 * from the Bookings page: "New booking" (empty), an enquiry-check time pill,
 * or a lost time's "closest times" (prefilled with that customer). Saves
 * through createManualBooking (admin_create_booking_v2 RPC): online, deposit
 * and bank transfer stay Pending payment — reserving nothing — on the
 * inspector shown (v591: pinned, rechecked alone, never silently switched);
 * cash and invoice are confirmed and assigned straight away (v456).
 */

export interface FinishPrefill {
  date?: string
  slot?: SlotTime
  address?: string
  emirate?: string
  jobType?: BookingJobType
  customer_name?: string
  customer_phone?: string
  vehicle?: string
  total?: number
  source?: BookingSource | null
  /** A SOURCE_OPTIONS key — wins over `source` (a lead logged in Marketing). */
  sourceKey?: string
  method?: BookingPaymentMethod
  /** How the customer asked for the time (Quick Availability). */
  timing?: TimingMode
  /** Where Quick availability placed the location (a Maps pin is saved on the booking). */
  place?: ResolvedPlace | null
  /** The inspector picked in Quick availability (v591 pinning) — the save rechecks only them. */
  inspector?: { id: string; name: string } | null
}

/**
 * Does the address still describe the place Quick availability found? Small
 * edits ("Arjan, Building 5") keep it; typing a different place drops it.
 */
function stillDescribes(address: string, place: ResolvedPlace): boolean {
  const head = place.label.split(',')[0].replace(/^(near|map pin)\s*/i, '').trim().toLowerCase()
  return !head || address.toLowerCase().includes(head)
}

const Ctx = createContext<(p?: FinishPrefill) => void>(() => {})
export const useFinishBooking = () => useContext(Ctx)
/** How many bookings this page has created — Quick availability clears itself on each (v456). */
const CreatedCtx = createContext(0)
export const useBookingsCreated = () => useContext(CreatedCtx)

export function FinishBookingProvider({ today, openOnLoad = false, children }: { today: string; openOnLoad?: boolean; children: React.ReactNode }) {
  // ?new=1 (the old "Add a booking" link, for inspectors) opens an empty Finish booking straight away.
  const [prefill, setPrefill] = useState<FinishPrefill | null>(openOnLoad ? {} : null)
  const [key, setKey] = useState(0)
  const [created, setCreated] = useState(0)
  const open = useCallback((p?: FinishPrefill) => {
    setKey((k) => k + 1)
    setPrefill(p ?? {})
  }, [])
  return (
    <Ctx.Provider value={open}>
      <CreatedCtx.Provider value={created}>
        {children}
        {prefill && <FinishBookingDialog key={key} prefill={prefill} today={today} onClose={() => setPrefill(null)} onCreated={() => setCreated((n) => n + 1)} />}
      </CreatedCtx.Provider>
    </Ctx.Provider>
  )
}

export function NewBookingButton({ label, className }: { label?: string; className?: string } = {}) {
  const open = useFinishBooking()
  return (
    <button type="button" onClick={() => open()} className={className ?? BTN_PRIMARY}>
      {!label && <Plus size={16} strokeWidth={2.5} />} {label ?? 'New booking'}
    </button>
  )
}

/** Stripe's smallest card payment in AED — the website's pay page refuses less (STRIPE_MIN_AED there). */
const CARD_MIN_AED = 2

const JOB_OPTIONS: { value: BookingJobType; label: string; price: number }[] = [
  { value: 'standard', label: 'Standard', price: PACKAGES.standard.price },
  { value: 'premium', label: 'Premium', price: PACKAGES.premium.price },
  { value: 'supercar', label: 'Supercar (2.5 h)', price: PACKAGES.supercar.price },
  { value: 'alpha', label: 'Alpha Worldwide (Premium)', price: PACKAGES.premium.price },
  { value: 'cashandcars', label: 'Cash & Cars (Premium)', price: PACKAGES.premium.price },
]

const METHOD_HINT: Record<BookingPaymentMethod, string> = {
  online: 'Card / Apple Pay link · pending until paid',
  bank_transfer: 'Pay by transfer · pending until received',
  cash: 'Admin override · collected on site',
  deposit: 'Deposit now, balance later',
  invoice: 'Bill the account later',
}

type Timing = 'attending' | 'flexible'
const TIMING_TEXT: Record<Timing, string> = {
  attending: 'Customer / seller attending',
  flexible: 'At a dealership · flexible',
}

/** "2022 Toyota Land Cruiser" → year / make / model. */
function parseVehicle(v: string): { year: string; make: string; model: string } | null {
  const yearMatch = v.match(/\b(19|20)\d{2}\b/)
  if (!yearMatch) return null
  const rest = v.replace(yearMatch[0], ' ').trim().split(/\s+/).filter(Boolean)
  if (!rest.length) return null
  return { year: yearMatch[0], make: rest[0], model: rest.slice(1).join(' ') || '–' }
}

/** Dubai's date and minute of the day right now (the phone's own timezone may differ). */
function dubaiNow(): { date: string; min: number } {
  const now = new Date()
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(now)
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now)
  return { date, min: hmToMinutes(hm) }
}

const nextDay = (date: string) => {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/** `key`: the time / job / place the answer is for — an answer for anything else isn't shown. */
type Check = { state: 'idle' | 'checking' } | { state: 'error'; error: string; key: string } | { state: 'done'; result: AvailabilityView; key: string }
type Done = {
  id: string
  method: BookingPaymentMethod
  /** Pending payment (card / deposit / transfer) rather than confirmed. */
  held: boolean
  /** Customers already waiting to pay for the same capacity — now First Paid Wins with this one. */
  fpwWith: string[]
  copied: boolean
  total: number
  deposit: number | null
  phone: string
  inspector: string | null
  /** What the customer is still asked for after paying. */
  missing: string[]
  /** The seller's number / Maps link typed here didn't save with the booking. */
  detailsLost: boolean
}

function FinishBookingDialog({ prefill, today, onClose, onCreated }: { prefill: FinishPrefill; today: string; onClose: () => void; onCreated: () => void }) {
  const router = useRouter()
  const [phone, setPhone] = useState(prefill.customer_phone ?? '')
  const [name, setName] = useState(prefill.customer_name ?? '')
  const [vehicle, setVehicle] = useState(prefill.vehicle ?? '')
  const [job, setJob] = useState<BookingJobType>(prefill.jobType ?? 'premium')
  const [address, setAddress] = useState(prefill.address ?? '')
  const [place, setPlace] = useState<ResolvedPlace | null>(prefill.place ?? null)
  const point = pointFor(place)
  const [emirate, setEmirate] = useState(prefill.emirate ?? (prefill.address ? guessEmirate(prefill.address) : 'Dubai'))
  const suggested = (JOB_OPTIONS.find((o) => o.value === job)?.price ?? 0) + (isLongDistance(emirate) ? TRAVEL_FEE_AED : 0)
  const [amount, setAmount] = useState(prefill.total != null ? String(prefill.total) : '')
  const [method, setMethod] = useState<BookingPaymentMethod>(prefill.method ?? (isB2B(prefill.jobType) ? 'invoice' : 'online'))
  const [deposit, setDeposit] = useState<string>(String(DEFAULT_DEPOSIT_AED))
  const [customDeposit, setCustomDeposit] = useState(false)
  const [date, setDate] = useState(prefill.date ?? today)
  const [slot, setSlot] = useState<SlotTime | ''>(prefill.slot ?? '')
  const [asapNote, setAsapNote] = useState<string | null>(null)
  const [sourceKey, setSourceKey] = useState<string>(
    isB2B(prefill.jobType) ? prefill.jobType : isB2B(prefill.source) ? prefill.source : (prefill.sourceKey ?? SOURCE_OPTIONS.find((o) => o.source === prefill.source)?.key ?? ''),
  )
  const [sourceDetail, setSourceDetail] = useState('')
  const sourceOpt = SOURCE_OPTIONS.find((o) => o.key === sourceKey) ?? null
  const [timing, setTiming] = useState<Timing>('attending')
  // Optional: what the customer already told us — with both, the payment page doesn't ask again.
  const [mapsLink, setMapsLink] = useState('')
  const [seller, setSeller] = useState('')
  const missing = [...(mapsLinkIn(mapsLink) || pinOf(place) ? [] : ['the Google Maps link']), ...(seller.trim() ? [] : ['the seller’s number'])]
  const [pinned, setPinned] = useState<{ id: string; name: string } | null>(prefill.inspector ?? null)
  const [check, setCheck] = useState<Check>({ state: 'idle' })
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [pending, start] = useTransition()
  const reqRef = useRef(0)

  const total = amount.trim() === '' ? suggested : wholeAed(amount)
  const depositAed = wholeAed(deposit)
  // Closing mid-save would leave a hold made with nobody looking — wait for the answer.
  const busy = pending && !done

  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [])
  useEffect(() => {
    if (busy) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [onClose, busy])

  const checkKey = `${date}|${slot}|${job}|${address || emirate}|${emirate}|${point.lat}|${point.lng}`
  const runCheck = useCallback(async () => {
    if (!slot || !date) return setCheck({ state: 'idle' })
    const id = ++reqRef.current
    setCheck({ state: 'checking' })
    const r = await checkAvailability({ date, time: slot, timing: 'exact', jobType: job, address: address || emirate, emirate, lat: point.lat, lng: point.lng }).catch(() => ({ ok: false as const, error: 'Could not reach the server to check — tap Recheck.', result: undefined }))
    if (id !== reqRef.current) return
    setCheck(r.ok && r.result ? { state: 'done', result: r.result, key: checkKey } : { state: 'error', error: r.error ?? 'Could not check.', key: checkKey })
  }, [date, slot, job, address, emirate, point.lat, point.lng, checkKey])

  // Live re-check whenever the time / job / place changes (debounced for typing).
  useEffect(() => {
    const t = setTimeout(runCheck, 450)
    return () => clearTimeout(t)
  }, [runCheck])

  function pickJob(v: BookingJobType) {
    // A B2B job (Alpha, Cash & Cars) is that account's: its source, billed by invoice.
    const wasAlpha = isB2B(job)
    setJob(v)
    if (isB2B(v)) {
      setSourceKey(v)
      if (isPendingMethod(method)) setMethod('invoice')
    } else {
      if (isB2B(sourceKey)) setSourceKey('')
      // Leaving B2B: its invoice billing goes back to the customer default (the card link).
      if (wasAlpha && method === 'invoice') setMethod(prefill.method && prefill.method !== 'invoice' ? prefill.method : 'online')
    }
  }

  // A B2B source is the job type (120 min, Khalid only, invoiced): keep the two in step,
  // so the live availability check runs on the same job the server will book.
  function pickSource(key: string) {
    const opt = SOURCE_OPTIONS.find((o) => o.key === key)
    if (isB2B(opt?.source)) return pickJob(opt.source)
    if (isB2B(job)) pickJob('premium')
    setSourceKey(key)
  }

  /**
   * ASAP: today (Dubai) at the next bookable quarter hour — the engine's own
   * grid (now + 1 min, rounded up to 15) and no earlier than the area's first
   * start (9:30 AM north, 10:00 AM Dubai). The live re-check below then says
   * whether someone can really be there, and offers the nearest times if not.
   */
  function asap() {
    const { date: d, min } = dubaiNow()
    const earliest = earliestStartMin(`${address || emirate}, ${emirate}`)
    const t = Math.max(earliest, Math.ceil((min + 1) / 15) * 15)
    if (t > LATEST_START_MIN) {
      setDate(nextDay(d))
      setSlot(minutesToHm(earliest) as SlotTime)
      setAsapNote('Nothing is bookable today any more — set to the first time tomorrow.')
      return
    }
    setDate(d)
    setSlot(minutesToHm(t) as SlotTime)
    setAsapNote(null)
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (pending) return
    setError(null)
    const ph = fullUaePhone(phone)
    if (normalizePhoneForWa(ph).length < 8) return setError('Enter the customer’s WhatsApp / phone number.')
    if (!name.trim()) return setError('Enter the customer’s name.')
    const v = parseVehicle(vehicle)
    if (!v) return setError('Write the vehicle as year, make and model — e.g. 2022 Toyota Land Cruiser.')
    if (!date) return setError('Pick a date.')
    if (!slot) return setError('Pick the requested time.')
    if (!address.trim()) return setError('Enter the inspection location.')
    if (mapsLink.trim() && !mapsLinkIn(mapsLink)) return setError('That isn’t a Google Maps link. In Google Maps tap Share, then Copy link — or leave it empty.')
    const sellerPh = fullUaePhone(seller)
    if (sellerPh && normalizePhoneForWa(sellerPh).length < 8) return setError('Check the seller’s number — it looks too short. You can also leave it empty.')
    if (!Number.isFinite(total)) return setError(`Check the final amount. ${WHOLE_AED_HINT}`)
    const dep = depositAed
    if (method === 'deposit' && deposit.trim() !== '' && !Number.isFinite(dep)) return setError(`Check the deposit. ${WHOLE_AED_HINT}`)
    if (method === 'deposit' && (!Number.isFinite(dep) || dep <= 0 || dep >= total)) return setError(`The deposit must be more than AED 0 and less than ${aedText(total)}.`)
    // Stripe takes no card payment under AED 2: a smaller link fails at "Pay" (Ronit's 1 AED test, 2026-11-28).
    if (method === 'online' && total > 0 && total < CARD_MIN_AED) return setError(`Card payment links start from AED ${CARD_MIN_AED} (Stripe’s minimum). Use bank transfer or cash for less.`)
    if (method === 'deposit' && dep < CARD_MIN_AED) return setError(`The deposit must be at least AED ${CARD_MIN_AED} — Stripe’s smallest card payment.`)
    if (sourceOpt?.detail && !sourceDetail.trim()) return setError(sourceOpt.detail)
    const held = isPendingMethod(method)
    const link = method === 'online' || method === 'deposit'
    // The inspector this dialog shows is the one the save rechecks — alone (v591: never a silent switch).
    const chosen = pinned ?? (shownCheck.state === 'done' && shownCheck.result.requested?.available && shownCheck.result.recommended ? { id: shownCheck.result.recommended.inspectorId, name: shownCheck.result.recommended.inspector } : null)

    start(async () => {
      const res = await createManualBooking({
        customer_name: name,
        customer_phone: ph,
        customer_email: '',
        emirate,
        address,
        car_make: v.make,
        car_model: v.model,
        car_year: v.year,
        vin: '',
        plate_number: '',
        inspection_date: date,
        slot_time: slot,
        package_id: job === 'standard' || job === 'supercar' ? job : 'premium',
        total_price: total,
        payment_status: 'manual',
        assigned_inspector: null,
        admin_notes: `Timing: ${TIMING_TEXT[timing]}`,
        payment_method: method,
        customer_source: sourceOpt?.source ?? null,
        source_attribution: sourceOpt?.attribution ?? null,
        source_detail: sourceOpt?.detail ? sourceDetail.trim() : null,
        deposit_aed: method === 'deposit' ? dep : null,
        timing_mode: prefill.timing ?? 'exact',
        // Only a real Maps pin is saved — the inspector navigates to it.
        location_lat: pinOf(place)?.lat ?? null,
        location_lng: pinOf(place)?.lng ?? null,
        location_url: mapsLink.trim() || null,
        seller_phone: sellerPh || null,
        inspector_id: chosen?.id ?? null,
        // A lost reply on flaky data: pressing Create again is safe — the server
        // answers a repeat of the same booking with the one it already made.
      }).catch(() => ({ ok: false as const, id: undefined, fpwWith: undefined, inspectorName: undefined, detailsSaved: undefined, error: 'Could not reach the server. Check your connection and press Create again — it won’t make a second booking.' }))
      if (!res.ok || !res.id) {
        // The pinned inspector is gone: show the fresh picture rather than book someone else.
        if (chosen) runCheck()
        return setError(res.error ?? 'Could not create the booking.')
      }
      let copied = false
      if (link) {
        try {
          await navigator.clipboard.writeText(paymentLink(res.id))
          copied = true
        } catch {
          copied = false
        }
      }
      setDone({ id: res.id, method, held, fpwWith: res.fpwWith ?? [], copied, total, deposit: method === 'deposit' ? dep : null, phone: ph, inspector: res.inspectorName ?? null, missing: res.detailsSaved === false ? ['the Google Maps link', 'the seller’s number'] : missing, detailsLost: res.detailsSaved === false })
      onCreated()
      router.refresh()
    })
  }

  // During the debounce the last answer is for the old time / job / place: show "checking", not it.
  const shown: Check = 'key' in check && check.key !== checkKey ? { state: 'checking' } : check
  const shownCheck = shown
  const result = shown.state === 'done' ? shown.result : null
  const pinRow = pinned ? result?.recommended?.compare.find((r) => r.id === pinned.id) : null
  const free = (result?.requested?.available ?? false) && (!pinned || Boolean(pinRow?.feasible))
  const who = pinned?.name ?? result?.recommended?.inspector ?? null
  // Selling this time to the shown inspector puts customers already waiting to pay into First Paid Wins.
  const conflicts = (pinned ? pinRow?.conflicts : result?.recommended?.compare.find((r) => r.best)?.conflicts) ?? []
  const summary = [slot ? whenText(date, slot, today) : dayWord(date, today), address ? areaOf({ address, emirate }) : null, free ? who : null]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal aria-label="Finish booking">
      <button type="button" aria-label="Close" onClick={busy ? undefined : onClose} disabled={busy} className="absolute inset-0 animate-fade-in bg-black/40" />
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-card shadow-2xl sm:h-auto sm:max-h-[92vh] sm:max-w-[880px] sm:rounded-card-lg">
        <header className="flex items-start gap-3 border-b border-border px-5 py-4 sm:px-7">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-text-primary">{done ? 'Booking created' : 'Finish booking'}</h2>
            {!done && <p className="text-[12.5px] text-text-secondary">The customer agreed to the slot — add their details, confirm the price and create payment</p>}
          </div>
          {!done && summary && (
            <span className="hidden whitespace-nowrap rounded-full bg-teal-soft/10 px-3 py-1.5 text-[12.5px] font-semibold text-chart-1 sm:inline">{summary}</span>
          )}
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-text-secondary hover:bg-subtle disabled:opacity-40">
            <X size={18} />
          </button>
        </header>

        {done ? (
          <DonePanel done={done} onClose={onClose} />
        ) : (
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-7">
              <Section title="Customer">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="WhatsApp / phone *">
                    <div className="flex items-center rounded-input border border-border bg-card focus-within:ring-2 focus-within:ring-chart-1/30">
                      {!phone.trim().startsWith('+') && !phone.trim().startsWith('00') && (
                        <span className="pl-3 text-[13px] font-medium text-text-secondary">+971</span>
                      )}
                      <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="50 123 4567" className={cn(INPUT, 'border-0 focus:ring-0')} />
                    </div>
                  </Field>
                  <Field label="Customer name *">
                    <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" className={INPUT} />
                  </Field>
                  <Field label="Vehicle *">
                    <input value={vehicle} onChange={(e) => setVehicle(e.target.value)} placeholder="e.g. 2022 Toyota Land Cruiser" className={INPUT} />
                  </Field>
                </div>
              </Section>

              <Section title="Booking & payment">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Package">
                    <select value={job} onChange={(e) => pickJob(e.target.value as BookingJobType)} className={INPUT}>
                      {JOB_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label} — AED {o.price}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Final amount *" hint={Number.isFinite(total) ? `Editable for discounts or custom pricing${isLongDistance(emirate) ? ` · incl. AED ${TRAVEL_FEE_AED} travel` : ''}` : WHOLE_AED_HINT}>
                    <div className="flex items-center rounded-input border border-border bg-card focus-within:ring-2 focus-within:ring-chart-1/30">
                      <span className="pl-3 text-[13px] font-medium text-text-secondary">AED</span>
                      <input value={amount} onChange={(e) => setAmount(amountChars(e.target.value))} inputMode="numeric" placeholder={String(suggested)} className={cn(INPUT, 'border-0 focus:ring-0')} />
                    </div>
                  </Field>
                </div>
                <p className="mb-2 mt-5 text-[12.5px] font-semibold text-text-primary">How is the customer paying?</p>
                <div role="radiogroup" aria-label="Payment method" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                  {PAYMENT_METHODS.map((m) => {
                    const on = method === m
                    return (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => setMethod(m)}
                        className={cn(
                          'flex items-start gap-2.5 rounded-xl border px-3 py-3 text-left transition-colors',
                          on ? 'border-chart-1 bg-teal-soft/10 ring-1 ring-chart-1' : 'border-border hover:bg-subtle',
                        )}
                      >
                        <span className={cn('mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2', on ? 'border-chart-1' : 'border-border')}>
                          {on && <span className="h-2 w-2 rounded-full bg-chart-1" />}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[13px] font-semibold leading-tight text-text-primary">{PAYMENT_METHOD_LABELS[m]}</span>
                          <span className="mt-0.5 block text-[11.5px] leading-snug text-text-secondary">{METHOD_HINT[m]}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
                {(method === 'online' || method === 'deposit') && (
                  <p className="mt-2 text-[11.5px] leading-snug text-text-secondary">{missing.length ? `The customer is asked for ${missing.join(' and ')} after they pay — or add ${missing.length > 1 ? 'them' : 'it'} below if you already have ${missing.length > 1 ? 'them' : 'it'}.` : 'You’ve added the Google Maps link and the seller’s number — the customer just pays, with nothing else to fill in.'}</p>
                )}
                {method === 'deposit' && (
                  <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-subtle px-4 py-2.5">
                    <p className="text-[12.5px] text-text-secondary">Deposit now</p>
                    <div role="radiogroup" aria-label="Deposit" className="inline-flex gap-0.5 rounded-[10px] bg-card p-[3px]">
                      {DEPOSIT_PRESETS.map((d) => (
                        <button
                          key={d}
                          type="button"
                          role="radio"
                          aria-checked={!customDeposit && deposit === String(d)}
                          onClick={() => {
                            setCustomDeposit(false)
                            setDeposit(String(d))
                          }}
                          className={cn(
                            'rounded-lg px-3 py-[6px] text-[12.5px]',
                            !customDeposit && deposit === String(d) ? 'bg-chart-1 font-semibold text-card' : 'font-medium text-text-secondary hover:text-text-primary',
                          )}
                        >
                          AED {d}
                        </button>
                      ))}
                      <button
                        type="button"
                        role="radio"
                        aria-checked={customDeposit}
                        onClick={() => setCustomDeposit(true)}
                        className={cn('rounded-lg px-3 py-[6px] text-[12.5px]', customDeposit ? 'bg-chart-1 font-semibold text-card' : 'font-medium text-text-secondary hover:text-text-primary')}
                      >
                        Custom
                      </button>
                    </div>
                    {customDeposit && (
                      <span className="flex h-9 w-[120px] items-center gap-1.5 rounded-input border border-border bg-card px-2.5 focus-within:border-chart-1">
                        <span className="text-[12px] font-semibold text-text-secondary">AED</span>
                        <input value={deposit} onChange={(e) => setDeposit(amountChars(e.target.value))} inputMode="numeric" aria-label="Deposit amount" className="w-full min-w-0 self-stretch bg-transparent text-[13px] font-semibold outline-none" />
                      </span>
                    )}
                    <p className="text-[12.5px] text-text-secondary">
                      Balance {aedText(Number.isFinite(total) && depositAed > 0 ? Math.max(0, total - depositAed) : null)} after the inspection — same link, or cash to the inspector.
                    </p>
                  </div>
                )}
                {method === 'bank_transfer' && (
                  <p className="mt-3 rounded-xl bg-subtle px-4 py-2.5 text-[12.5px] text-text-secondary">
                    No card link. The customer transfers using the booking reference; the CEO or Admin confirms it in Pending payment once the funds are visible. Nothing is reserved until then.
                  </p>
                )}
                {method === 'cash' && (
                  <p className="mt-3 rounded-xl bg-subtle px-4 py-2.5 text-[12.5px] text-text-secondary">
                    Admin override — confirmed and assigned now; the inspector collects {aedText(Number.isFinite(total) ? total : null)} before starting the report.
                  </p>
                )}
              </Section>

              <Section title="When & where">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Date *">
                    <input type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} />
                  </Field>
                  <Field label="Requested time *" hint={asapNote ?? undefined}>
                    <span className="flex gap-2">
                      <select
                        value={slot}
                        onChange={(e) => {
                          setSlot(e.target.value as SlotTime)
                          setAsapNote(null)
                        }}
                        className={cn(INPUT, 'flex-1')}
                      >
                        <option value="">Select…</option>
                        {BOOKABLE_TIMES.map((t) => (
                          <option key={t} value={t}>
                            {slotLabel(t)}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={asap}
                        title="Today, at the next bookable quarter hour"
                        className="shrink-0 rounded-input border border-border px-3 text-[12.5px] font-semibold text-text-primary hover:bg-subtle"
                      >
                        ASAP
                      </button>
                    </span>
                  </Field>
                  <Field label="Customer source">
                    <select value={sourceKey} onChange={(e) => pickSource(e.target.value)} className={INPUT}>
                      <option value="">Select…</option>
                      {SOURCE_OPTIONS.map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    {sourceOpt?.detail && (
                      <input value={sourceDetail} onChange={(e) => setSourceDetail(e.target.value)} placeholder={sourceOpt.detail} className={cn(INPUT, 'mt-2')} />
                    )}
                  </Field>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_170px]">
                  <Field label="Inspection location *">
                    {/* Known-area suggestions and Maps-pin confirmation, as in Quick availability. */}
                    <PlaceInput
                      value={address}
                      onChange={(v) => {
                        setAddress(v)
                        if (place && !stillDescribes(v, place)) setPlace(null)
                        const g = guessEmirate(v)
                        if (g !== 'Dubai' || /dubai/i.test(v)) setEmirate(g)
                      }}
                      placeholder="Al Quoz Industrial 3, Dubai"
                      hint={!place}
                    />
                    {place && <PlaceLine place={place} onRemove={() => setPlace(null)} className="mt-1.5" />}
                  </Field>
                  <Field label="Emirate">
                    <select value={emirate} onChange={(e) => setEmirate(e.target.value)} className={INPUT}>
                      {EMIRATES.map((em) => (
                        <option key={em} value={em}>
                          {em}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field label="Exact Google Maps link (optional)" hint="If the customer already sent it.">
                    <input value={mapsLink} onChange={(e) => setMapsLink(e.target.value)} inputMode="url" autoCapitalize="none" autoCorrect="off" placeholder="https://maps.app.goo.gl/…" className={INPUT} />
                  </Field>
                  <Field label="Seller’s number (optional)" hint="The seller or showroom the inspector calls.">
                    <div className="flex items-center rounded-input border border-border bg-card focus-within:ring-2 focus-within:ring-chart-1/30">
                      {!seller.trim().startsWith('+') && !seller.trim().startsWith('00') && <span className="pl-3 text-[13px] font-medium text-text-secondary">+971</span>}
                      <input value={seller} onChange={(e) => setSeller(e.target.value)} inputMode="tel" placeholder="55 123 4567" className={cn(INPUT, 'border-0 focus:ring-0')} />
                    </div>
                  </Field>
                </div>
                <div className="mt-3 grid sm:max-w-[420px]">
                  <Field label="Timing">
                    <div role="radiogroup" aria-label="Timing" className="grid grid-cols-2 gap-0.5 rounded-[10px] bg-subtle p-[3px]">
                      {(Object.keys(TIMING_TEXT) as Timing[]).map((t) => (
                        <button
                          key={t}
                          type="button"
                          role="radio"
                          aria-checked={timing === t}
                          onClick={() => setTiming(t)}
                          className={cn(
                            'rounded-lg px-2 py-[7px] text-[12px] leading-tight',
                            timing === t ? 'bg-card font-semibold text-text-primary shadow-sm' : 'font-medium text-text-secondary',
                          )}
                        >
                          {TIMING_TEXT[t]}
                        </button>
                      ))}
                    </div>
                  </Field>
                </div>

                <AvailabilityLine
                  check={shown}
                  slot={slot}
                  today={today}
                  pinned={pinned}
                  onRecheck={runCheck}
                  onPin={setPinned}
                  onPick={(d, t, inspector) => {
                    setDate(d)
                    setSlot(t)
                    setPinned(inspector)
                  }}
                />
              </Section>

              {error && <p className="rounded-input border border-fail/30 bg-fail-muted px-3 py-2 text-sm text-fail">{error}</p>}
            </div>

            <footer className="flex flex-col gap-3 border-t border-border px-5 py-3.5 sm:flex-row sm:items-center sm:px-7">
              <p className="text-[12px] text-text-secondary sm:flex-1">
                {isPendingMethod(method)
                  ? `Pending payment — reserves nothing until paid${free && who ? ` · ${who}` : ''}${conflicts.length ? ` · First Paid Wins with ${conflicts.map((c) => c.split(' ')[0]).join(', ')}` : ''} · ${job === 'supercar' ? '2.5-hour job (2 h inspection + 30 min report)' : `${JOB_MINUTES[job]}-min job`}.`
                  : `Confirmed and assigned straight away · ${method === 'cash' ? 'cash collected on site' : 'invoiced later'}.`}
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={onClose} disabled={busy} className={cn(BTN_SECONDARY, 'justify-center disabled:opacity-50')}>
                  Cancel
                </button>
                <button type="submit" disabled={pending} className={cn(BTN_PRIMARY, 'flex-1 justify-center sm:flex-none')}>
                  {pending && <Loader2 size={15} className="animate-spin" />}
                  {method === 'online'
                    ? `Create & copy payment link · ${aedText(Number.isFinite(total) ? total : null)}`
                    : method === 'deposit'
                      ? `Create & copy deposit link · ${aedText(depositAed || null)}`
                      : method === 'bank_transfer'
                        ? 'Create · pending transfer'
                        : 'Create & assign'}
                </button>
              </div>
            </footer>
          </form>
        )}
      </div>
    </div>
  )
}

const INPUT =
  'w-full min-w-0 rounded-input border border-border bg-card px-3 py-2.5 text-[13.5px] text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-chart-1/30'

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-border pb-6 last:border-b-0 last:pb-0">
      <h3 className="mb-3 text-[15px] font-semibold text-text-primary">{title}</h3>
      {children}
    </section>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-[12px] font-medium text-text-secondary">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11.5px] text-text-secondary">{hint}</span>}
    </label>
  )
}

function AvailabilityLine({
  check,
  slot,
  today,
  pinned,
  onRecheck,
  onPin,
  onPick,
}: {
  check: Check
  slot: SlotTime | ''
  today: string
  /** The inspector picked in Quick availability — the one the save rechecks. */
  pinned: { id: string; name: string } | null
  onRecheck: () => void
  onPin: (inspector: { id: string; name: string } | null) => void
  onPick: (date: string, slot: SlotTime, inspector: { id: string; name: string }) => void
}) {
  if (!slot) return <p className="mt-4 rounded-xl bg-subtle px-4 py-3 text-[12.5px] text-text-secondary">Pick a time to check it’s still free.</p>
  if (check.state === 'error') return <p className="mt-4 rounded-xl bg-fail-muted px-4 py-3 text-[12.5px] text-fail">{check.error}</p>
  if (check.state !== 'done')
    return (
      <p className="mt-4 flex items-center gap-2 rounded-xl bg-subtle px-4 py-3 text-[12.5px] text-text-secondary">
        <Loader2 size={14} className="animate-spin" /> Checking availability…
      </p>
    )
  const { requested, recommended, alternatives } = check.result
  const pinRow = pinned ? recommended?.compare.find((r) => r.id === pinned.id) : null
  const timeOk = Boolean(requested?.available && recommended)
  // A pinned inspector who isn't free any more is never swapped silently: say so, and offer the switch as a choice.
  const pinLost = timeOk && pinned != null && !pinRow?.feasible
  const ok = timeOk && !pinLost
  const name = pinned?.name ?? recommended?.inspector ?? ''
  const conflicts = (pinned ? pinRow?.conflicts : recommended?.compare.find((r) => r.best)?.conflicts) ?? []
  return (
    <div className={cn('mt-4 flex flex-wrap items-start gap-3 rounded-xl px-4 py-3', ok ? 'bg-teal-soft/10' : 'bg-fail-muted')}>
      <span className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white', ok ? 'bg-chart-positive' : 'bg-fail')}>
        {ok ? <Check size={12} strokeWidth={3} /> : <CircleAlert size={12} strokeWidth={3} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold text-text-primary">
          {ok ? `Still available · ${name} · ${slotLabel(slot)}` : pinLost ? `${pinned!.name} isn’t free at ${slotLabel(slot)} any more` : `${slotLabel(slot)} isn’t free`}
        </p>
        {ok && pinned && <p className="mt-0.5 text-[11.5px] text-text-secondary">Selected inspector: {pinned.name} · rechecked alone when the booking is created</p>}
        {ok ? (
          !pinned || pinRow?.best ? <WhyChips items={recommended!.why} className="mt-1.5" /> : null
        ) : pinLost ? (
          <p className="mt-1 text-[11.5px] text-text-secondary">
            {pinRow?.route ?? 'Not available'} — nothing will be booked on somebody else unless you choose them.{' '}
            <button type="button" onClick={() => onPin({ id: recommended!.inspectorId, name: recommended!.inspector })} className="font-semibold text-chart-1 hover:underline">
              Use {recommended!.inspector} instead
            </button>
          </p>
        ) : (
          <ul className="mt-1 space-y-0.5 text-[11.5px] text-text-secondary">
            {(requested?.whyNot ?? []).slice(0, 3).map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
        {ok && conflicts.length > 0 && (
          <p className="mt-1.5 text-[12px] font-medium text-text-primary">
            Another customer is waiting to pay for this time ({conflicts.map((c) => c.split(' ')[0]).join(', ')}) — this booking makes them First Paid Wins.
          </p>
        )}
        <p className="mt-1.5 text-[11.5px] text-text-secondary">Checked just now — day off, confirmed jobs and travel from the job before. Unpaid requests never block.</p>
        {!timeOk && alternatives.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {alternatives.map((a, i) => (
              <button
                key={`${a.date}-${a.slot}`}
                type="button"
                onClick={() => onPick(a.date, a.slot, { id: a.inspectorId, name: a.inspector })}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-semibold',
                  i === 0 ? 'bg-chart-1 text-card' : 'border border-border bg-card text-text-primary hover:bg-subtle',
                )}
              >
                {i === 0 && <Star size={11} className="fill-chart-2 text-chart-2" />}
                {whenText(a.date, a.slot, today)}
                <span className="font-medium opacity-75">· {a.inspector}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <button type="button" onClick={onRecheck} className="rounded-[10px] border border-border bg-card px-3 py-1.5 text-[12.5px] font-semibold text-text-primary hover:bg-subtle">
        Recheck
      </button>
    </div>
  )
}

function DonePanel({ done, onClose }: { done: Done; onClose: () => void }) {
  const link = paymentLink(done.id)
  const linked = done.method === 'online' || done.method === 'deposit'
  const [copied, setCopied] = useState(done.copied)
  // Nothing is reserved until they pay (v591) — the message asks them to pay to confirm, never says "reserved".
  const text =
    done.method === 'deposit'
      ? `Your Crescent Car Check booking ${done.id} is ready. Please pay the ${aedText(done.deposit)} deposit here to confirm it: ${link} — the remaining ${aedText(done.total - (done.deposit ?? 0))} is due after the inspection, on the same link.`
      : done.method === 'bank_transfer'
        ? `Your Crescent Car Check booking ${done.id} is ready. Please transfer ${aedText(done.total)} and use ${done.id} as the reference — your booking is confirmed as soon as the funds arrive.`
        : `Your Crescent Car Check booking ${done.id} is ready. Please pay ${aedText(done.total)} here to confirm it: ${link}`
  const wa = `https://wa.me/${normalizePhoneForWa(done.phone)}?text=${encodeURIComponent(text)}`
  return (
    <div className="flex-1 space-y-4 overflow-y-auto px-5 py-6 sm:px-7">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-chart-positive text-white">
          <Check size={18} strokeWidth={3} />
        </span>
        <div>
          <p className="text-[16px] font-semibold text-text-primary">
            {done.held ? 'Pending payment created' : 'Booking confirmed'} · <span className="font-mono">{done.id}</span>
          </p>
          <p className="text-[12.5px] text-text-secondary">
            {done.held
              ? done.fpwWith.length
                ? `First Paid Wins with ${done.fpwWith.map((c) => c.split(' ')[0]).join(', ')} — whoever pays first gets ${done.inspector ? `${done.inspector}’s` : 'the'} time. It shows in Pending payment until then.`
                : `Nothing is reserved until the customer pays${done.inspector ? ` · drawn on ${done.inspector}` : ''}. It shows in Pending payment until then.`
              : done.inspector

                ? `Assigned to ${done.inspector}.`
                : 'Nobody can take it at that time — it’s in Dispatch review.'}
          </p>
        </div>
      </div>
      {done.detailsLost && (
        <p className="rounded-input border border-fail/30 bg-fail-muted px-3 py-2 text-sm text-fail">The booking is made, but the Maps link and seller’s number didn’t save — add them again in Open booking, or the customer will be asked after paying.</p>
      )}
      {done.held && (
        <div className="space-y-2 rounded-xl border border-chart-2/50 bg-chart-2/[0.06] p-4">
          <p className="text-[12px] font-semibold text-text-secondary">
            {linked ? (done.method === 'deposit' ? `Deposit link · ${aedText(done.deposit)} now` : 'Customer payment link') : 'Bank transfer reference'}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="w-full min-w-0 break-all sm:w-auto sm:flex-1 rounded-lg bg-subtle px-3 py-2 text-[12.5px] text-text-primary">{linked ? link : done.id}</code>
            {linked && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(link)
                    setCopied(true)
                  } catch {
                    setCopied(false)
                  }
                }}
                className={BTN_SECONDARY}
              >
                <Copy size={14} /> {copied ? 'Copied' : 'Copy link'}
              </button>
            )}
            <a href={wa} target="_blank" rel="noreferrer" className={cn(BTN_SECONDARY, 'text-chart-positive')}>
              Send on WhatsApp
            </a>
          </div>
          {linked && (
            <>
              <a href={link} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1 text-[12.5px] font-semibold text-chart-1 hover:underline">
                View the customer’s payment page <span aria-hidden>→</span>
              </a>
              {/* What the customer does on that page, in order — staff know what to expect back. */}
              <p className="text-[12px] leading-snug text-text-secondary">
                <span className="font-semibold text-text-primary">1</span> · they pay <span className="px-1 text-text-muted">·</span>
                <span className="font-semibold text-text-primary">2</span> · {done.missing.length ? `they send ${done.missing.join(' and ')}` : 'booking confirmed — nothing else to fill in'}
              </p>
            </>
          )}
        </div>
      )}
      <div className="flex gap-2">
        <Link href={`/bookings/${done.id}`} className={BTN_SECONDARY}>
          Open booking
        </Link>
        <button type="button" onClick={onClose} className={BTN_PRIMARY}>
          Done
        </button>
      </div>
    </div>
  )
}
