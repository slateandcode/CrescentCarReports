'use client'

import { useState, useTransition } from 'react'
import { ChevronDown } from 'lucide-react'
import { handOverCash, receiveCashPass } from '@/app/(app)/cash/actions'
import type { CashHands, CashPass, HeldJob } from '@/lib/cash-passes'
import { cn } from '@/lib/utils'
import { JobRow, aedExact, plural, sumOwed } from './CashRow'
import { OFFLINE, PASS_BTN, PassPanel } from './PassList'

/**
 * My cash (client brief, 22 Dec 2026): only the cash this person holds right
 * now. They tick jobs and pick who gets them; the cash stays theirs until that
 * person presses Mark received. Jobs are marked collected in My jobs.
 */

const CHECK = 'h-[18px] w-[18px] cursor-pointer accent-accent'
const MINE = 'me'

export function MyCash({ hands, viewerId, others, canOpenAll }: { hands: CashHands; viewerId: string; others: { name: string; jobs: number; amount: number }[]; canOpenAll: boolean }) {
  const incoming = hands.passes.filter((p) => p.toId === viewerId && p.status === 'waiting')
  const outgoing = hands.passes.filter((p) => p.fromId === viewerId && p.status === 'waiting')
  const givers = [...new Map(incoming.map((p) => [p.fromId, p.fromName])).entries()]
  return (
    <div className="space-y-4 sm:space-y-5">
      <HoldingCard hands={hands} viewerId={viewerId} incoming={incoming} others={others} canOpenAll={canOpenAll} />
      {givers.map(([id, name]) => (
        <PassPanel key={id} title={`Handed to you by ${name}`} sub="Mark received once you have the cash." list={incoming.filter((p) => p.fromId === id)} mode="in" viewerId={viewerId} attention />
      ))}
      {outgoing.length > 0 && <PassPanel title="Waiting to be received" list={outgoing} mode="out" viewerId={viewerId} />}
    </div>
  )
}

