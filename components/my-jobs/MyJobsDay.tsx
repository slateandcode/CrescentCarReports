'use client'

import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { PossibleJobs } from '@/components/today/PossibleJobs'
import { DatePicker, shiftDay } from '@/components/ui/DatePicker'
import { saveJourney } from '@/lib/journey-client'
import { MAX_REASON, compareReadings, sendProblem, type Journey, type JourneyOp, type Readings } from '@/lib/journey-types'
import type { MyDay } from '@/lib/my-day'
import { cn } from '@/lib/utils'
import { AddStop, type StopDraft } from './AddStop'
import { JourneyRoute } from './JourneyRoute'
import { Timetable } from './Timetable'
import s from './my-jobs.module.css'

const words = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' })
const aed = (n: number) => `AED ${n.toLocaleString('en-AE')}`
const readingsOf = (j: Journey | null): Readings => ({ start: j?.startKm ?? null, end: j?.endKm ?? null, reason: j?.reason ?? '' })
const SAVE_AFTER_MS = 800
const RETRY_MS = 15_000

/**
 * My Jobs (client design, Dec 2026): one day — the timetable, the journey with
 * its odometer readings, and the cash. The same page for inspectors, trainees
 * and the manager, always their own jobs.
 */
export function MyJobsDay({ day, journey: fromPage, person, keep = '' }: { day: MyDay; journey: Journey | null; person: { id: string; name: string }; keep?: string }) {
  const router = useRouter()
  const [moving, startMove] = useTransition()
  const { date, today } = day
  const [journey, setJourney] = useState(fromPage)
  const [seen, setSeen] = useState(fromPage)
  if (seen !== fromPage) {
    // The page was read again (cash collected, another day's booking paid).
    setSeen(fromPage)
    setJourney(fromPage)
  }
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [adding, setAdding] = useState<number | null>(null)
  const r = useReadings(person.id, date, journey, setJourney)

  const href = (d: string) => {
    const q = new URLSearchParams(keep)
    if (d !== today) q.set('date', d)
    return `/my-jobs${q.size ? `?${q}` : ''}`
  }

  /** One change to the journey; answers with what went wrong. */
  async function run(op: JourneyOp, what: string): Promise<string | null> {
    setBusy(what)
    setError('')
    const a = await saveJourney(date, op)
    setBusy(null)
    if (a.journey !== undefined) setJourney(a.journey)
    return a.ok ? null : a.error
  }
  const change = async (op: JourneyOp, what: string) => setError((await run(op, what)) ?? '')
  const skip = (booking: string, on = true) => void change({ op: 'skip', booking, skip: on }, 'skip')

  async function send() {
    const problem = journey && sendProblem(journey, r.value.start, r.value.end, r.value.reason)
    if (problem) return setError(problem)
    r.cancel()
    const failed = await run({ op: 'send', ...r.value }, 'send')
    if (failed) setError(failed)
    else r.clear()
  }

  async function addStop(leg: number, d: StopDraft): Promise<string | null> {
    const { after, pos } = journey!.legs[leg]
    const failed = await run({ op: 'add', id: crypto.randomUUID(), after, pos, ...d }, 'add')
    if (!failed) setAdding(null)
    return failed
  }

  const skipped = journey?.skipped ?? []
  const unpaid = day.possible.filter((p) => p.date === date && !skipped.some((x) => x.id === p.id))
  const later = day.possible.filter((p) => p.date !== date)
  const showJourney = journey && (journey.sent || journey.points.some((p) => p.kind === 'job')) ? journey : null
  const future = date > today
  const whose = date === today ? 'today’s' : date === shiftDay(today, -1) ? 'yesterday’s' : date === shiftDay(today, 1) ? 'tomorrow’s' : `${words(date, { weekday: 'long' })}’s`
  const compared = showJourney && compare(showJourney, r.value)
  const locked = future || Boolean(showJourney?.sent)
  const odometer = (k: 'start' | 'end') => (
    <Odometer label={k === 'start' ? 'Morning odometer' : 'Evening odometer'} hint={future ? 'Fill this in on the day' : k === 'start' ? 'Enter before you leave home' : 'Enter when you get home'} value={r.value[k]} late={r.late} disabled={locked} onChange={(v) => (setError(''), r.set({ [k]: v }))} onLeave={r.flush} />
  )

  return (
    <div className={s.root}>
      <div className={s.head}>
        <div>
          <h1>My Jobs</h1>
          {/* Any date: the wheel moves a day at a time. */}
          <DatePicker
            value={date}
            label="Show jobs on"
            display={words(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(/^(\w+),? /, '$1, ')}
            onChange={(d) => startMove(() => router.push(href(d), { scroll: false }))}
            className="w-fit"
            buttonClassName="h-auto min-h-[24px] border-0 bg-transparent px-0 text-[14px] font-normal text-text-secondary hover:text-text-primary"
          />
        </div>
        <nav className={cn(s.wheel, moving && 'opacity-60')} aria-label="Day">
          <Link className={s.arr} href={href(shiftDay(date, -1))} scroll={false} aria-label="Previous day">
            ‹
          </Link>
          {[-3, -2, -1, 0, 1, 2, 3, 4].map((n) => {
            const d = shiftDay(date, n)
            return (
              <Link key={d} href={href(d)} scroll={false} aria-current={n === 0 ? 'date' : undefined} className={cn(s.chip, n === 0 && s.on, (n === -3 || n > 2) && s.far)}>
                <span>{words(d, { weekday: 'short' })}</span>
                <b>{Number(d.slice(8))}</b>
              </Link>
            )
          })}
          <Link className={s.arr} href={href(shiftDay(date, 1))} scroll={false} aria-label="Next day">
            ›
          </Link>
        </nav>
      </div>

      {skipped.map((x) => (
        <p key={x.id} className={s.skipped}>
          <span>
            <b>
              {x.time} {x.car}
            </b>{' '}
            · pending payment, skipped
          </span>
          <button type="button" className={s.link} disabled={busy !== null} onClick={() => skip(x.id, false)}>
            Undo
          </button>
        </p>
      ))}

      {showJourney && <div className={s.top1}>{odometer('start')}</div>}
      <Timetable day={day} name={person.name} unpaid={unpaid} skip={journey && !journey.sent && busy === null ? skip : null} />

      {showJourney && (
        <section className={s.trips} id="journey">
          <div className={s.tHead}>
            <div>
              <h2>{whose[0].toUpperCase() + whose.slice(1)} journey</h2>
              <p>Follow the arrows. Add a stop if you went somewhere else.</p>
            </div>
            {showJourney.sent && <span className={s.sent}>{showJourney.sent === 'waiting' ? 'Sent · waiting for approval' : 'Sent'}</span>}
          </div>
          {odometer('start')}
          <JourneyRoute journey={showJourney} busy={busy !== null} onAdd={setAdding} onRemove={(id) => void change({ op: 'remove', id }, 'remove')} onSkip={skip} />
          {odometer('end')}
          {compared && (
            <div className={s.compare}>
              <p className={cn(s.check, compared.ok && s.ok)}>{compared.text}</p>
              {compared.why && (
                <label className={s.notes}>
                  <span>Why is it higher?</span>
                  <textarea rows={3} maxLength={MAX_REASON} placeholder="e.g. had to reroute, traffic diverted me, not sure why" disabled={locked} value={r.value.reason} onChange={(e) => (setError(''), r.set({ reason: e.target.value }))} onBlur={r.flush} />
                </label>
              )}
            </div>
          )}
          {error && (
            <p className={s.err} role="alert">
              {error}
            </p>
          )}
          {!locked && (
            <button type="button" className={s.send} disabled={busy !== null} onClick={send}>
              {busy === 'send' && <Loader2 size={16} className="animate-spin" />}Send {whose} journey
            </button>
          )}
        </section>
      )}

      <Cash day={day} />
      {later.length > 0 && <PossibleJobs jobs={later} dayWord={(d) => words(d, { weekday: 'long', day: 'numeric', month: 'short' })} className={s.later} />}

      {adding !== null && showJourney?.legs[adding] && (
        <AddStop
          between={[adding, adding + 1].map((i) => (showJourney.points[i].kind === 'home' ? 'Home' : showJourney.points[i].title)) as [string, string]}
          today={date === today}
          onSave={(d) => addStop(adding, d)}
          onClose={() => setAdding(null)}
        />
      )}
    </div>
  )
}

/** What to say about the two readings; nothing while a day within the limit goes as it should. */
function compare(j: Journey, v: Readings): { text: string; ok?: boolean; why?: boolean } | null {
  if (!j.sent) {
    if (v.end !== null && v.start === null) return { text: 'Add your morning reading too.' }
    // Still typing the evening one.
    if (v.start === null || v.end === null || String(v.end).length < String(v.start).length) return null
  }
  if (j.sent === 'approved') return { text: 'Approved. Your full odometer distance will be paid.', ok: true, why: true }
  if (j.sent === 'rejected') return { text: 'The extra distance was not approved.', why: true }
  if (j.sent === 'waiting') return { text: 'Waiting for approval.', why: true }
  if (j.sent) return null
  const c = compareReadings(j, v.start, v.end)
  if (c?.lower) return { text: 'The evening reading is lower than the morning reading.' }
  return c?.over ? { text: 'That’s more km than expected. Please explain why below.', why: true } : null
}

/**
 * The readings as they are typed: saved a moment after the last key, and kept on
 * the phone until the server has them. Inspectors type these on a weak signal,
 * often just before closing the page.
 */
function useReadings(person: string, date: string, journey: Journey | null, adopt: (j: Journey | null) => void) {
  const key = `ccc-journey-${person}-${date}`
  const [value, setValue] = useState(() => readingsOf(journey))
  const [late, setLate] = useState(false)
  const latest = useRef(value)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dirty = useRef(false)
  const sent = Boolean(journey?.sent)

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }, [])
  const clear = useCallback(() => {
    dirty.current = false
    setLate(false)
    try {
      localStorage.removeItem(key)
    } catch {
      /* private browsing */
    }
  }, [key])

  // The newest save, for the timers and the page's own events.
  const again = useRef<() => Promise<void>>(async () => {})
  const save = useCallback(async () => {
    cancel()
    if (!dirty.current) return
    const mine = latest.current
    const a = await saveJourney(date, { op: 'readings', ...mine })
    if (a.ok && latest.current === mine) clear()
    else if (a.offline && latest.current === mine) {
      setLate(true)
      // Again on its own; the newest reading is what gets sent.
      timer.current = setTimeout(() => void again.current(), RETRY_MS)
    }
    if (a.journey !== undefined) adopt(a.journey)
  }, [adopt, cancel, clear, date])
  useEffect(() => {
    again.current = save
  }, [save])

  const set = useCallback(
    (part: Partial<Readings>) => {
      const next = { ...latest.current, ...part }
      latest.current = next
      dirty.current = true
      setValue(next)
      try {
        localStorage.setItem(key, JSON.stringify(next))
      } catch {
        /* private browsing */
      }
      cancel()
      timer.current = setTimeout(() => void again.current(), SAVE_AFTER_MS)
    },
    [cancel, key],
  )

  // Readings typed here before that never reached the server.
  useEffect(() => {
    if (sent) return
    const t = setTimeout(() => {
      try {
        const kept = JSON.parse(localStorage.getItem(key) ?? 'null') as Readings | null
        if (kept && !dirty.current) set(kept)
      } catch {
        /* nothing kept */
      }
    }, 0)
    return () => clearTimeout(t)
  }, [key, sent, set])
  useEffect(() => {
    const now = () => void again.current()
    window.addEventListener('pagehide', now)
    window.addEventListener('online', now)
    return () => {
      window.removeEventListener('pagehide', now)
      window.removeEventListener('online', now)
      // Moving to another day or page: save what was just typed.
      now()
    }
  }, [])

  return { value: sent ? readingsOf(journey) : value, late, set, flush: save, cancel, clear }
}

