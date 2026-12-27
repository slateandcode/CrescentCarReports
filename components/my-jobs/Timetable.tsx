'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { Banknote, Copy, Loader2, Navigation, Phone } from 'lucide-react'
import { startSessionReport } from '@/app/(app)/reports/session-actions'
import { OnMyWay } from '@/components/today/OnMyWay'
import { useStartJob } from '@/components/today/useStartJob'
import { toneOf } from '@/components/bookings/v2/laneTones'
import { formatMinutes, hmToMinutes } from '@/lib/booking-types'
import type { Contact, MyDay, MyJob, MyPossibleJob } from '@/lib/my-day'
import { cn } from '@/lib/utils'
import s from './my-jobs.module.css'

const STEP = 15
const aed = (n: number) => `AED ${n.toLocaleString('en-AE')}`
const first = (name: string) => name.trim().split(/\s+/)[0] || name

type Item = { start: number; end: number; at: number; job: MyJob | null; unpaid: MyPossibleJob | null }

/** The day top to bottom: when to drive, wait and work. A job that overlaps the one before it is drawn right after it. */
function layout(jobs: MyJob[], unpaid: MyPossibleJob[]): Item[] {
  let busy = 0
  return [...jobs.map((job) => ({ job, unpaid: null })), ...unpaid.map((u) => ({ job: null, unpaid: u }))]
    .map((x) => ({ ...x, at: hmToMinutes((x.job ?? x.unpaid)!.slot) || 0 }))
    .sort((a, b) => a.at - b.at)
    .map((x) => {
      const start = Math.max(Math.floor(x.at / STEP) * STEP, busy)
      busy = start + Math.ceil((x.job ?? x.unpaid)!.minutes / STEP) * STEP
      return { ...x, start, end: busy }
    })
}

export function Timetable({ day, name, unpaid, skip }: { day: MyDay; name: string; unpaid: MyPossibleJob[]; skip: ((id: string) => void) | null }) {
  const items = layout(day.jobs, unpaid)
  const from = items.length ? Math.floor((items[0].start - 60) / 60) * 60 : 9 * 60
  const to = items.length ? Math.ceil((items[items.length - 1].end + 60) / 60) * 60 : 18 * 60
  const row = (min: number) => (min - from) / STEP + 2
  const span = (a: number, b: number) => ({ gridRow: `${row(a)} / ${row(b)}` })
  const hours = Array.from({ length: (to - from) / 60 }, (_, i) => from + i * 60)
  const n = day.jobs.length

  /** The gap before an item: an hour's drive out from home for the first, else what is left since the one before. */
  const gap = (x: Item, i: number) => {
    const prev = items[i - 1]
    const a = prev ? prev.end : x.start - 60
    if (a >= x.start || !n) return null
    if (x.unpaid)
      return (
        <Drive key={`d${i}`} style={span(a, x.start)} title={x.unpaid.followUp === 'customer' ? 'Wait · follow up with the customer' : 'Wait · ask the manager'}>
          The {x.unpaid.time} job is not paid yet
        </Drive>
      )
    const leg = x.job!.leg
    const wait = prev && x.start - a >= 45 ? ', then wait nearby' : ''
    // The plan's drive is from the job before, not from an unpaid one in between.
    const plan = !leg || prev?.unpaid ? '' : prev ? ` · ${leg.driveMin} min drive` : ` · leave by ${formatMinutes(leg.leaveMin)}`
    return (
      <Drive key={`d${i}`} style={span(a, x.start)} title={`Drive to ${x.job!.area}${wait}`} tight={Boolean(plan && leg?.tight)}>
        {prev ? `${formatMinutes(a)} – ${formatMinutes(x.at)}` : `Arrive by ${formatMinutes(x.at)}`}
        {plan}
      </Drive>
    )
  }

  return (
    <div className={s.tt} style={{ gridTemplateRows: `auto repeat(${(to - from) / STEP}, minmax(var(--q), auto))` }}>
      <div className={cn(s.th, s.timeH)}>TIME</div>
      <div className={cn(s.th, s.person)}>
        <div>
          <span className={cn(s.pill, toneOf(day.tone).pill)}>● {first(name)}</span>{' '}
          <em>
            ({day.monthJobs} job{day.monthJobs === 1 ? '' : 's'} this month)
          </em>
        </div>
        <p>
          {n} job{n === 1 ? '' : 's'} on this day
        </p>
      </div>
      {hours.map((m) => (
        <Hour key={m} min={m} row={row(m)} />
      ))}
      {!items.length && (
        <div className={s.noneDay} style={{ gridRow: '2 / span 4' }}>
          No jobs on this day
        </div>
      )}
      {items.map((x, i) => [
        gap(x, i),
        x.job ? (
          <JobCard key={x.job.id} job={x.job} today={day.today} name={first(name)} style={span(x.start, x.end)} />
        ) : (
          <PendingCard key={x.unpaid!.id} job={x.unpaid!} skip={skip} style={span(x.start, x.end)} />
        ),
      ])}
      {n > 0 && (
        <Drive style={span(items[items.length - 1].end, items[items.length - 1].end + 60)} title="Drive home">
          From {formatMinutes(items[items.length - 1].end)}
        </Drive>
      )}
    </div>
  )
}

