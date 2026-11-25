'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { Banknote, FilePlus2, FileText, Loader2 } from 'lucide-react'
import { startSessionReport } from '@/app/(app)/reports/session-actions'
import { BusinessDialog } from '@/components/business/Dialog'
import { BTN_SECONDARY, BTN_TEAL } from '@/components/business/PageHeader'
import { cn } from '@/lib/utils'

const OFFLINE = 'Could not reach the server. Check your connection and try again.'

/**
 * "Start my report" on a training session (also for My Jobs). Opens the
 * person's own report when it exists; otherwise creates it from the booking
 * — the trainee's training report, or the main inspector's customer report
 * (behind the cash gate on a cash job, as on My Jobs).
 */
export function StartSessionReportButton({
  sessionId,
  reportId,
  status,
  role,
  date,
  className,
}: {
  sessionId: string
  reportId: string | null
  status: string | null
  role: 'main' | 'trainee'
  /** Inspection day (YYYY-MM-DD): the cash gate says "on the day". */
  date?: string
  className?: string
}) {
  const [error, setError] = useState<string | null>(null)
  const [gate, setGate] = useState(false)
  const [pending, startTransition] = useTransition()

  if (reportId && status === 'completed') {
    return (
      <Link href={`/reports/${reportId}/preview`} className={cn('btn-secondary whitespace-nowrap px-4', className)}>
        <FileText size={17} />
        View my report
      </Link>
    )
  }
  if (reportId) {
    return (
      <Link href={`/reports/${reportId}/edit`} className={cn('btn-primary whitespace-nowrap px-4', className)}>
        <FileText size={17} />
        Continue my report
      </Link>
    )
  }

  function start(cashCollected: boolean) {
    setError(null)
    startTransition(async () => {
      // Success redirects into the editor, so a result means it didn't.
      const res = await startSessionReport(sessionId, { cashCollected }).catch(() => ({ ok: false as const, code: undefined, error: OFFLINE }))
      if (!res || res.ok) return
      if (res.code === 'CASH_GATE') setGate(true)
      else setError(res.error ?? 'Could not start the report.')
    })
  }

  return (
    <div className={cn('flex flex-col items-start gap-1', className)}>
      <button type="button" onClick={() => start(false)} disabled={pending} className="btn-primary whitespace-nowrap px-4">
        {pending ? <Loader2 size={17} className="animate-spin" /> : <FilePlus2 size={17} />}
        Start my report
      </button>
      {error && !gate && <p className="text-xs text-fail">{error}</p>}
      {gate && (
        <BusinessDialog
          title="Collect the cash first"
          sub={role === 'main' ? 'This is a cash job. The report starts once the money is in your hand.' : undefined}
          onClose={() => {
            setGate(false)
            setError(null)
          }}
          busy={pending}
          footer={
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className={BTN_SECONDARY} onClick={() => setGate(false)} disabled={pending}>
                Not yet
              </button>
              <button type="button" className={BTN_TEAL} onClick={() => start(true)} disabled={pending}>
                {pending ? <Loader2 size={16} className="animate-spin" /> : <Banknote size={16} />}I have the cash
              </button>
            </div>
          }
        >
          <p className="text-[13.5px] leading-relaxed text-text-secondary">
            Confirming moves the money into your cash{date ? ' for this inspection' : ''}. Only confirm once the customer has paid you in full.
          </p>
          {error && <p className="mt-3 text-[13px] text-fail">{error}</p>}
        </BusinessDialog>
      )}
    </div>
  )
}
