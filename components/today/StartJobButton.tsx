'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { Banknote, CheckCircle2, FilePlus2, FileText, Loader2, X } from 'lucide-react'
import { createReportFromBooking } from '@/app/(app)/bookings/actions'
import { cn } from '@/lib/utils'

export interface StartJobInfo {
  id: string
  date: string
  reportId: string | null
  reportStatus: string | null
  /** The booking's status: 'report_sent' = the job's report is already completed. */
  status?: string
  cashDue: number | null
  customer: string
  car: string
}

const aed = (n: number) => `AED ${n.toLocaleString('en-AE')}`

/**
 * The job's one action. A linked report opens (continue / view); a job whose
 * report is already completed without a link here (booking Completed) shows a
 * disabled "Report completed" — never a second Start report (v343); otherwise
 * "Start report" creates it from the booking. A cash job first shows the
 * client's cash gate: the report can't start until the inspector confirms the
 * money is physically in hand, which moves it to My cash.
 */
export function StartJobButton({
  job,
  today,
  holder,
  handover,
  size = 'md',
  quiet = false,
  className,
}: {
  job: StartJobInfo
  today: string
  /** Whose hand the cash ends up in (shown on the gate). */
  holder: string
  /** The handover schedule line (lib/my-day handoverLine); a generic one when not given. */
  handover?: string
  size?: 'md' | 'lg'
  /** A job further down the day: a secondary button, so only the next job's Start report is gold. */
  quiet?: boolean
  className?: string
}) {
  const [gate, setGate] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const big = size === 'lg'
  const btn = cn(
    big ? 'btn-primary w-full justify-center whitespace-nowrap px-6 sm:w-auto' : cn(quiet ? 'btn-secondary' : 'btn-primary', 'whitespace-nowrap px-4'),
    className,
  )

  if (job.reportId) {
    const done = job.reportStatus === 'completed'
    return (
      <Link
        href={done ? `/reports/${job.reportId}/preview` : `/reports/${job.reportId}/edit`}
        className={done ? cn('btn-secondary whitespace-nowrap px-4', className) : btn}
      >
        <FileText size={17} />
        {done ? 'View report' : 'Continue report'}
      </Link>
    )
  }

  // Completed already (the booking says so) but no report linked here: starting
  // another would duplicate it, so there's nothing to press.
  if (job.reportStatus === 'completed' || job.status === 'report_sent') {
    return (
      <button type="button" disabled className={cn('btn-secondary cursor-not-allowed whitespace-nowrap px-4 opacity-70', big && 'w-full justify-center sm:w-auto', className)}>
        <CheckCircle2 size={17} />
        Report completed
      </button>
    )
  }

  function start(cashCollected: boolean) {
    setError(null)
    startTransition(async () => {
      // On success the action redirects into the editor, so a result means it didn't.
      const res = await createReportFromBooking(job.id, { cashCollected }).catch(() => ({
        ok: false as const,
        code: undefined,
        error: 'Could not reach the server. Check your connection and try again.',
      }))
      if (!res || res.ok) return
      if (res.code === 'CASH_GATE') setGate(true)
      else setError(res.error || 'Could not start the report.')
    })
  }

  return (
    <div className={cn('flex flex-col gap-1', big ? 'items-stretch sm:items-start' : 'items-end')}>
      <button type="button" onClick={() => (job.cashDue != null ? setGate(true) : start(false))} disabled={pending} className={btn}>
        {pending ? <Loader2 size={17} className="animate-spin" /> : <FilePlus2 size={17} />}
        Start report
      </button>
      {error && !gate && <p className="text-xs text-fail">{error}</p>}
      {gate && (
        <CashGate
          job={job}
          holder={holder}
          handover={handover}
          early={job.date > today}
          pending={pending}
          error={error}
          onConfirm={() => start(true)}
          onClose={() => {
            setGate(false)
            setError(null)
          }}
        />
      )}
    </div>
  )
}

/** Without the Cash settings (e.g. the booking page): the same schedule, unnamed. */
const DEFAULT_HANDOVER = 'You hand cash to the Admin every week; the Admin hands it to the CEO on the last day of the month.'

function CashGate({
  job,
  holder,
  handover,
  early,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  job: StartJobInfo
  holder: string
  handover?: string
  early: boolean
  pending: boolean
  error: string | null
  onConfirm: () => void
  onClose: () => void
}) {
  const amount = job.cashDue ?? 0
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !pending && onClose()
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose, pending])

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal aria-labelledby="cash-gate-title">
      <button type="button" aria-label="Close" onClick={() => !pending && onClose()} className="absolute inset-0 animate-fade-in bg-black/50" />
      <div className="relative w-full animate-fade-in-up overflow-hidden rounded-t-card-lg bg-card text-left shadow-2xl sm:max-w-[440px] sm:rounded-card-lg">
        <header className="flex items-start gap-3 px-5 pb-4 pt-5">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-[12px] font-semibold text-attention">
              <Banknote size={14} /> Cash job · action required
            </p>
            <h2 id="cash-gate-title" className="mt-0.5 text-lg font-semibold text-text-primary">
              Collect cash before starting
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            aria-label="Close"
            className="-mr-2 -mt-1 flex h-11 w-11 items-center justify-center rounded-full text-text-secondary hover:bg-subtle"
          >
            <X size={18} />
          </button>
        </header>

        <div className="space-y-4 px-5 pb-5">
          <div className="rounded-xl border border-attention/30 bg-attention-muted px-4 py-3.5 text-center">
            <p className="text-[12px] font-semibold text-text-secondary">Collect from customer</p>
            <p className="mt-0.5 text-[28px] font-bold tabular-nums text-text-primary">{aed(amount)}</p>
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px]">
            <Detail label="Customer" value={job.customer} />
            <Detail label="Vehicle" value={job.car} />
            <Detail label="Booking" value={job.id} />
            <Detail label="Held by" value={holder} />
          </dl>

          {early ? (
            <p className="rounded-xl bg-subtle px-3.5 py-2.5 text-[12.5px] text-text-secondary">
              This job is on a later day. Cash can be confirmed on the inspection day.
            </p>
          ) : (
            <p className="rounded-xl bg-subtle px-3.5 py-2.5 text-[12.5px] text-text-secondary">
              Only confirm once the money is physically in your hand. It then shows in <span className="font-semibold text-text-primary">My cash</span> until
              the next handover.
            </p>
          )}
          {/* The handover schedule (client mockup v456 cash gate). */}
          <p className="px-0.5 text-[12.5px] leading-snug text-text-secondary">{handover || DEFAULT_HANDOVER}</p>
          {error && <p className="text-[12.5px] text-fail">{error}</p>}

          <div className="flex flex-col gap-2">
            <button type="button" onClick={onConfirm} disabled={pending || early} className="btn-primary w-full justify-center">
              {pending ? <Loader2 size={17} className="animate-spin" /> : <Banknote size={17} />}
              Cash collected · {aed(amount)}
            </button>
            <button type="button" onClick={onClose} disabled={pending} className="btn-secondary w-full justify-center">
              Not collected yet — go back
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] text-text-secondary">{label}</dt>
      <dd className="truncate font-medium text-text-primary">{value}</dd>
    </div>
  )
}