function Hour({ min, row }: { min: number; row: number }) {
  const h = Math.floor(min / 60)
  return (
    <>
      <div className={s.hr} style={{ gridRow: `${row} / span 4` }}>
        {((h + 11) % 12) + 1}
        <small> {h % 24 < 12 ? 'AM' : 'PM'}</small>
      </div>
      <div className={s.line} style={{ gridRow: `${row} / span 4` }} />
    </>
  )
}

function Drive({ title, tight = false, style, children }: { title: string; tight?: boolean; style: React.CSSProperties; children: React.ReactNode }) {
  return (
    <div className={s.drive} style={style}>
      <b>↗ {title}</b>
      <span className={tight ? s.tight : undefined}>{children}</span>
    </div>
  )
}

/** The rows a job and an unpaid booking share. */
function Card({ job, style, pending = false, under, money, acts, notes, extras }: { job: MyJob | MyPossibleJob; style: React.CSSProperties; pending?: boolean; under?: React.ReactNode; money: Money; acts: React.ReactNode; notes?: React.ReactNode; extras?: React.ReactNode }) {
  const b2b = 'b2bName' in job ? job.b2bName : null
  return (
    <article className={cn(s.job, pending && s.pending)} style={style}>
      <div className={s.top}>
        <strong>{job.time}</strong>
        <span className={s.end}>{formatMinutes(hmToMinutes(job.slot) + job.minutes)}</span>
      </div>
      {under}
      <div className={s.main}>
        <b>{job.car}</b>
        <span>{job.customer}</span>
      </div>
      <div className={s.grid}>
        <Person label="Buyer" contact={job.buyer} />
        <Person label="Seller" contact={job.seller} />
        <div className={s.f}>
          <small>{money.label ?? 'Payment'}</small>
          <div className={cn(s.money, money.collect && s.cash)}>
            <b>{money.title}</b>
            <span>{money.sub}</span>
          </div>
        </div>
        <div className={s.acts}>{acts}</div>
      </div>
      {notes}
      <div className={s.foot}>
        <span className={cn(s.pack, b2b && s.alpha)}>{b2b ?? job.packageName}</span>
        {extras}
        <span className={s.loc}>⌖ {job.area}</span>
      </div>
    </article>
  )
}

function Person({ label, contact }: { label: string; contact: Contact }) {
  if (!contact.shown)
    return (
      <div className={s.f}>
        <small>{label}</small>
        <div className={cn(s.row, s.none)}>Not added yet</div>
      </div>
    )
  return (
    <div className={s.f}>
      <small>{label}</small>
      <div className={s.row}>
        <b>{contact.shown}</b>
        {contact.dial && (
          <>
            <a className={s.ic} aria-label={`Call ${label.toLowerCase()}`} href={`tel:+${contact.dial}`}>
              <Phone size={16} />
            </a>
            <a className={s.ic} aria-label={`WhatsApp ${label.toLowerCase()}`} target="_blank" rel="noopener" href={`https://wa.me/${contact.dial}`}>
              <WhatsApp />
            </a>
          </>
        )}
      </div>
    </div>
  )
}

interface Money {
  label?: string
  title: string
  sub: string
  /** Shown in yellow: cash to take from the customer. */
  collect?: boolean
}
function moneyOf(job: MyJob): Money {
  const { kind, price, deposit, due, cashIn } = job.money
  if (job.training) return { label: 'Training', title: `With ${first(job.training.mainName)}`, sub: 'Nothing to collect' }
  if (cashIn) return { title: `${aed(cashIn)} collected`, sub: 'Cash received' }
  if (due) return { title: `Collect ${aed(due)}`, sub: kind === 'deposit' ? `Cash · ${aed(deposit)} deposit paid by card` : 'Cash', collect: true }
  if (kind === 'invoice') return { title: `Invoice to ${job.b2bName ?? 'the customer'}`, sub: 'Nothing to collect' }
  return { title: `${aed(price)} paid`, sub: `${kind === 'bank_transfer' ? 'Bank transfer' : 'Card'} · nothing to collect` }
}

