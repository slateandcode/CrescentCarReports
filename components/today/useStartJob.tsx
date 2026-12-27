'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { collectJobCash, createReportFromBooking } from '@/app/(app)/bookings/actions'
import { AskDialog } from '@/components/my-jobs/AskDialog'
import styles from '@/components/my-jobs/ask.module.css'

export interface StartJobInfo {
  id: string
  date: string
  reportId: string | null
  reportStatus: string | null
  /** The booking's status: 'report_sent' = the job's report is already completed. */
  status?: string
  /** AED still to collect in cash: the price, or the balance after a deposit. */
  cashDue: number | null
}

const OFFLINE = 'Could not reach the server. Check your connection and try again.'

/**
 * What a job's report button does: opens the report it has (continue / view),
 * or creates it from the booking. A job with cash to collect asks first — "Did
 * you collect AED X cash?" — and only starts on yes, which moves the money to
 * My cash. A job already completed without a linked report has nothing to press:
 * another start would make a second report (v343).
 */
export function useStartJob(job: StartJobInfo, today: string) {
  const router = useRouter()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const due = job.cashDue ?? 0
  const done = job.reportStatus === 'completed' || (!job.reportId && job.status === 'report_sent')

  function run(cashCollected: boolean) {
    setError(null)
    startTransition(async () => {
      if (done) {
        const r = await collectJobCash(job.id).catch(() => ({ ok: false, error: OFFLINE }))
        if (!r.ok) return setError(r.error ?? 'Could not record the cash. Try again.')
        setAsking(false)
        return router.refresh()
      }
      // On success the action redirects into the editor, so a result means it didn't.
      const r = await createReportFromBooking(job.id, { cashCollected }).catch(() => ({ ok: false as const, code: undefined, error: OFFLINE }))
      if (!r || r.ok) return
      if (r.code === 'CASH_GATE') {
        // This page was opened before the job had cash to collect: show it as it is now.
        if (due) setAsking(true)
        else router.refresh()
      } else setError(r.error || 'Could not start the report.')
    })
  }

  return {
    label: done ? (job.reportId ? 'View report' : 'Report completed') : job.reportId ? 'Continue report' : 'Start report',
    done,
    /** A plain link when there is nothing to ask first. */
    href: job.reportId ? (done ? `/reports/${job.reportId}/preview` : due ? null : `/reports/${job.reportId}/edit`) : null,
    disabled: done && !job.reportId,
    press: () => (due ? setAsking(true) : run(false)),
    askCash: () => setAsking(true),
    pending,
    error: asking ? null : error,
    dialog: asking ? (
      <CashDialog
        due={due}
        done={done}
        early={job.date > today}
        pending={pending}
        error={error}
        onYes={() => run(true)}
        onClose={() => {
          setAsking(false)
          setError(null)
        }}
      />
    ) : null,
  }
}

function CashDialog({ due, done, early, pending, error, onYes, onClose }: { due: number; done: boolean; early: boolean; pending: boolean; error: string | null; onYes: () => void; onClose: () => void }) {
  const amount = `AED ${due.toLocaleString('en-AE')}`
  return (
    <AskDialog title={`Did you collect ${amount} cash?`} onClose={onClose} busy={pending}>
      <p>{early ? 'This job is on a later day. You can confirm the cash on the inspection day.' : done ? 'If not, collect the cash first.' : 'If not, collect the cash first. You can’t start the report until it’s collected.'}</p>
      {error && (
        <p className={styles.msg} role="alert">
          {error}
        </p>
      )}
      <button type="button" className={styles.yes} onClick={onYes} disabled={pending || early}>
        {pending && <Loader2 size={16} className="animate-spin" />}Yes, I collected {amount}
      </button>
    </AskDialog>
  )
}
