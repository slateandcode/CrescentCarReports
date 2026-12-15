import Link from 'next/link'
import { ArrowRight, ChevronDown, Eye } from 'lucide-react'
import { Stat, StatGroup } from '@/components/marketing/ui'
import { OVERDUE_DAYS, dubaiDateTime, dubaiDayOf, finalizeBlocker, shortDay, type BookJob, type BookPerson, type BookReceipt, type CashBook } from '@/lib/cash'
import type { MonthClose } from '@/lib/month-close'
import { monthHref } from '@/lib/period-href'
import { cn } from '@/lib/utils'
import { Avatar, LotChip, aedExact, aedTile, jobWhen, numExact } from './CashParts'
import { CashCloseButton, MarkCollectedButton, ReceiveButton, RecordJobReceived, UndoCollectionButton, UndoReceiptButton, type OwedJobView } from './CashForms'

/**
 * Cash control (client mockup v591): one card per person with what they
 * should have — cash collected minus what the CEO received — and their cash
 * jobs. Only the CEO receives cash and finalizes the month; the admin sees
 * the same overview read-only; inspectors and trainees see their own cash
 * ("My cash").
 */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const finalizedOn = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Dubai' })

/** What a viewer may do on the page. */
interface Powers {
  /** The CEO: receive cash, undo receipts and collections. */
  ceo: boolean
  /** The month is finalized: nothing changes until it's reopened. */
  locked: boolean
  /** Receipts can be recorded at all (preview mode for now). */
  receiving: boolean
  /** Who is looking (marks their own jobs collected). */
  viewerId: string
}

// ── The CEO and the admin ────────────────────────────────────────────────────

/**
 * The team overview. `viewer` null = the CEO (receives, undoes, finalizes);
 * an id = the admin (v591: everyone's cash, read-only — his own card first,
 * and he can only mark his own jobs collected, like any inspector).
 */
export function CashControlView({ book, today, close, closeAvailable, tooEarly, viewer = null }: { book: CashBook; today: string; close: MonthClose | null; closeAvailable: boolean; tooEarly: string | null; viewer?: string | null }) {
  const t = book.totals
  const readOnly = viewer !== null
  const powers: Powers = { ceo: !readOnly, locked: Boolean(close), receiving: book.receiving, viewerId: viewer ?? '' }
  const people = readOnly ? [...book.people].sort((a, b) => Number(b.id === viewer) - Number(a.id === viewer)) : book.people
  const blocker = closeAvailable ? (tooEarly ?? finalizeBlocker(t)) : 'Finalizing isn’t available yet.'
  const label = book.month.label
  const line = `Collected ${aedTile(t.collected)} · Received ${aedTile(t.received)} · Not received ${aedTile(t.shouldHave)}${t.short > 0 ? ` · Short ${aedTile(t.short)}` : ''}`

  return (
    <>
      <StatGroup cols={4}>
        <Stat label="Cash collected" value={aedTile(t.collected)} note={`${plural(t.jobs, 'cash job')}${t.toCollectJobs ? ` · ${t.toCollectJobs} more not collected yet` : ''}`} />
        <Stat label={`Received by ${book.ceoName}`} value={aedTile(t.received)} note={t.short > 0 ? `${plural(t.receipts, 'receipt')} · ${aedTile(t.short)} short` : plural(t.receipts, 'receipt')} />
        <Stat label="Cash with team now" value={aedTile(t.shouldHave)} note={t.shouldHave > 0 ? 'Not received yet' : 'All received'} />
        <Stat
          label={`Overdue · over ${OVERDUE_DAYS} days`}
          value={aedTile(t.overdue)}
          note={t.overdueJobs ? plural(t.overdueJobs, 'job') : 'Nothing overdue'}
          tone={t.overdue > 0 ? 'fail' : undefined}
        />
      </StatGroup>

      {readOnly && (
        <p className="flex items-start gap-2.5 rounded-card-lg border border-border bg-subtle/60 px-4 py-3 text-[13px] leading-snug text-text-secondary">
          <Eye size={16} className="mt-px shrink-0 text-text-primary" aria-hidden />
          <span>
            <span className="font-semibold text-text-primary">View only.</span> Only {book.ceoName} records cash received and finalizes the month.
          </span>
        </p>
      )}

      <Elsewhere book={book} whose="the team" />

      {people.length === 0 ? (
        <p className="rounded-card-lg border border-border bg-card px-5 py-10 text-center text-[13px] text-text-secondary">No inspectors yet.</p>
      ) : (
        <div className="grid items-start gap-3 sm:gap-4 lg:grid-cols-3">
          {people.map((p) => (
            <PersonCard key={p.id} person={p} book={book} today={today} powers={powers} you={readOnly && p.id === viewer} />
          ))}
        </div>
      )}

      {/* Finalize month (v591): his bar showed Finalize and Reopen at once, and a bright disabled button. Ours shows one state. */}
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
            {close && (
              <span className="text-[12.5px] text-text-secondary">· Finalized {finalizedOn(close.finalizedAt)}</span>
            )}
          </p>
          <p className="mt-1 text-[12.5px] leading-snug text-text-secondary">
            {readOnly
              ? close
                ? `Locked — ${book.ceoName} finalized it.`
                : `${book.ceoName} finalizes it once every cash job of the month is collected and received.`
              : close
                ? 'Locked — no receipts or changes until it’s reopened. Reopening keeps the receipts.'
                : 'Finalize once every cash job of the month is collected and received.'}
          </p>
          <p className="mt-1 text-[12.5px] font-medium tabular-nums text-text-primary">{line}</p>
        </div>
        {!readOnly && (
          <CashCloseButton
            month={book.month.month}
            monthLabel={label}
            finalized={Boolean(close)}
            blocker={blocker}
            confirmText={
              close
                ? `Reopen ${label} cash? It goes back to Draft: receipts can be recorded and undone again.`
                : `Finalize ${label} cash? ${line}. Every person’s balance is clear. This locks the month until it’s reopened.`
            }
          />
        )}
      </section>
    </>
  )
}

