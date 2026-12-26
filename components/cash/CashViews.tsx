import { ChevronDown } from 'lucide-react'
import { OVERDUE_DAYS, finalizeBlocker, type CashBook } from '@/lib/cash'
import type { CashHands, HeldJob } from '@/lib/cash-passes'
import type { MonthClose } from '@/lib/month-close'
import { cn } from '@/lib/utils'
import { Avatar } from './CashParts'
import { JobRow, aedExact, plural, sumOwed } from './CashRow'
import { CashCloseButton, ReceiveButton, RecordJobReceived } from './CashForms'
import { PassList, PassPanel } from './PassList'

/**
 * Cash control (client brief, 22 Dec 2026): what the team has now, what was
 * handed to the CEO, and one folded block per person with the cash in their
 * hands. A job received, finalized months and the month close work as before.
 */

const finalizedOn = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Dubai' })

interface Powers {
  viewerId: string
  /** Receipts can be recorded (not in a finalized month, and the database has them). */
  receiving: boolean
}

export function CashControlView({ book, hands, today, close, closeAvailable, tooEarly, viewerId }: { book: CashBook; hands: CashHands; today: string; close: MonthClose | null; closeAvailable: boolean; tooEarly: string | null; viewerId: string }) {
  const t = book.totals
  const label = book.month.label
  const powers: Powers = { viewerId, receiving: book.receiving && !close }
  const total = sumOwed(hands.held)
  const late = hands.held.filter((j) => j.overdue)
  const toMe = hands.passes.filter((p) => p.toId === viewerId && p.status === 'waiting')
  // Waiting for the CEO is shown above, so the history starts once it is received.
  const history = hands.passes.filter((p) => !(p.toCeo && p.status === 'waiting'))
  // Everyone who can hold cash, and anyone else with cash or handovers this month (not a trainee with nothing).
  const people = book.people.filter(
    (p) => p.jobs.length > 0 || hands.receivers.some((r) => r.id === p.id) || hands.held.some((j) => j.holderId === p.id) || hands.passes.some((x) => x.fromId === p.id),
  )
  // Anyone holding cash who isn't an active inspector any more still gets a block.
  const listed = new Set(people.map((p) => p.id))
  const extra = [...new Set(hands.held.map((j) => j.holderId))].filter((id) => !listed.has(id)).map((id) => ({ id, name: hands.passes.find((p) => p.toId === id)?.toName ?? 'Unassigned' }))
  const blocker = closeAvailable ? (tooEarly ?? finalizeBlocker(t)) : 'Finalizing isn’t available yet.'
  const line = `Collected ${aedExact(t.collected)} · Received ${aedExact(t.received)} · Not received ${aedExact(t.shouldHave)}${t.short > 0 ? ` · Short ${aedExact(t.short)}` : ''}`

  return (
    <>
      <section aria-label="Cash with the team" className="rounded-card-lg border border-border bg-card px-4 py-4 sm:px-5">
        <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary">With the team now</p>
        <p className="mt-0.5 text-[28px] font-semibold leading-tight tracking-tight tabular-nums text-text-primary">{aedExact(total)}</p>
        <p className="mt-0.5 text-[12px] text-text-secondary">{hands.held.length ? plural(hands.held.length, 'job') : 'Nothing with the team'}</p>
        {late.length > 0 && (
          <p className="mt-1 text-[12px] font-semibold tabular-nums text-fail">
            {aedExact(sumOwed(late))} over {OVERDUE_DAYS} days · {plural(late.length, 'job')}
          </p>
        )}
      </section>

      {toMe.length > 0 && <PassPanel title="Cash to receive" sub="Handed to you. Mark received once you have the cash." list={toMe} mode="in" viewerId={viewerId} attention />}

      {[...people, ...extra].map((p, i) => (
        <PersonBlock key={p.id} id={p.id} name={p.name} book={book} hands={hands} today={today} powers={powers} accent={i === 0 ? 'border-l-accent' : 'border-l-attention'} />
      ))}

      {hands.ready && (
        <details className="group min-w-0 overflow-hidden rounded-card-lg border border-border bg-card">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-subtle/50 sm:px-5 [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-2 text-[15px] font-semibold text-text-primary">
              Handover history
              <span className="rounded-full bg-subtle px-2 py-[2px] text-[11.5px] font-semibold tabular-nums text-text-secondary">{history.length}</span>
            </span>
            <ChevronDown size={18} className="text-text-secondary transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="border-t border-border">
            {history.length ? <PassList list={history} mode="all" viewerId={viewerId} /> : <p className="px-4 py-5 text-center text-[12.5px] text-text-secondary sm:px-5">No handovers yet.</p>}
          </div>
        </details>
      )}

      <section
        aria-label={`${label} cash close`}
        className={cn(
          'flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-card-lg border px-4 py-3.5 sm:px-5',
          close ? 'border-chart-positive/40 bg-pass-muted' : 'border-border bg-card',
        )}
      >
        <div className="min-w-0 max-w-2xl">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold tracking-[0.05em]', close ? 'bg-chart-positive/15 text-chart-positive' : 'bg-subtle text-text-secondary')}>
              {close ? 'FINALIZED' : 'DRAFT'}
            </span>
            <span className="text-[14px] font-semibold text-text-primary">{label} cash</span>
            {close && <span className="text-[12.5px] text-text-secondary">· Finalized {finalizedOn(close.finalizedAt)}</span>}
          </p>
          <p className="mt-1 text-[12.5px] leading-snug text-text-secondary">
            {close ? 'Locked — no receipts or changes until it’s reopened. Reopening keeps the receipts.' : 'Finalize once every cash job of the month is collected and received.'}
          </p>
        </div>
        <CashCloseButton
          month={book.month.month}
          monthLabel={label}
          finalized={Boolean(close)}
          blocker={blocker}
          confirmText={
            close
              ? `Reopen ${label} cash? It goes back to Draft: receipts can be recorded again.`
              : `Finalize ${label} cash? ${line}. Every person’s balance is clear. This locks the month until it’s reopened.`
          }
        />
      </section>
    </>
  )
}

/** One person, folded: the cash in their hands by who collected it, then what they passed on. */
function PersonBlock({ id, name, book, hands, today, powers, accent }: { id: string; name: string; book: CashBook; hands: CashHands; today: string; powers: Powers; accent: string }) {
  const jobs = hands.held.filter((j) => j.holderId === id)
  const given = hands.passes.filter((p) => p.fromId === id)
  // "Handed AED 897 to Khalid"; to the CEO only while it waits (once received it's no longer with the team).
  const line = [...new Set(given.map((p) => p.toId))].flatMap((to) =>
    (['received', 'waiting'] as const).flatMap((status) => {
      const list = given.filter((p) => p.toId === to && p.status === status)
      if (!list.length || (list[0].toCeo && status === 'received')) return []
      return [` · Handed ${aedExact(Math.round(list.reduce((a, p) => a + p.amount, 0) * 100) / 100)} to ${list[0].toName}${status === 'waiting' ? ', waiting' : ''}`]
    }),
  )
  const passedOn = given.filter((p) => !p.toCeo)
  const groups: { title: string; jobs: HeldJob[] }[] = [
    { title: `Collected by ${name}`, jobs: jobs.filter((j) => !j.from) },
    ...[...new Map(jobs.flatMap((j) => (j.from ? [[j.from.id, j.from.name] as const] : []))).entries()].map(([from, fromName]) => ({ title: `Collected from ${fromName}`, jobs: jobs.filter((j) => j.from?.id === from) })),
  ].filter((g) => g.jobs.length > 0)

  return (
    <details className={cn('group min-w-0 overflow-hidden rounded-card-lg border border-l-4 border-border bg-card', accent)}>
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-subtle/50 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-center gap-3">
          <Avatar name={name} />
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold leading-tight text-text-primary">{name}</span>
            <span className="mt-0.5 block text-[12px] text-text-secondary">
              {jobs.length ? `${plural(jobs.length, 'job')} in hand` : 'Nothing in hand'}
              {line.join('')}
            </span>
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2.5">
          <span className="text-[15px] font-semibold tabular-nums text-text-primary">{aedExact(sumOwed(jobs))}</span>
          <ChevronDown size={18} className="text-text-secondary transition-transform group-open:rotate-180" aria-hidden />
        </span>
      </summary>
      <div className="border-t border-border">
        {powers.receiving && jobs.length > 0 && (
          <div className="px-4 py-3 sm:px-5">
            <ReceiveButton
              personId={id}
              name={name}
              month={book.month.month}
              monthLabel={book.month.label}
              owed={sumOwed(jobs)}
              jobs={jobs.map((j) => ({ id: j.id, customer: j.customer, when: j.when, owed: j.owed, amount: j.amount, collectedDay: j.collectedDay }))}
              today={today}
            />
          </div>
        )}
        {jobs.length === 0 ? (
          <p className="px-4 py-5 text-center text-[12.5px] text-text-secondary sm:px-5">No cash on hand.</p>
        ) : (
          groups.map((g) => (
            <div key={g.title} className="border-t border-border first:border-t-0">
              <p className="flex items-center justify-between gap-3 bg-subtle/60 px-4 py-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary sm:px-5">
                <span>{g.title}</span>
                <span className="normal-case tabular-nums tracking-normal">
                  {aedExact(sumOwed(g.jobs))} · {plural(g.jobs.length, 'job')}
                </span>
              </p>
              <ul className="divide-y divide-border border-t border-border">
                {g.jobs.map((j) => (
                  <JobRow key={j.id} job={j} action={powers.receiving ? <RecordJobReceived personId={id} month={book.month.month} bookingId={j.id} owed={j.owed} today={today} /> : undefined} />
                ))}
              </ul>
            </div>
          ))
        )}
        {passedOn.length > 0 && (
          <div className="border-t border-border">
            <p className="bg-subtle/60 px-4 py-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary sm:px-5">Handed over by {name}</p>
            <PassList list={passedOn} mode="out" viewerId={powers.viewerId} />
          </div>
        )}
      </div>
    </details>
  )
}
