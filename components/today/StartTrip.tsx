'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Check, ChevronDown, Crosshair, Navigation, Route, Trash2, X } from 'lucide-react'
import { quoteTrip, removeTrip, startTrip } from '@/app/(app)/my-jobs/trip-actions'
import { PlaceInput } from '@/components/bookings/v2/PlaceInput'
import { useDeferredDelete } from '@/components/ui/UndoToast'
import { sameRef, type TripContext, type TripOption, type TripPlaceRef, type TripQuote } from '@/lib/trip-types'
import { cn } from '@/lib/utils'

const NO_SIGNAL = 'No connection. Check your signal and try again.'
const kmText = (n: number) => `${n.toLocaleString('en-AE', { maximumFractionDigits: 1 })} km`
const aedText = (n: number) => `AED ${n.toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

type End = 'from' | 'to'
interface Picked {
  ref: TripPlaceRef
  label: string
  sub: string
}

const pickedFrom = (ref: TripPlaceRef | null, options: TripOption[]): Picked | null => {
  const o = ref && options.find((x) => sameRef(x.ref, ref))
  return o ? { ref: o.ref, label: o.label, sub: o.sub } : null
}

/**
 * Start trip, like a taxi meter (lib/trips.ts): where you are, where you're
 * going, then the road distance and the fuel it takes — worked out on the
 * server — and Start. The likely drive is already filled in, so most trips are
 * two taps. Today's trips are listed under it; a wrong one is deleted with Undo.
 */
export function StartTrip({ trip: fromPage }: { trip: TripContext }) {
  const [open, setOpen] = useState(false)
  // The card as the last Start left it, until the page itself catches up.
  const [fresh, setFresh] = useState<{ card: TripContext; over: TripContext } | null>(null)
  const trip = fresh && fresh.over === fromPage ? fresh.card : fromPage
  const del = useDeferredDelete()
  const router = useRouter()

  const trips = trip.trips.filter((t) => !del.isHidden(t.id))
  const km = Math.round(trips.reduce((a, t) => a + t.km, 0) * 10) / 10
  const aed = trips.reduce((a, t) => a + t.aed, 0)
  const from = pickedFrom(trip.from, trip.options)
  const to = pickedFrom(trip.to, trip.options)

  return (
    <section aria-label="Trips" className="overflow-hidden rounded-card-lg border border-border bg-card">
      {open ? (
        <TripForm
          options={trip.options}
          from={from}
          to={to}
          onClose={() => setOpen(false)}
          onStarted={(card) => {
            if (card) setFresh({ card, over: fromPage })
            setOpen(false)
            router.refresh()
          }}
        />
      ) : (
        <div className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-subtle text-text-secondary">
            <Route size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold text-text-primary">{to?.ref.kind === 'home' ? 'Drive home' : to ? `Drive to ${to.label}` : 'New trip'}</p>
            <p className="truncate text-[13px] text-text-secondary">{from && to ? `From ${from.label}` : 'Km and fuel'}</p>
          </div>
          <button type="button" onClick={() => setOpen(true)} className="btn-secondary shrink-0 whitespace-nowrap px-4">
            Start trip
          </button>
        </div>
      )}

      {trips.length > 0 && (
        <div className="border-t border-border">
          <p className="flex items-baseline justify-between gap-3 px-4 pb-1 pt-3 text-[13px] sm:px-5">
            <span className="font-semibold text-text-primary">Today’s trips</span>
            <span className="tabular-nums text-text-secondary">
              {kmText(km)} · {aedText(aed)} fuel
            </span>
          </p>
          <ul className="divide-y divide-border">
            {trips.map((t) => (
              <li key={t.id} className="flex items-center gap-2 py-1.5 pl-4 pr-2 sm:pl-5 sm:pr-3">
                <div className="min-w-0 flex-1 py-1">
                  <p className="truncate text-[14px] font-medium text-text-primary">
                    {t.from} → {t.to}
                  </p>
                  <p className="truncate text-[12.5px] tabular-nums text-text-secondary">
                    {t.time} · {kmText(t.km)} · {aedText(t.aed)}
                  </p>
                </div>
                <a
                  href={t.mapsUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Directions to ${t.to}`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-text-secondary transition-colors hover:bg-subtle hover:text-text-primary"
                >
                  <Navigation size={17} />
                </a>
                <button
                  type="button"
                  aria-label={`Delete the trip to ${t.to}`}
                  onClick={() =>
                    del.remove(t.id, {
                      label: `${t.from} → ${t.to}`,
                      commit: () => removeTrip(t.id),
                      onDone: () => router.refresh(),
                    })
                  }
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-text-secondary transition-colors hover:bg-fail-muted hover:text-fail"
                >
                  <Trash2 size={17} />
                </button>
              </li>
            ))}
          </ul>
          {trips.some((t) => t.source === 'estimate') && <p className="border-t border-border px-4 py-2.5 text-[12.5px] text-text-secondary sm:px-5">Distances are estimated.</p>}
        </div>
      )}
      {del.toast}
    </section>
  )
}

