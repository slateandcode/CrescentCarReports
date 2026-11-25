'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { saveAlaanExtra } from '@/app/(app)/operating-costs/actions'
import type { AlaanExtraRow } from '@/lib/operating-costs'
import { Card, CardTitle, Chip, aed } from '@/components/marketing/ui'
import type { AlaanKind } from './categories'
import { cn } from '@/lib/utils'

const OFFLINE = 'Could not reach the server. Check your connection and try again.'
const round2 = (v: number) => Math.round(v * 100) / 100
/** Typed text → AED, or null for blank / zero (nothing charged: no line). */
const parse = (v: string): number | null | 'bad' => {
  if (v.trim() === '') return null
  const n = Number(v)
  if (!Number.isFinite(n)) return 'bad'
  return n > 0 ? round2(n) : null
}
const TH = 'py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary'
const ROW = 'grid grid-cols-3 gap-x-3 gap-y-2.5 px-5 sm:px-[22px] lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)] lg:items-center lg:gap-x-4'

/**
 * Alaan — Salik & parking (v591): at month-end the CEO or Admin types each
 * inspector's Salik (tolls) and parking totals from the Alaan statement. Each
 * figure is that month's cost line, so P&L's "Salik / tolls" and "Parking"
 * lines and Home's profit follow it — never Payroll (fuel is handled in the
 * fuel section). Month view only, and not once the month is finalized.
 */
export function AlaanExtras({ rows, month, periodLabel, note }: { rows: AlaanExtraRow[]; month: string | null; periodLabel: string; note?: string | null }) {
  // What's typed but not yet saved — the totals follow it as it's typed.
  const [drafts, setDrafts] = useState<Record<string, number | null>>({})
  const val = (r: AlaanExtraRow, k: AlaanKind) => {
    const key = `${r.id}:${k}`
    return key in drafts ? drafts[key] : r[k]
  }
  const sum = (k: AlaanKind) => round2(rows.reduce((a, r) => a + (val(r, k) ?? 0), 0))
  const any = rows.some((r) => val(r, 'salik') !== null || val(r, 'parking') !== null)
  const setDraft = (key: string, v: number | null | undefined) =>
    setDrafts((d) => {
      if (v === undefined) {
        const next = { ...d }
        delete next[key]
        return next
      }
      return { ...d, [key]: v }
    })

  return (
    <Card className="overflow-hidden p-0 sm:p-0">
      <div className="p-5 pb-4 sm:p-[22px] sm:pb-4">
        <CardTitle
          className="mb-0"
          title="Alaan — Salik & parking"
          sub={note ?? (month ? 'At month-end, enter each inspector’s totals from the Alaan statement. Fuel is handled above.' : 'Entered month by month — pick Month to change them.')}
          right={<Chip tone="muted">{periodLabel}</Chip>}
        />
      </div>
      <div role="table" aria-label="Alaan Salik and parking" className="border-t border-border">
        <div role="row" className={cn(ROW, 'hidden border-b border-border bg-subtle/50 lg:grid')}>
          <span role="columnheader" className={TH}>
            Inspector
          </span>
          <span role="columnheader" className={cn(TH, 'text-right')}>
            Salik
          </span>
          <span role="columnheader" className={cn(TH, 'text-right')}>
            Parking
          </span>
          <span role="columnheader" className={cn(TH, 'text-right')}>
            Total
          </span>
        </div>
        {rows.length === 0 && <p className="px-5 py-8 text-center text-[13px] text-text-secondary">No active inspectors yet.</p>}
        {rows.map((r) => {
          const s = val(r, 'salik')
          const p = val(r, 'parking')
          return (
            <div key={r.id} role="row" className={cn(ROW, 'border-b border-border py-3.5 lg:py-2.5')}>
              <div role="cell" className="col-span-3 text-[14px] font-semibold text-text-primary lg:col-span-1">
                {r.name}
              </div>
              {(['salik', 'parking'] as const).map((k) => (
                <div key={k} role="cell" className="min-w-0 lg:flex lg:justify-end">
                  <p className="mb-1 text-[11.5px] font-medium text-text-secondary lg:hidden">{k === 'salik' ? 'Salik' : 'Parking'}</p>
                  {month ? (
                    <ExtraInput
                      // Remounted with the saved figure after a refresh.
                      key={`${r.id}:${k}:${month}:${r[k] ?? ''}`}
                      inspectorId={r.id}
                      name={r.name}
                      month={month}
                      kind={k}
                      initial={r[k]}
                      onDraft={(v) => setDraft(`${r.id}:${k}`, v)}
                    />
                  ) : (
                    <span className={cn('text-[15px] font-semibold tabular-nums lg:text-[13.5px]', r[k] === null ? 'text-text-muted' : 'text-text-primary')}>{aed(r[k])}</span>
                  )}
                </div>
              ))}
              <div role="cell" className="min-w-0 lg:text-right">
                <p className="mb-1 text-[11.5px] font-medium text-text-secondary lg:hidden">Total</p>
                <span className={cn('text-[15px] font-semibold tabular-nums lg:text-[13.5px]', s === null && p === null ? 'text-text-muted' : 'text-text-primary')}>
                  {s === null && p === null ? aed(null) : aed(round2((s ?? 0) + (p ?? 0)))}
                </span>
              </div>
            </div>
          )
        })}
        {rows.length > 0 && (
          <div role="row" className={cn(ROW, 'bg-subtle/50 py-3.5')}>
            <div role="cell" className="col-span-3 text-[14px] font-semibold text-text-primary lg:col-span-1">
              {periodLabel} total
            </div>
            {(['salik', 'parking'] as const).map((k) => (
              <div key={k} role="cell" className="min-w-0 lg:text-right">
                <p className="text-[11.5px] font-medium text-text-secondary lg:hidden">{k === 'salik' ? 'Salik' : 'Parking'}</p>
                <span className="text-[15px] font-bold tabular-nums text-text-primary lg:text-[13.5px]">{any ? aed(sum(k)) : aed(null)}</span>
              </div>
            ))}
            <div role="cell" className="min-w-0 lg:text-right">
              <p className="text-[11.5px] font-medium text-text-secondary lg:hidden">Total</p>
              <span className="text-[15px] font-bold tabular-nums text-text-primary lg:text-[13.5px]">{any ? aed(round2(sum('salik') + sum('parking'))) : aed(null)}</span>
            </div>
          </div>
        )}
      </div>
    </Card>
  )
}