const BUSY = <Loader2 size={16} className="animate-spin" />

function JobCard({ job, today, name, style }: { job: MyJob; today: string; name: string; style: React.CSSProperties }) {
  const own = useStartJob({ ...job, cashDue: job.money.due || null }, today)
  const training = useTrainingStart(job)
  const start = job.training ? training : own
  const [copied, setCopied] = useState(false)
  const { done } = start
  const balanceLink = job.money.kind === 'deposit' && job.money.due > 0
  const lateCash = done && job.money.due > 0
  const onMyWay = job.date === today && !done && Boolean(job.buyer.dial || job.seller.dial)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(job.payLink)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      window.prompt('Copy the balance link', job.payLink)
    }
  }

  return (
    <Card
      job={job}
      style={style}
      money={moneyOf(job)}
      acts={
        <>
          <a className={s.nav} target="_blank" rel="noopener" href={job.navigateUrl}>
            <Navigation size={16} />
            Navigate
          </a>
          {start.href ? (
            <Link className={cn(s.start, s.going)} href={start.href}>
              {start.label}
            </Link>
          ) : (
            <button type="button" className={cn(s.start, (job.reportId || start.disabled) && s.going)} onClick={start.press} disabled={start.pending || start.disabled}>
              {start.pending && BUSY}
              {start.label}
            </button>
          )}
          {start.dialog}
        </>
      }
      notes={
        <>
          {start.error && (
            <p className={s.err} role="alert" style={{ margin: 0 }}>
              {start.error}
            </p>
          )}
          {job.notes && <p className={s.note}>{job.notes}</p>}
        </>
      }
      extras={
        (onMyWay || balanceLink || lateCash) && (
          <div className={s.extras}>
            {lateCash && (
              <button type="button" className={s.extra} onClick={start.askCash}>
                <Banknote size={15} /> Cash collected
              </button>
            )}
            {onMyWay && <OnMyWay job={job} inspector={name} className={s.extra} />}
            {balanceLink && (
              <button type="button" className={s.extra} onClick={copy}>
                <Copy size={14} /> {copied ? 'Copied' : 'Copy balance link'}
              </button>
            )}
          </div>
        )
      }
    />
  )
}

/** A trainee writes their own report on a colleague's job: the same button, with nothing to collect. */
function useTrainingStart(job: MyJob): ReturnType<typeof useStartJob> {
  const [error, setError] = useState<string | null>(null)
  const [pending, begin] = useTransition()
  const done = job.reportStatus === 'completed'
  return {
    label: done ? 'View my report' : job.reportId ? 'Continue my report' : 'Start my report',
    done,
    href: job.reportId ? `/reports/${job.reportId}/${done ? 'preview' : 'edit'}` : null,
    disabled: false,
    press: () =>
      begin(async () => {
        setError(null)
        // Success redirects into the editor, so a result means it didn't.
        const r = await startSessionReport(job.training!.sessionId, { cashCollected: false }).catch(() => ({ ok: false, error: 'Could not reach the server. Check your connection and try again.' }))
        if (r && !r.ok) setError(r.error ?? 'Could not start the report.')
      }),
    askCash: () => {},
    pending,
    error,
    dialog: null,
  }
}

function PendingCard({ job, skip, style }: { job: MyPossibleJob; skip: ((id: string) => void) | null; style: React.CSSProperties }) {
  return (
    <Card
      job={job}
      style={style}
      pending
      under={
        <div className={s.prow}>
          <span className={s.tag}>{job.state === 'fpw' ? 'First Paid Wins' : 'Pending payment'}</span>
          {skip && (
            <button type="button" className={s.skip} onClick={() => skip(job.id)}>
              Skip
            </button>
          )}
        </div>
      }
      money={{ title: `${aed(job.price)} not paid`, sub: job.followUp === 'customer' ? 'Link sent · follow up' : 'Link sent · wait for manager' }}
      acts={
        <>
          <button type="button" className={s.nav} disabled>
            <Navigation size={16} />
            Navigate
          </button>
          <button type="button" className={s.start} disabled>
            Start report
          </button>
        </>
      }
    />
  )
}

function WhatsApp() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="#25D366" aria-hidden="true">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
    </svg>
  )
}