function HoldingCard({ hands, viewerId, incoming, others, canOpenAll }: { hands: CashHands; viewerId: string; incoming: CashPass[]; others: { name: string; jobs: number; amount: number }[]; canOpenAll: boolean }) {
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [folded, setFolded] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [to, setTo] = useState<string | null>(null)
  const [busy, start] = useTransition()

  // What is in a waiting handover is listed below, not here: it can't be handed on twice.
  const jobs = hands.held.filter((j) => !j.waiting)
  const total = sumOwed(jobs)
  const picked = jobs.filter((j) => ticked.has(j.id))
  const blocks = [...new Set(jobs.map((j) => j.from?.id ?? MINE))]
    .sort((a, b) => Number(b === MINE) - Number(a === MINE))
    .map((key) => {
      const list = jobs.filter((j) => (j.from?.id ?? MINE) === key)
      return { key, name: key === MINE ? 'My cash' : `${list[0].from!.name}’s cash`, jobs: list }
    })
  const split = blocks.length > 1
  const canHand = hands.ready && jobs.length > 0

  const toggle = (id: string) =>
    setTicked((s) => {
      const n = new Set(s)
      if (!n.delete(id)) n.add(id)
      return n
    })
  const toggleAll = (list: HeldJob[]) =>
    setTicked((s) => {
      const n = new Set(s)
      const all = list.every((j) => n.has(j.id))
      for (const j of list) if (all) n.delete(j.id)
      else n.add(j.id)
      return n
    })
  const handOver = (id: string) => {
    setTo(id)
    start(async () => {
      setError(null)
      const r = await handOverCash({ toId: id, bookingIds: picked.map((j) => j.id), expected: sumOwed(picked) }).catch(() => ({ ok: false, error: OFFLINE }))
      if (!r.ok) return setError(r.error ?? 'Could not save.')
      setTicked(new Set())
    })
  }

  const row = (j: HeldJob) => (
    <JobRow
      key={j.id}
      job={j}
      selected={ticked.has(j.id)}
      note={j.from ? `From ${j.from.name}` : undefined}
      link={canOpenAll || j.personId === viewerId}
      lead={
        canHand ? (
          <label className="-m-3 flex cursor-pointer p-3">
            <input type="checkbox" className={CHECK} checked={ticked.has(j.id)} onChange={() => toggle(j.id)} aria-label={`Hand over ${j.customer || j.id}`} />
          </label>
        ) : undefined
      }
    />
  )

  return (
    <section aria-label="Cash with you" className="min-w-0 overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="border-b border-border px-4 pb-4 pt-4 sm:px-5">
        <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary">Total to hand over</p>
        <p className="mt-0.5 text-[28px] font-semibold leading-tight tracking-tight tabular-nums text-text-primary">{aedExact(total)}</p>
        <p className="mt-0.5 text-[12px] text-text-secondary">{jobs.length ? plural(jobs.length, 'job') : 'Nothing to hand over'}</p>
        {(split || incoming.length > 0) && (
          <ul className="mt-3 space-y-1.5 border-t border-border pt-3">
            {(split ? blocks : [{ key: MINE, name: blocks[0]?.name ?? 'My cash', jobs }]).map((b) => (
              <li key={b.key} className="flex items-baseline justify-between gap-3 text-[13.5px]">
                <span className="font-semibold text-text-primary">{b.name}</span>
                <span className="tabular-nums text-text-secondary">
                  <span className="font-semibold text-text-primary">{aedExact(sumOwed(b.jobs))}</span> · {plural(b.jobs.length, 'job')}
                </span>
              </li>
            ))}
            {[...new Set(incoming.map((p) => p.fromId))].map((id) => (
              <IncomingLine key={id} passes={incoming.filter((p) => p.fromId === id)} />
            ))}
          </ul>
        )}
        {others.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-[12px] text-text-secondary">
            {others.map((o) => (
              <li key={o.name}>
                {o.name} still has {aedExact(o.amount)} · {plural(o.jobs, 'job')}
              </li>
            ))}
          </ul>
        )}
      </div>

      {canHand && (
        <div className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-2 transition-colors sm:px-5', picked.length ? 'bg-accent-muted' : 'bg-subtle/60')}>
          {split ? (
            <span className="text-[12px] font-semibold text-text-primary">Hand over</span>
          ) : (
            <label className="inline-flex min-h-10 cursor-pointer items-center gap-3 text-[13px] font-semibold text-text-primary">
              <TickAll jobs={jobs} ticked={ticked} onChange={() => toggleAll(jobs)} label="Tick all" />
              Tick all
            </label>
          )}
          {picked.length > 0 ? (
            <span className="flex w-full flex-col gap-2 pb-1 sm:w-auto sm:flex-row sm:items-center sm:pb-0">
              <span className="text-[12.5px] font-semibold tabular-nums text-text-primary">
                {plural(picked.length, 'job')} · {aedExact(sumOwed(picked))}
              </span>
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="mr-0.5 whitespace-nowrap text-[12.5px] text-text-secondary">Hand over to</span>
                {hands.receivers
                  .filter((r) => r.id !== viewerId)
                  .map((r) => (
                    <button key={r.id} type="button" disabled={busy} onClick={() => handOver(r.id)} className={cn(PASS_BTN, 'border border-border bg-card text-text-primary hover:bg-subtle disabled:opacity-60')}>
                      {busy && to === r.id ? 'Saving…' : r.name}
                    </button>
                  ))}
              </span>
            </span>
          ) : (
            <span className="text-[12px] text-text-secondary">Tick the jobs you are handing over</span>
          )}
          {error && (
            <p role="alert" className="w-full pb-1 text-[12px] font-medium text-fail">
              {error}
            </p>
          )}
        </div>
      )}

      {jobs.length === 0 ? (
        <p className="px-4 py-6 text-center text-[12.5px] text-text-secondary sm:px-5">No cash on hand.</p>
      ) : split ? (
        <div className="space-y-3 p-3 sm:p-4">
          {blocks.map((b, i) => {
            const open = !folded.has(b.key)
            return (
              <section key={b.key} aria-label={b.name} className={cn('overflow-hidden rounded-xl border border-l-4 border-border', i === 0 ? 'border-l-accent' : 'border-l-attention')}>
                <div className="flex items-center gap-3 bg-subtle px-3.5 py-2.5 sm:px-4">
                  {canHand && (
                    <label className="-m-3 flex cursor-pointer p-3">
                      <TickAll jobs={b.jobs} ticked={ticked} onChange={() => toggleAll(b.jobs)} label={`Tick all · ${b.name}`} />
                    </label>
                  )}
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() =>
                      setFolded((s) => {
                        const n = new Set(s)
                        if (!n.delete(b.key)) n.add(b.key)
                        return n
                      })
                    }
                    className="flex min-h-10 min-w-0 flex-1 items-center justify-between gap-3 text-left"
                  >
                    <span className="min-w-0">
                      <span className="block text-[14px] font-semibold text-text-primary">{b.name}</span>
                      <span className="block text-[12px] text-text-secondary">Tick all · {plural(b.jobs.length, 'job')}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2.5">
                      <span className="text-[14px] font-semibold tabular-nums text-text-primary">{aedExact(sumOwed(b.jobs))}</span>
                      <ChevronDown size={18} className={cn('text-text-secondary transition-transform', open && 'rotate-180')} aria-hidden />
                    </span>
                  </button>
                </div>
                {open && <ul className="divide-y divide-border border-t border-border bg-card">{b.jobs.map(row)}</ul>}
              </section>
            )
          })}
        </div>
      ) : (
        <ul className="divide-y divide-border">{jobs.map(row)}</ul>
      )}
    </section>
  )
}

