import Link from 'next/link'
import type { BookJob } from '@/lib/cash'
import type { HeldJob } from '@/lib/cash-passes'
import { cn } from '@/lib/utils'

/** The cash job row, shared by My cash (client) and Cash control (server). No server imports here. */

const nf0 = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })
const nf2 = new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** "150 of 299" inside "AED 150 of 299 received" (fils only when present). */
export const numExact = (v: number) => (Number.isInteger(Math.round(v * 100) / 100) ? nf0 : nf2).format(v)
/** AED with fils only when present ("AED 479", "AED 12.50", never "12.5"). */
export const aedExact = (v: number) => `AED ${numExact(v)}`
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
export const sumOwed = (jobs: Pick<BookJob, 'owed'>[]) => Math.round(jobs.reduce((a, j) => a + j.owed, 0) * 100) / 100

/** Small chip next to a job: a deposit balance taken in cash, or a booking cancelled after the cash was taken. */
export function LotChip({ kind }: { kind: 'deposit' | 'cancelled' }) {
  return (
    <span className={cn('inline-flex whitespace-nowrap rounded-full px-2 py-[2px] text-[11px] font-semibold', kind === 'cancelled' ? 'bg-fail-muted text-fail' : 'bg-chart-7/15 text-text-primary')}>
      {kind === 'deposit' ? 'Deposit paid online' : 'Booking cancelled'}
    </span>
  )
}

/** Status words under a job's amount. */
function StatusLine({ job: j }: { job: HeldJob }) {
  if (j.status === 'part')
    return (
      <span className={j.overdue ? 'text-fail' : 'text-text-primary'}>
        AED {numExact(j.received)} of {numExact(j.amount)} received
      </span>
    )
  return <span className={j.overdue ? 'text-fail' : 'text-text-secondary'}>{j.overdue ? `Overdue · ${j.ageDays} days` : j.ageDays ? `Not received · ${plural(j.ageDays, 'day')}` : 'Not received'}</span>
}

export function JobRow({
  job: j,
  lead,
  selected = false,
  note,
  action,
  link = true,
}: {
  job: HeldJob
  /** The tick box (My cash). */
  lead?: React.ReactNode
  selected?: boolean
  /** "From Abdullah" */
  note?: string
  /** "Record as received" (Cash control). */
  action?: React.ReactNode
  /** False when the viewer can't open this booking (a colleague's job handed to an inspector). */
  link?: boolean
}) {
  return (
    <li className={cn('flex items-start gap-3 px-4 py-3.5 transition-colors sm:px-5', selected && 'bg-accent-muted')}>
      {lead !== undefined && <div className="flex w-5 shrink-0 justify-center pt-0.5">{lead}</div>}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-[13.5px] font-semibold text-text-primary">{j.customer || '–'}</p>
            <p className="mt-0.5 truncate text-[12px] text-text-secondary">{j.car || '–'}</p>
            {note && <p className="mt-0.5 text-[12px] font-semibold text-text-primary">{note}</p>}
            <p className="mt-0.5 text-[12px] text-text-secondary">
              {j.when} ·{' '}
              {link ? (
                <Link href={`/bookings/${encodeURIComponent(j.id)}`} className="-my-[11px] inline-block whitespace-nowrap py-[11px] font-medium text-chart-1 hover:underline">
                  {j.id}
                </Link>
              ) : (
                <span className="whitespace-nowrap font-medium">{j.id}</span>
              )}
            </p>
            {(j.deposit || j.cancelled) && (
              <p className="mt-1 flex flex-wrap gap-1.5">
                {j.deposit && <LotChip kind="deposit" />}
                {j.cancelled && <LotChip kind="cancelled" />}
              </p>
            )}
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[13.5px] font-semibold tabular-nums text-text-primary">{aedExact(j.status === 'part' ? j.owed : j.amount)}</p>
            <p className="mt-0.5 whitespace-nowrap text-[12px] font-medium tabular-nums">
              <StatusLine job={j} />
            </p>
          </div>
        </div>
        {(action || j.trail) && (
          <div className="mt-1.5 flex flex-wrap items-center justify-end gap-x-2">
            {action}
            {j.trail && <p className="text-[12px] text-text-secondary">{j.trail}</p>}
          </div>
        )}
      </div>
    </li>
  )
}
