'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { saveFuelPrice } from '@/app/(app)/operating-costs/actions'
import type { FuelGrade } from './categories'
import { cn } from '@/lib/utils'

export interface FuelPriceCell {
  grade: FuelGrade
  label: string
  /** AED per litre in force (this month's, or carried from `fromMonth`). */
  aed: number | null
  /** YYYY-MM the price was published for; earlier than the month = carried. */
  fromMonth: string | null
}

const monthName = (ym: string, style: 'long' | 'short' = 'long') =>
  new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1)).toLocaleString('en-GB', { month: style, timeZone: 'UTC' })

/**
 * The month's pump prices (051): Super 98, Special 95, E-Plus 91, Diesel, AED
 * per litre. Each car's fuel rate = its grade's price ÷ its km per litre, so
 * typing a new month's prices moves every allowance that month. A month without
 * its own price carries the latest earlier one (shown as "Oct price").
 */
export function FuelPrices({ month, grades, editable }: { month: string; grades: FuelPriceCell[]; editable: boolean }) {
  const carried = grades.some((g) => g.aed !== null && g.fromMonth !== month)
  const missing = grades.every((g) => g.aed === null)
  return (
    <div className="mx-5 mb-4 rounded-xl border border-border bg-subtle/40 px-4 py-3 sm:mx-[22px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-[13px] font-semibold text-text-primary">Fuel prices · {monthName(month)}</p>
        <p className="text-[12px] text-text-secondary">
          {missing
            ? 'Not entered yet — cars without a price use their tank cost ÷ range.'
            : carried
              ? `Some are last month’s — type ${monthName(month)}’s when the UAE Fuel Price Committee publishes them.`
              : 'AED per litre, from the UAE Fuel Price Committee.'}
        </p>
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {grades.map((g) => (
          <PriceCell key={`${g.grade}-${g.fromMonth}-${g.aed}`} month={month} cell={g} editable={editable} />
        ))}
      </div>
    </div>
  )
}

function PriceCell({ month, cell, editable }: { month: string; cell: FuelPriceCell; editable: boolean }) {
  const router = useRouter()
  const own = cell.aed !== null && cell.fromMonth === month
  const initial = own ? cell.aed!.toFixed(2) : ''
  const [value, setValue] = useState(initial)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [, start] = useTransition()
  const carriedNote = cell.aed !== null && !own && cell.fromMonth ? `${monthName(cell.fromMonth, 'short')} price` : null

  const save = () => {
    const next = value.trim() === '' ? null : Number(value)
    if (next !== null && !(Number.isFinite(next) && next > 0)) {
      setError('Enter AED per litre, e.g. 4.04')
      return setState('error')
    }
    if (value === initial && state !== 'error') return
    setState('saving')
    start(async () => {
      const r = await saveFuelPrice(`${month}-01`, cell.grade, next).catch(() => ({ ok: false, error: 'Could not reach the server.' }))
      if (!r.ok) {
        setError(('error' in r && r.error) || 'Not saved — press Enter to retry')
        return setState('error')
      }
      setError(null)
      setState('saved')
      router.refresh()
    })
  }

  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-secondary">{cell.label}</span>
      {editable ? (
        <span
          className={cn(
            'flex h-9 items-center gap-1.5 rounded-input border bg-card px-2.5 transition-colors focus-within:border-chart-1',
            state === 'error' ? 'border-fail' : 'border-border-hover',
          )}
        >
          <span className="shrink-0 text-[11.5px] font-semibold text-text-secondary">AED</span>
          <input
            value={value}
            onChange={(e) => {
              setValue(e.target.value.replace(/[^\d.]/g, ''))
              if (state !== 'error') setState('idle')
            }}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                save()
              }
            }}
            inputMode="decimal"
            placeholder={cell.aed !== null ? cell.aed.toFixed(2) : '–'}
            aria-label={`${cell.label} price per litre, ${monthName(month)}`}
            className="h-full w-full min-w-0 bg-transparent text-[13px] font-semibold text-text-primary outline-none tabular-nums placeholder:font-medium placeholder:text-text-muted"
          />
          <span className="shrink-0 whitespace-nowrap text-[11.5px] text-text-secondary">/ L</span>
          {state === 'saving' && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-chart-2" aria-hidden />}
          {state === 'saved' && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-chart-positive" aria-hidden />}
        </span>
      ) : (
        <span className="text-[15px] font-semibold tabular-nums text-text-primary">{cell.aed === null ? '–' : `AED ${cell.aed.toFixed(2)}`}</span>
      )}
      {state === 'error' && error ? (
        <span role="alert" className="text-[11px] font-medium text-fail">
          {error}
        </span>
      ) : (
        carriedNote && <span className="text-[11px] font-medium text-attention">{carriedNote}</span>
      )}
    </label>
  )
}