function TickAll({ jobs, ticked, onChange, label }: { jobs: HeldJob[]; ticked: Set<string>; onChange: () => void; label: string }) {
  const n = jobs.filter((j) => ticked.has(j.id)).length
  return (
    <input
      type="checkbox"
      className={CHECK}
      checked={jobs.length > 0 && n === jobs.length}
      ref={(el) => {
        if (el) el.indeterminate = n > 0 && n < jobs.length
      }}
      onChange={onChange}
      aria-label={label}
    />
  )
}

/** Cash waiting for this person, at the top, with its Mark received. */
function IncomingLine({ passes }: { passes: CashPass[] }) {
  const [busy, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const amount = Math.round(passes.reduce((a, p) => a + p.amount, 0) * 100) / 100
  const n = passes.reduce((a, p) => a + p.jobs.length, 0)
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-xl border border-attention/40 bg-attention-muted/40 px-3 py-2 text-[13.5px]">
      <span>
        <span className="font-semibold text-text-primary">{passes[0].fromName}’s cash</span>
        <span className="block text-[12px] text-text-secondary">Handed to you · waiting for you to mark received</span>
      </span>
      <span className="flex items-center gap-3">
        <span className="tabular-nums text-text-secondary">
          <span className="font-semibold text-text-primary">{aedExact(amount)}</span> · {plural(n, 'job')}
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            start(async () => {
              setError(null)
              for (const p of passes) {
                const r = await receiveCashPass(p.id).catch(() => ({ ok: false, error: OFFLINE }))
                if (!r.ok) return setError(r.error ?? 'Could not save.')
              }
            })
          }
          className={cn(PASS_BTN, 'bg-accent text-black hover:opacity-90 disabled:opacity-60')}
        >
          {busy ? 'Saving…' : 'Mark received'}
        </button>
      </span>
      {error && (
        <span role="alert" className="w-full text-[12px] font-medium text-fail">
          {error}
        </span>
      )}
    </li>
  )
}
