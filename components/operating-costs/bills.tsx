'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { addOperatingCost, deleteOperatingCost, updateOperatingCost, type CostResult } from '@/app/(app)/operating-costs/actions'
import type { BillRow } from '@/lib/operating-costs'
import { Card, CardTitle, aed } from '@/components/marketing/ui'
import { categoryLabel } from './categories'
import { cn } from '@/lib/utils'

const OFFLINE = 'Could not reach the server. Check your connection and try again.'
const round2 = (v: number) => Math.round(v * 100) / 100
/** Typed text → AED, or null for blank / zero (a bill of 0 is "not charged": no line). */
const parse = (v: string): number | null | 'bad' => {
  if (v.trim() === '') return null
  const n = Number(v)
  if (!Number.isFinite(n)) return 'bad'
  return n > 0 ? round2(n) : null
}

/**
 * Recurring bills (v515 "Recurring overheads"): Netlify, Claude, ChatGPT and
 * the phone bill, each typed once a month. A figure is saved as that month's
 * one-off cost line named after the bill (categories.ts RECURRING_BILLS), so
 * it is the cost list's own row — counted once. Clearing a figure removes the
 * line. Month view only; other periods show each bill's total read-only.
 * Real mode uses the same add / edit / delete cost actions as the list.
 */
export function RecurringBills({
  bills,
  month,
  periodLabel,
  note,
  embedded = false,
}: {
  bills: BillRow[]
  month: string | null
  periodLabel: string
  note?: string | null
  /** Inside "Bills & additional costs": a section of that card (subtotal in its heading), not a card of its own. */
  embedded?: boolean
}) {
  // What's typed but not yet saved, per bill — the total follows it as it's typed.
  const [drafts, setDrafts] = useState<Record<string, number | null>>({})
  const valueOf = (b: BillRow) => (b.fixed ?? 0) + ((b.name in drafts ? drafts[b.name] : b.amount) ?? 0)
  const total = round2(bills.reduce((a, b) => a + valueOf(b), 0))
  const anything = bills.some((b) => b.fixed !== null || b.amount !== null) || Object.values(drafts).some((v) => v !== null)
  const sub = note ?? (month ? 'What each bill actually charged this month — blank counts as AED 0.' : 'Typed month by month — pick Month to enter them.')

  const grid = (
    <div className="grid grid-cols-2 gap-3 px-5 pb-5 sm:px-[22px] lg:grid-cols-4">
      {bills.map((b) => (
        <BillTile
          // Remounted with the saved figure after a refresh.
          key={`${b.name}:${month ?? ''}:${b.amount ?? ''}`}
          bill={b}
          month={month}
          onDraft={(v) =>
            setDrafts((d) => {
              if (v === undefined) {
                const next = { ...d }
                delete next[b.name]
                return next
              }
              return { ...d, [b.name]: v }
            })
          }
        />
      ))}
    </div>
  )

  if (embedded)
    return (
      <section aria-label="Fixed monthly bills">
        <SectionHeading title="Fixed monthly bills" sub={sub} total={anything ? aed(total) : aed(null)} />
        {grid}
      </section>
    )

  return (
    <Card className="overflow-hidden p-0 sm:p-0">
      <div className="p-5 pb-4 sm:p-[22px] sm:pb-4">
        <CardTitle className="mb-0" title="Fixed monthly bills" sub={sub} />
      </div>
      {grid}
      <div className="flex items-center justify-between gap-3 border-t border-border bg-subtle/50 px-5 py-3 sm:px-[22px]">
        <span className="text-[13px] font-semibold text-text-primary">Fixed bills · {periodLabel}</span>
        <span className="text-[15px] font-bold text-text-primary tabular-nums">{anything ? aed(total) : aed(null)}</span>
      </div>
    </Card>
  )
}

/** A section inside a shared card: a small eyebrow heading, its note, and its own subtotal on the right. */
export function SectionHeading({ title, sub, total }: { title: string; sub?: string; total?: string }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 pb-3.5 pt-5 sm:px-[22px]">
      <div className="min-w-0">
        <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.07em] text-text-secondary">{title}</h3>
        {sub && <p className="mt-1 text-[12.5px] leading-snug text-text-secondary">{sub}</p>}
      </div>
      {total && <p className="shrink-0 text-[15px] font-semibold text-text-primary tabular-nums">{total}</p>}
    </div>
  )
}

