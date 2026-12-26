'use client'

import { useState, useTransition } from 'react'
import { ChevronDown } from 'lucide-react'
import { cancelCashPass, receiveCashPass } from '@/app/(app)/cash/actions'
import type { CashPass } from '@/lib/cash-passes'
import { cn } from '@/lib/utils'
import { aedExact, plural } from './CashRow'

export const PASS_BTN = 'inline-flex min-h-9 items-center whitespace-nowrap rounded-[10px] px-2.5 text-[12.5px] font-semibold transition-colors'
export const OFFLINE = 'Could not reach the server. Check your connection and try again.'

/** Handovers, each opening to its jobs and the path the cash took. The receiver marks one received; the giver cancels while it waits. */
export function PassList({ list, mode, viewerId }: { list: CashPass[]; mode: 'in' | 'out' | 'all'; viewerId: string }) {
  return (
    <ul className="divide-y divide-border">
      {list.map((p) => (
        <PassRow key={p.id} pass={p} mode={mode} viewerId={viewerId} />
      ))}
    </ul>
  )
}

function PassRow({ pass: p, mode, viewerId }: { pass: CashPass; mode: 'in' | 'out' | 'all'; viewerId: string }) {
  const [busy, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const run = (act: (id: string) => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError(null)
      const r = await act(p.id).catch(() => ({ ok: false, error: OFFLINE }))
      if (!r.ok) setError(r.error ?? 'Could not save.')
    })
  const waiting = p.status === 'waiting'
  return (
    <li>
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-subtle/50 sm:px-5 [&::-webkit-details-marker]:hidden">
          <div className="min-w-0">
            <p className="text-[13.5px] font-semibold text-text-primary">{mode === 'in' ? `From ${p.fromName}` : mode === 'out' ? `To ${p.toName}` : `${p.fromName} → ${p.toName}`}</p>
            <p className="mt-0.5 text-[12px] text-text-secondary">
              {p.day} · {plural(p.jobs.length, 'job')} · tap to see the jobs
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            <span className="text-[13.5px] font-semibold tabular-nums text-text-primary">{aedExact(p.amount)}</span>
            <span className={cn('rounded-full px-2 py-0.5 text-[11.5px] font-semibold', waiting ? 'bg-attention-muted text-attention' : 'bg-pass-muted text-chart-positive')}>{waiting ? 'Waiting' : 'Received'}</span>
            <ChevronDown size={16} className="text-text-secondary transition-transform group-open:rotate-180" aria-hidden />
          </div>
        </summary>
        <ul className="divide-y divide-border border-t border-border bg-subtle/50">
          {p.jobs.map((j) => (
            <li key={j.id} className="px-4 py-3 sm:px-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold text-text-primary">{j.customer}</p>
                  <p className="mt-0.5 truncate text-[12px] text-text-secondary">
                    {j.car || '–'} · {j.when}
                  </p>
                  {j.path && <p className="mt-0.5 text-[12px] text-text-secondary">Path: {j.path}</p>}
                </div>
                <p className="shrink-0 text-[13px] font-semibold tabular-nums text-text-primary">{aedExact(j.amount)}</p>
              </div>
            </li>
          ))}
        </ul>
      </details>
      {waiting && p.toId === viewerId && (
        <div className="flex justify-end px-4 pb-3 sm:px-5">
          <button type="button" disabled={busy} onClick={() => run(receiveCashPass)} className={cn(PASS_BTN, 'bg-accent text-black hover:opacity-90 disabled:opacity-60')}>
            {busy ? 'Saving…' : 'Mark received'}
          </button>
        </div>
      )}
      {waiting && p.fromId === viewerId && (
        <div className="flex justify-end px-4 pb-3 sm:px-5">
          <button type="button" disabled={busy} onClick={() => run(cancelCashPass)} className={cn(PASS_BTN, '-mr-2.5 text-text-secondary underline underline-offset-2 hover:bg-subtle disabled:opacity-60')}>
            {busy ? 'Cancelling…' : 'Cancel handover'}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="px-4 pb-3 text-right text-[12px] font-medium text-fail sm:px-5">
          {error}
        </p>
      )}
    </li>
  )
}

/** A titled card around a list of handovers. */
export function PassPanel({ title, sub, list, mode, viewerId, attention = false }: { title: string; sub?: string; list: CashPass[]; mode: 'in' | 'out'; viewerId: string; attention?: boolean }) {
  return (
    <section aria-label={title} className={cn('min-w-0 overflow-hidden rounded-card-lg border bg-card', attention ? 'border-attention/40' : 'border-border')}>
      <div className="flex items-start justify-between gap-3 px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-text-primary">
            {title}
            <span className="rounded-full bg-subtle px-2 py-[2px] text-[11.5px] font-semibold tabular-nums text-text-secondary">{list.length}</span>
          </h2>
          {sub && <p className="mt-0.5 text-[12px] text-text-secondary">{sub}</p>}
        </div>
        <p className="shrink-0 text-[15px] font-semibold tabular-nums text-text-primary">{aedExact(Math.round(list.reduce((a, p) => a + p.amount, 0) * 100) / 100)}</p>
      </div>
      <div className="border-t border-border">
        <PassList list={list} mode={mode} viewerId={viewerId} />
      </div>
    </section>
  )
}