/** `for` = the trip it answers: an answer for other places still reads as loading. */
type Answer = { for: string; quote: TripQuote; error?: undefined } | { for: string; error: string; quote?: undefined }
type Quote = { state: 'idle' } | { state: 'loading' } | { state: 'ready'; quote: TripQuote } | { state: 'error'; error: string }

function TripForm({
  options,
  from: from0,
  to: to0,
  onClose,
  onStarted,
}: {
  options: TripOption[]
  from: Picked | null
  to: Picked | null
  onClose: () => void
  onStarted: (card: TripContext | null) => void
}) {
  const [from, setFrom] = useState(from0)
  const [to, setTo] = useState(to0)
  // The missing end opens by itself; both known → straight to the distance.
  const [editing, setEditing] = useState<End | null>(!from0 ? 'from' : !to0 ? 'to' : null)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [tries, setTries] = useState(0)
  const [error, setError] = useState('')
  const [saving, save] = useTransition()
  // One id per trip: pressing Start again after a lost reply never saves it twice.
  const id = useRef('')

  const asked = JSON.stringify([from?.ref, to?.ref, tries])
  const quote: Quote =
    !from || !to ? { state: 'idle' } : answer?.for !== asked ? { state: 'loading' } : answer.quote ? { state: 'ready', quote: answer.quote } : { state: 'error', error: answer.error }

  useEffect(() => {
    if (!from || !to) return
    let stale = false
    id.current = crypto.randomUUID()
    quoteTrip(from.ref, to.ref)
      .then((r) => !stale && setAnswer(r.ok ? { for: asked, quote: r.quote } : { for: asked, error: r.error }))
      .catch(() => !stale && setAnswer({ for: asked, error: NO_SIGNAL }))
    return () => {
      stale = true
    }
  }, [from, to, asked])

  function pick(end: End, p: Picked) {
    setError('')
    if (end === 'from') setFrom(p)
    else setTo(p)
    // Picked the place the other end already has: that one needs choosing again.
    const clash = end === 'from' ? sameRef(p.ref, to?.ref ?? null) : sameRef(p.ref, from?.ref ?? null)
    if (clash) {
      if (end === 'from') setTo(null)
      else setFrom(null)
      setEditing(end === 'from' ? 'to' : 'from')
    } else setEditing(end === 'from' && !to ? 'to' : end === 'to' && !from ? 'from' : null)
  }

  function start() {
    if (!from || !to || saving) return
    setError('')
    save(async () => {
      try {
        const r = await startTrip(id.current, from.ref, to.ref)
        if (r.ok) onStarted(r.card)
        else setError(r.error)
      } catch {
        setError(NO_SIGNAL)
      }
    })
  }

  const row = (end: End, value: Picked | null) => (
    <PlaceRow
      end={end}
      value={value}
      name={quote.state === 'ready' ? (end === 'from' ? quote.quote.from : quote.quote.to) : undefined}
      open={editing === end}
      options={options.filter((o) => end === 'from' || o.ref.kind !== 'last')}
      onToggle={() => setEditing(editing === end ? null : end)}
      onPick={(p) => pick(end, p)}
    />
  )

  return (
    <div className="p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-[16px] font-semibold text-text-primary">Start a trip</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-my-1.5 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-text-secondary hover:bg-subtle hover:text-text-primary"
        >
          <X size={18} />
        </button>
      </div>

      <div className="divide-y divide-border rounded-card border border-border">
        {row('from', from)}
        {row('to', to)}
      </div>

      <div aria-live="polite" className="mt-4 min-h-[76px]">
        {quote.state === 'loading' && (
          <div className="animate-pulse space-y-2.5" aria-label="Working out the distance">
            <div className="h-8 w-40 rounded-lg bg-subtle" />
            <div className="h-4 w-56 max-w-full rounded bg-subtle" />
          </div>
        )}
        {quote.state === 'idle' && <p className="text-[13.5px] text-text-secondary">Pick both places to see the distance and the fuel.</p>}
        {quote.state === 'error' && (
          <div className="space-y-2" role="alert">
            <p className="text-[13.5px] text-fail">{quote.error}</p>
            <button type="button" onClick={() => setTries((n) => n + 1)} className="min-h-[40px] text-[13.5px] font-semibold text-chart-1">
              Try again
            </button>
          </div>
        )}
        {quote.state === 'ready' && <QuoteView q={quote.quote} />}
      </div>

      {error && (
        <p role="alert" className="mt-3 text-[13.5px] text-fail">
          {error}
        </p>
      )}
      <button type="button" onClick={start} disabled={quote.state !== 'ready' || saving} aria-busy={saving} className="btn-primary mt-4 w-full text-[15px]">
        {saving ? 'Starting…' : 'Start trip'}
      </button>
    </div>
  )
}