function BillTile({ bill, month, onDraft }: { bill: BillRow; month: string | null; onDraft: (v: number | null | undefined) => void }) {
  const router = useRouter()
  const entry = bill.entries.length === 1 ? bill.entries[0] : null
  const [value, setValue] = useState(entry ? String(entry.amount) : '')
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [, start] = useTransition()
  // Typed only on the Month view, and only while it's one line (or none) and not a fixed monthly cost.
  const editable = month !== null && bill.fixed === null && bill.entries.length <= 1

  const save = () => {
    const next = parse(value)
    if (next === 'bad') {
      setError('Enter the amount in AED.')
      return setState('error')
    }
    if (next === (entry?.amount ?? null) && state !== 'error') return
    setState('saving')
    setError(null)
    start(async () => {
      const input = { category: bill.category, description: bill.name, recurrence: 'one_off' as const }
      const run = (): Promise<CostResult> =>
        next === null
          ? entry
            ? deleteOperatingCost(entry.id)
            : Promise.resolve({ ok: true })
          : entry
            ? updateOperatingCost(entry.id, { ...input, date: entry.date, amount: next })
            : addOperatingCost({ ...input, date: month!, amount: next, billKey: bill.name.toLowerCase() })
      const r = await run().catch(() => ({ ok: false, error: OFFLINE }))
      if (!r.ok) {
        setError(r.error ?? 'Not saved.')
        return setState('error')
      }
      setState('saved')
      router.refresh()
    })
  }

  // The hint under the figure: why it can't be typed, the saved state, or last month's figure.
  const typed = parse(value)
  const dirty = typed !== (entry?.amount ?? null)
  const hint =
    bill.fixed !== null
      ? month
        ? 'Repeats monthly — change it in the list'
        : 'Repeats monthly'
      : !month
        ? null
        : bill.entries.length > 1
          ? `${bill.entries.length} lines — edit them in the list`
          : state === 'error' || state === 'saving'
            ? null
            : dirty
              ? 'Press Enter to save'
              : entry
                ? 'Saved'
                : bill.last !== null
                  ? `Last entered ${aed(bill.last)}`
                  : 'Not entered yet'

  return (
    <div className="flex min-w-0 flex-col rounded-xl border border-border bg-card px-3.5 py-3">
      <p className="truncate text-[13.5px] font-semibold text-text-primary">{bill.name}</p>
      <p className="truncate text-[11.5px] text-text-secondary">{categoryLabel(bill.category)}</p>
      {editable ? (
        <span
          className={cn(
            'mt-2.5 flex h-10 w-full items-center gap-1.5 rounded-input border bg-card px-2.5 transition-colors focus-within:border-chart-1',
            state === 'error' ? 'border-fail' : 'border-border-hover',
          )}
        >
          <span className="text-[11.5px] font-semibold text-text-secondary">AED</span>
          <input
            value={value}
            onChange={(e) => {
              const v = e.target.value.replace(/[^\d.]/g, '')
              setValue(v)
              if (state !== 'error') setState('idle')
              const n = parse(v)
              if (n !== 'bad') onDraft(n)
            }}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                save()
              }
            }}
            inputMode="decimal"
            placeholder="–"
            aria-label={`${bill.name} this month, in AED`}
            className="h-full w-full min-w-0 bg-transparent text-[14px] font-semibold text-text-primary outline-none tabular-nums placeholder:text-text-muted"
          />
          {state === 'saving' && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-chart-2" aria-hidden />}
          {state === 'saved' && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-chart-positive" aria-hidden />}
        </span>
      ) : (
        <p className="mt-2 text-[20px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">{aed(round2((bill.fixed ?? 0) + (bill.amount ?? 0)) || null)}</p>
      )}
      {state === 'error' && error ? (
        <p role="alert" className="mt-1.5 text-[11.5px] font-medium leading-snug text-fail">
          {error} Press Enter to retry.
        </p>
      ) : (
        hint && <p className={cn('mt-1.5 text-[11.5px] leading-snug', hint === 'Saved' ? 'font-semibold text-chart-positive' : 'text-text-secondary')}>{hint}</p>
      )}
    </div>
  )
}