function Odometer({ label, hint, value, late, disabled, onChange, onLeave }: { label: string; hint: string; value: number | null; late: boolean; disabled: boolean; onChange: (v: number | null) => void; onLeave: () => void }) {
  return (
    <label className={s.reading}>
      <span>
        <b>{label}</b>
        <small className={late ? s.late : undefined}>{late ? 'Not saved yet. We’ll try again when you’re online.' : hint}</small>
      </span>
      <div className={s.box}>
        <input
          inputMode="numeric"
          autoComplete="off"
          placeholder="00000"
          value={value ?? ''}
          disabled={disabled}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '').slice(0, 6)
            onChange(digits ? Number(digits) : null)
          }}
          onBlur={onLeave}
        />
        <em>km</em>
      </div>
    </label>
  )
}

/** One line per job with money to take in cash. */
function Cash({ day }: { day: MyDay }) {
  const rows = day.jobs.flatMap((j) => (j.money.due || j.money.cashIn ? [{ j, amount: j.money.due || j.money.cashIn, got: !j.money.due }] : []))
  if (!rows.length) return null
  const total = rows.reduce((a, x) => a + x.amount, 0)
  const got = rows.reduce((a, x) => a + (x.got ? x.amount : 0), 0)
  return (
    <section className={s.cashbox}>
      <div className={s.cashHead}>
        <div>
          <h2>Cash collected</h2>
          <p>{got === total ? 'All cash is in.' : `${aed(total - got)} still to collect`}</p>
        </div>
        <strong>
          {aed(got)}
          <small>of {aed(total)}</small>
        </strong>
      </div>
      {rows.map(({ j, amount, got }) => (
        <div key={j.id} className={s.cashRow}>
          <div>
            <b>{j.car}</b>
            <span>
              {j.customer} · {j.time}
            </span>
          </div>
          <b>{aed(amount)}</b>
          <em className={got ? s.in : undefined}>{got ? 'Collected' : 'Not yet'}</em>
        </div>
      ))}
    </section>
  )
}
