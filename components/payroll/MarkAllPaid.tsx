'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, CircleAlert, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { markPayrollPaid } from '@/app/(app)/payroll/actions'
import { BTN_PRIMARY, BTN_SECONDARY } from '@/components/business/PageHeader'
import { BusinessDialog } from '@/components/business/Dialog'
import { aed } from './parts'

export interface UnpaidPerson {
  id: string
  name: string
  /** Net payable shown here; the action works the amount out again server-side. */
  net: number
}

type Status = 'waiting' | 'saving' | 'paid' | 'failed'
type Row = UnpaidPerson & { status: Status; error?: string }

const OFFLINE = 'Could not reach the server.'

/**
 * "Mark all paid" for the month (CEO): a confirm listing everyone not yet
 * marked paid — the same people PaidButton offers "Mark paid" to (pay set up,
 * not paid yet; the table only offers it for months that have started) — with
 * each net payable and the total. Then the per-person action, one at a time,
 * with live progress and a summary; anyone who failed can be retried.
 */
export function MarkAllPaid({ people, month, monthShort }: { people: UnpaidPerson[]; month: string; monthShort: string }) {
  const router = useRouter()
  // A snapshot taken on open: each payment re-renders the page and shrinks `people`.
  const [rows, setRows] = useState<Row[] | null>(null)
  const [phase, setPhase] = useState<'confirm' | 'running' | 'done'>('confirm')
  const [progress, setProgress] = useState({ n: 0, of: 0 })

  // Stays mounted while its dialog is open, even once the page shows everyone paid.
  if (!people.length && !rows) return null

  const total = (list: UnpaidPerson[]) => Math.round(list.reduce((a, p) => a + p.net, 0) * 100) / 100
  const set = (id: string, patch: Partial<Row>) => setRows((rs) => rs?.map((r) => (r.id === id ? { ...r, ...patch } : r)) ?? rs)

  const run = async (list: Row[]) => {
    setPhase('running')
    for (const [i, p] of list.entries()) {
      setProgress({ n: i + 1, of: list.length })
      set(p.id, { status: 'saving', error: undefined })
      const r = await markPayrollPaid({ staffId: p.id, month }).catch(() => ({ ok: false, error: OFFLINE }))
      set(p.id, r.ok ? { status: 'paid' } : { status: 'failed', error: r.error ?? 'Could not mark it paid.' })
    }
    setPhase('done')
    router.refresh()
  }

  const close = () => {
    setRows(null)
    setPhase('confirm')
  }

  const list = rows ?? []
  const done = list.filter((r) => r.status === 'paid')
  const failed = list.filter((r) => r.status === 'failed')
  const running = phase === 'running'

  return (
    <>
      <button type="button" onClick={() => setRows(people.map((p) => ({ ...p, status: 'waiting' })))} className={cn(BTN_SECONDARY, 'min-h-[40px] py-2')}>
        <Check size={15} strokeWidth={2.5} className="text-chart-positive" /> Mark all paid
      </button>

      {rows && (
        <BusinessDialog
          title={phase === 'done' ? (failed.length ? `${done.length} of ${list.length} marked paid` : `${monthShort} marked paid`) : `Mark ${monthShort} paid for everyone?`}
          sub={
            phase === 'done'
              ? failed.length
                ? 'The rest weren’t saved — retry them, or mark them one by one in the table.'
                : `${list.length === 1 ? 'Their' : 'Each'} net payable is recorded as paid today. Undo one from its Paid chip.`
              : `${list.length} ${list.length === 1 ? 'person' : 'people'} not marked paid yet. Each net payable is recorded as paid today — the amount is worked out again as it saves.`
          }
          onClose={close}
          busy={running}
          footer={
            <div className="space-y-3">
              {running && (
                <p role="status" className="text-[13px] font-medium text-text-secondary">
                  Marking {progress.n} of {progress.of}…
                </p>
              )}
              <div className="flex gap-2.5 sm:justify-end">
                {phase === 'confirm' && (
                  <>
                    <button type="button" onClick={close} className={cn(BTN_SECONDARY, 'flex-1 justify-center sm:flex-none')}>
                      Cancel
                    </button>
                    <button type="button" onClick={() => run(list)} className={cn(BTN_PRIMARY, 'flex-[2] justify-center sm:flex-none')}>
                      Mark {list.length} paid · {aed(total(list))}
                    </button>
                  </>
                )}
                {running && (
                  <button type="button" disabled className={cn(BTN_PRIMARY, 'flex-1 justify-center sm:flex-none')}>
                    <Loader2 size={15} className="animate-spin" /> Saving…
                  </button>
                )}
                {phase === 'done' && (
                  <>
                    <button type="button" onClick={close} className={cn(failed.length ? BTN_SECONDARY : BTN_PRIMARY, 'flex-1 justify-center sm:flex-none')}>
                      {failed.length ? 'Close' : 'Done'}
                    </button>
                    {failed.length > 0 && (
                      <button type="button" onClick={() => run(failed)} className={cn(BTN_PRIMARY, 'flex-[2] justify-center sm:flex-none')}>
                        Retry {failed.length} failed
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          }
        >
          <ul className="divide-y divide-border">
            {list.map((r) => (
              <li key={r.id} className="flex items-start gap-3 py-2.5">
                <StatusIcon status={r.status} />
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate text-[14px] font-medium', r.status === 'failed' ? 'text-fail' : 'text-text-primary')}>{r.name}</span>
                  {r.error && <span className="block text-[12px] text-fail">{r.error}</span>}
                </span>
                <span className="shrink-0 text-[14px] font-semibold text-text-primary tabular-nums">{aed(r.net)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1 flex items-baseline justify-between gap-3 border-t border-border pt-3 text-[14px] font-semibold text-text-primary">
            <span>{phase === 'done' && failed.length ? 'Paid' : 'Total'}</span>
            <span className="tabular-nums">{aed(total(phase === 'done' && failed.length ? done : list))}</span>
          </p>
        </BusinessDialog>
      )}
    </>
  )
}

function StatusIcon({ status }: { status: Status }) {
  const box = 'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full'
  if (status === 'saving') return <Loader2 size={16} aria-label="Saving" className="mt-0.5 shrink-0 animate-spin text-text-secondary" />
  if (status === 'paid')
    return (
      <span className={cn(box, 'bg-chart-positive/15 text-chart-positive')} aria-label="Paid">
        <Check size={12} strokeWidth={3} />
      </span>
    )
  if (status === 'failed') return <CircleAlert size={18} aria-label="Not saved" className="mt-0.5 shrink-0 text-fail" />
  return <span className={cn(box, 'border border-border')} aria-hidden />
}