/** One inspector's Salik or parking figure: saves on blur or Enter; a failed save keeps the typed value to retry. */
function ExtraInput({
  inspectorId,
  name,
  month,
  kind,
  initial,
  onDraft,
}: {
  inspectorId: string
  name: string
  month: string
  kind: AlaanKind
  initial: number | null
  onDraft: (v: number | null | undefined) => void
}) {
  const router = useRouter()
  const [value, setValue] = useState(initial === null ? '' : String(initial))
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [, start] = useTransition()

  const save = () => {
    const next = parse(value)
    if (next === 'bad') {
      setError('Enter the amount in AED.')
      return setState('error')
    }
    if (next === initial && state !== 'error') return
    setState('saving')
    setError(null)
    start(async () => {
      const r = await saveAlaanExtra(inspectorId, month, kind, next).catch(() => ({ ok: false, error: OFFLINE }))
      if (!r.ok) {
        setError(r.error ?? 'Not saved.')
        return setState('error')
      }
      setState('saved')
      router.refresh()
    })
  }

  return (
    <span className="flex w-full flex-col items-start gap-1 lg:w-[120px] lg:items-end">
      <span
        className={cn(
          'flex h-9 w-full items-center gap-1.5 rounded-input border bg-card px-2.5 transition-colors focus-within:border-chart-1',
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
          aria-label={`${kind === 'salik' ? 'Salik' : 'Parking'} for ${name}, in AED`}
          className="h-full w-full min-w-0 bg-transparent text-[13px] font-semibold text-text-primary outline-none tabular-nums placeholder:text-text-muted"
        />
        {state === 'saving' && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-chart-2" aria-hidden />}
        {state === 'saved' && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-chart-positive" aria-hidden />}
      </span>
      {state === 'error' && error && (
        <span role="alert" className="text-[11px] font-medium leading-snug text-fail">
          {error}
        </span>
      )}
    </span>
  )
}