// ── Inspectors and trainees ──────────────────────────────────────────────────

export function MyCashView({ book, today, close, viewerId }: { book: CashBook; today: string; close: MonthClose | null; viewerId: string }) {
  const me = book.people[0]
  const powers: Powers = { ceo: false, locked: Boolean(close), receiving: false, viewerId }
  if (!me)
    return <p className="rounded-card-lg border border-border bg-card px-5 py-10 text-center text-[13px] text-text-secondary">No cash jobs for you in {book.month.label}.</p>
  return (
    <>
      <StatGroup cols={3}>
        <Stat
          label="I should have"
          value={aedTile(me.shouldHave)}
          note={me.overdue > 0 ? `${aedTile(me.overdue)} over ${OVERDUE_DAYS} days` : me.shouldHave > 0 ? `Hand it to ${book.ceoName}` : 'Nothing to hand over'}
          tone={me.overdue > 0 ? 'fail' : undefined}
        />
        <Stat label="Cash collected" value={aedTile(me.collected)} note={`${plural(me.jobs.filter((j) => j.collectedAt).length, 'cash job')}${me.toCollectJobs ? ` · ${me.toCollectJobs} more not collected yet` : ''}`} />
        <Stat label={`Received by ${book.ceoName}`} value={aedTile(me.received)} note={me.short > 0 ? `${plural(me.receipts.length, 'receipt')} · ${aedTile(me.short)} short` : plural(me.receipts.length, 'receipt')} />
      </StatGroup>

      <Elsewhere book={book} whose="you" />

      {close && (
        <p className="rounded-card-lg border border-chart-positive/40 bg-pass-muted px-4 py-3 text-[12.5px] text-text-secondary">
          <span className="font-semibold text-text-primary">{book.month.label} cash is finalized</span> · {book.ceoName} closed it on {finalizedOn(close.finalizedAt)}.
        </p>
      )}

      <PersonCard person={me} book={book} today={today} powers={powers} self />
    </>
  )
}

// ── Shared pieces ────────────────────────────────────────────────────────────