function QuoteView({ q }: { q: TripQuote }) {
  const fuel = [
    q.litres != null && `${q.litres.toLocaleString('en-AE', { maximumFractionDigits: 1 })} L`,
    q.rate.kmPerLitre && q.rate.pricePerLitre ? `${q.rate.kmPerLitre} km per litre, AED ${q.rate.pricePerLitre.toFixed(2)} a litre` : `AED ${q.rate.perKm.toFixed(2)} per km${q.rate.isDefault ? ' until your car’s fuel use is set' : ''}`,
  ].filter(Boolean)
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-[30px] font-semibold leading-none tabular-nums tracking-tight text-text-primary">{kmText(q.km)}</p>
        <p className="text-[20px] font-semibold leading-none tabular-nums text-text-primary">
          {aedText(q.aed)} <span className="text-[13px] font-medium text-text-secondary">fuel</span>
        </p>
      </div>
      <p className="mt-2 text-[13px] leading-snug text-text-secondary">
        About {q.minutes} min · {q.source === 'maps' ? 'road distance from Google Maps' : 'estimated distance'}
      </p>
      <p className="mt-0.5 text-[13px] leading-snug text-text-secondary">{fuel.join(' · ')}</p>
    </div>
  )
}

function PlaceRow({
  end,
  value,
  name,
  open,
  options,
  onToggle,
  onPick,
}: {
  end: End
  value: Picked | null
  /** The place's name once the server has found it ("Near Al Barsha" for my location). */
  name?: string
  open: boolean
  options: TripOption[]
  onToggle: () => void
  onPick: (p: Picked) => void
}) {
  const [text, setText] = useState('')
  const [locating, setLocating] = useState(false)
  const [note, setNote] = useState('')
  const looked = value?.ref.kind === 'here' || value?.ref.kind === 'text'

  function here() {
    if (!navigator.geolocation) return setNote('This phone can’t share its location. Pick a place instead.')
    setLocating(true)
    setNote('')
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false)
        onPick({ ref: { kind: 'here', lat: p.coords.latitude, lng: p.coords.longitude }, label: 'My location', sub: '' })
      },
      (e) => {
        setLocating(false)
        setNote(e.code === e.PERMISSION_DENIED ? 'Location is turned off for this site. Pick a place, or allow it in your browser.' : 'Couldn’t get your location. Pick a place instead.')
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 },
    )
  }

  function submitText() {
    const t = text.trim()
    if (t.length < 2) return
    const link = /^https?:\/\//i.test(t)
    onPick({ ref: { kind: 'text', text: t }, label: link ? 'Map pin' : t, sub: '' })
    setText('')
  }

  return (
    <div>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-[58px] w-full items-center gap-3 px-3.5 py-2 text-left">
        <span aria-hidden className={cn('h-2.5 w-2.5 shrink-0', end === 'from' ? 'rounded-full border-2 border-text-secondary' : 'rounded-[2px] bg-text-primary')} />
        <span className="min-w-0 flex-1">
          <span className="block text-[12px] text-text-secondary">{end === 'from' ? 'From' : 'To'}</span>
          <span className={cn('block truncate text-[15px] font-semibold', value ? 'text-text-primary' : 'text-text-secondary')}>
            {value ? (looked && name ? name : value.label) : end === 'from' ? 'Where are you?' : 'Where are you going?'}
            {value?.sub && <span className="ml-1.5 text-[13px] font-normal text-text-secondary">{value.sub}</span>}
          </span>
        </span>
        <ChevronDown size={17} className={cn('shrink-0 text-text-secondary transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="space-y-3 border-t border-border bg-subtle p-3">
          <ul className="overflow-hidden rounded-input border border-border bg-card">
            {end === 'from' && (
              <li className="border-b border-border last:border-0">
                <button type="button" onClick={here} disabled={locating} className="flex min-h-[48px] w-full items-center gap-3 px-3 text-left transition-colors hover:bg-card-hover">
                  <Crosshair size={17} className="shrink-0 text-chart-1" />
                  <span className="text-[14.5px] font-medium text-text-primary">{locating ? 'Finding you…' : 'My location'}</span>
                </button>
              </li>
            )}
            {options.map((o) => {
              const on = sameRef(o.ref, value?.ref ?? null)
              return (
                <li key={JSON.stringify(o.ref)} className="border-b border-border last:border-0">
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => onPick({ ref: o.ref, label: o.label, sub: o.sub })}
                    className="flex min-h-[48px] w-full items-center gap-3 px-3 py-1.5 text-left transition-colors hover:bg-card-hover"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-medium text-text-primary">{o.label}</span>
                      <span className="block truncate text-[12.5px] text-text-secondary">{o.sub}</span>
                    </span>
                    {on && <Check size={16} className="shrink-0 text-chart-positive" />}
                  </button>
                </li>
              )
            })}
          </ul>
          {note && <p className="text-[12.5px] text-attention">{note}</p>}
          <form
            className="flex items-start gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              submitText()
            }}
          >
            <PlaceInput value={text} onChange={setText} placeholder="Another place" hint={false} className="flex-1" boxClassName="h-11 rounded-input border border-border bg-card px-3" />
            <button type="submit" disabled={text.trim().length < 2} className="btn-secondary shrink-0 px-4">
              Use
            </button>
          </form>
        </div>
      )}
    </div>
  )
}