/** Cash from other months still out — finalizing works month by month, so it is pointed to, not mixed in. */
function Elsewhere({ book, whose }: { book: CashBook; whose: string }) {
  if (!book.elsewhere.length) return null
  return (
    <div className="flex flex-col gap-1.5 rounded-card-lg border border-attention/40 bg-attention-muted px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4">
      <p className="text-[13px] font-medium text-text-primary">Other months still with {whose}:</p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {book.elsewhere.map((e) => (
          <li key={e.month}>
            <Link href={monthHref(e.month, '/cash')} className="inline-flex min-h-9 items-center gap-1 text-[13px] font-semibold tabular-nums text-text-primary hover:underline">
              {e.label} · {aedTile(e.amount)} <ArrowRight size={14} aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** One person: what they should have, then their cash jobs and the receipts (both fold away). */
function PersonCard({ person: p, book, today, powers, self = false, you = false }: { person: BookPerson; book: CashBook; today: string; powers: Powers; self?: boolean; you?: boolean }) {
  const done = p.jobs.filter((j) => j.collectedAt)
  const owedJobs: OwedJobView[] = done
    .filter((j) => j.owed > 0)
    .map((j) => ({ id: j.id, customer: j.customer, when: jobWhen(j.date, j.slotTime), owed: j.owed, amount: j.amount, collectedDay: dubaiDayOf(j.collectedAt!) }))
  const canReceive = powers.ceo && powers.receiving && !powers.locked
  const clear = p.shouldHave <= 0

  return (
    <section aria-label={self ? 'My cash' : p.name} className="min-w-0 overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="px-4 pb-4 pt-4 sm:px-5">
        {!self && (
          <div className="mb-3 flex items-center gap-3">
            <Avatar name={p.name} />
            <div className="min-w-0">
              <p className="flex min-w-0 items-center gap-2 text-[15px] font-semibold leading-tight text-text-primary">
                <span className="truncate">{p.name}</span>
                {you && <span className="shrink-0 rounded-full bg-subtle px-2 py-[2px] text-[11px] font-semibold text-text-secondary">You</span>}
              </p>
              <p className="mt-0.5 text-[12px] text-text-secondary">
                {p.manager ? 'Admin · ' : ''}
                {plural(p.jobs.length, 'cash job')}
              </p>
            </div>
          </div>
        )}
        <div className={cn('rounded-xl border px-3.5 py-3', clear ? 'border-border bg-subtle/60' : 'border-attention/40 bg-attention-muted')}>
          <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary">{self ? 'I should have' : 'Should have'}</p>
          <p className="mt-0.5 text-[28px] font-semibold leading-tight tracking-tight tabular-nums text-text-primary">{aedTile(p.shouldHave)}</p>
          <p className="mt-0.5 text-[12px] tabular-nums text-text-secondary">
            Collected {aedExact(p.collected)} · received {aedExact(p.received)}
            {p.short > 0 ? ` · ${aedExact(p.short)} short` : ''}
          </p>
          {p.overdue > 0 && (
            <p className="mt-1 text-[12px] font-semibold tabular-nums text-fail">
              {aedExact(p.overdue)} over {OVERDUE_DAYS} days · {plural(p.overdueJobs, 'job')}
            </p>
          )}
        </div>
        {powers.ceo && !clear && (
          <div className="mt-3">
            {canReceive ? (
              <ReceiveButton personId={p.id} name={p.name} month={book.month.month} monthLabel={book.month.label} owed={p.shouldHave} jobs={owedJobs} today={today} />
            ) : (
              <p className="text-[12px] text-text-secondary">{powers.locked ? `${book.month.label} is finalized — reopen it to record cash.` : 'Recording cash received isn’t available yet.'}</p>
            )}
          </div>
        )}
      </div>

      <Fold title={self ? 'My cash jobs' : 'Cash jobs'} count={p.jobs.length} hint={p.jobs.some((j) => j.owed > 0) ? `${p.jobs.filter((j) => j.owed > 0).length} not received` : null} open={self}>
        {p.jobs.length === 0 ? (
          <p className="px-4 py-6 text-center text-[12.5px] text-text-secondary sm:px-5">No cash jobs in {book.month.label}.</p>
        ) : (
          <ul className="divide-y divide-border">
            {p.jobs.map((j) => (
              <JobRow key={j.id} job={j} person={p} book={book} today={today} powers={powers} />
            ))}
          </ul>
        )}
      </Fold>

      <Fold title={self ? `Received by ${book.ceoName}` : 'Receipts'} count={p.receipts.length} open={self && p.receipts.length > 0}>
        {p.receipts.length === 0 ? (
          <p className="px-4 py-6 text-center text-[12.5px] text-text-secondary sm:px-5">Nothing received in {book.month.label} yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {p.receipts.map((r) => (
              <ReceiptRow key={r.id} receipt={r} book={book} powers={powers} />
            ))}
          </ul>
        )}
      </Fold>
    </section>
  )
}

/** A folding section of a person's card (no JS: <details>). */
function Fold({ title, count, hint = null, open = false, children }: { title: string; count: number; hint?: string | null; open?: boolean; children: React.ReactNode }) {
  return (
    <details className="group border-t border-border" open={open}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-center gap-2 text-[13.5px] font-semibold text-text-primary">
          {title}
          <span className="rounded-full bg-subtle px-2 py-[2px] text-[11.5px] font-semibold tabular-nums text-text-secondary">{count}</span>
        </span>
        <span className="flex items-center gap-2 text-[12px] font-medium text-text-secondary">
          {hint && <span className="whitespace-nowrap">{hint}</span>}
          <ChevronDown size={16} className="transition-transform group-open:rotate-180" aria-hidden />
        </span>
      </summary>
      <div className="border-t border-border">{children}</div>
    </details>
  )
}

/** Status words under a job's amount. */
function StatusLine({ job: j }: { job: BookJob }) {
  if (j.status === 'received') return <span className="text-chart-positive">{j.short > 0 ? `Received · ${aedExact(j.short)} short` : 'Received'}</span>
  if (j.status === 'part')
    return (
      <span className={j.overdue ? 'text-fail' : 'text-text-primary'}>
        AED {numExact(j.received)} of {numExact(j.amount)} received
      </span>
    )
  if (j.status === 'owed') return <span className={j.overdue ? 'text-fail' : 'text-text-secondary'}>{j.overdue ? `Overdue · ${j.ageDays} days` : j.ageDays ? `Not received · ${plural(j.ageDays, 'day')}` : 'Not received'}</span>
  if (j.status === 'to-collect') return <span className="text-attention">Not marked collected</span>
  return <span className="text-text-secondary">Upcoming</span>
}

function JobRow({ job: j, person, book, today, powers }: { job: BookJob; person: BookPerson; book: CashBook; today: string; powers: Powers }) {
  const open = !powers.locked
  const actions: React.ReactNode[] = []
  if (open && powers.ceo && powers.receiving && j.owed > 0)
    actions.push(<RecordJobReceived key="rec" personId={person.id} month={book.month.month} bookingId={j.id} owed={j.owed} today={today} />)
  if (open && j.status === 'to-collect' && (powers.ceo || powers.viewerId === j.personId)) actions.push(<MarkCollectedButton key="col" bookingId={j.id} amount={j.amount} />)
  // Undo collection is for a mistaken tap, caught within a day or so — not on every unpaid job.
  if (open && powers.ceo && j.collectedAt && j.received <= 0 && j.short <= 0 && (j.ageDays ?? 99) <= 2)
    actions.push(<UndoCollectionButton key="undo" bookingId={j.id} customer={j.customer} amount={j.amount} holderName={person.name} collected={dubaiDateTime(j.collectedAt)} />)

  return (
    <li className="px-4 py-3 sm:px-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[13.5px] font-semibold text-text-primary">{j.customer || '–'}</p>
          <p className="mt-0.5 truncate text-[12px] text-text-secondary">{j.car || '–'}</p>
          <p className="mt-0.5 text-[12px] text-text-secondary">
            {jobWhen(j.date, j.slotTime)} ·{' '}
            <Link href={`/bookings/${encodeURIComponent(j.id)}`} className="-my-[11px] inline-block whitespace-nowrap py-[11px] font-medium text-chart-1 hover:underline">
              {j.id}
            </Link>
          </p>
          {(j.deposit || j.cancelled) && (
            <p className="mt-1 flex flex-wrap gap-1.5">
              {j.deposit && <LotChip kind="deposit" />}
              {j.cancelled && <LotChip kind="cancelled" />}
            </p>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[13.5px] font-semibold tabular-nums text-text-primary">{aedExact(j.amount)}</p>
          <p className="mt-0.5 whitespace-nowrap text-[12px] font-medium tabular-nums">
            <StatusLine job={j} />
          </p>
        </div>
      </div>
      {actions.length > 0 && <div className="mt-1.5 flex flex-wrap items-center justify-end gap-x-2">{actions}</div>}
    </li>
  )
}

function ReceiptRow({ receipt: r, book, powers }: { receipt: BookReceipt; book: CashBook; powers: Powers }) {
  const undo = powers.ceo && powers.receiving && !powers.locked && r.direct
  return (
    <li className="flex items-start justify-between gap-3 px-4 py-3 sm:px-5">
      <div className="min-w-0">
        <p className="text-[13.5px] font-semibold text-text-primary">
          {shortDay(r.date)}
          {r.via ? <span className="font-medium text-text-secondary"> · via {r.via}</span> : null}
        </p>
        <p className="mt-0.5 text-[12px] text-text-secondary">
          {r.jobs.length === 1 ? `For ${r.jobs[0].id}` : `For ${r.jobs.length} jobs, oldest first`}
        </p>
        {r.note && <p className="mt-0.5 break-words text-[12px] italic text-text-secondary">“{r.note}”</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end">
        <p className="text-[13.5px] font-semibold tabular-nums text-text-primary">{aedExact(r.amount)}</p>
        {undo && <UndoReceiptButton receiptId={r.id} month={book.month.month} />}
      </div>
    </li>
  )
}
