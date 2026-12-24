'use client'

import { useEffect, useId, useState } from 'react'
import { cn } from '@/lib/utils'
import { Card } from './ui'

/**
 * "What if" (client update, Dec 2026): drag a slider, or type a number, to see what
 * the period would have made. Starts from the actual figures; the arithmetic is the
 * page's own (spend → inquiries → customers → cars → revenue → profit). P&L reuses it
 * with `onResult`, saved `values` and its own wording.
 */

export interface WhatIfBase {
  adSpend: number
  agencyFee: number
  otherCosts: number
  inquiries: number
  customers: number
  cars: number
  revenue: number
  inspectionCost: number
}
type Key = 'spend' | 'agency' | 'cpl' | 'conv' | 'cac' | 'perCustomer' | 'aov' | 'cost'
export type WhatIfValues = Record<Key, number | null>
export interface WhatIfResult {
  revenue: number
  marketing: number
  inspection: number
  cars: number
  profit: number
}

interface Field {
  key: Key
  label: string
  unit: 'AED' | '%' | 'cars'
  step: number
  max: number
  note: string
}
const GROUPS: { title: string; fields: Field[] }[] = [
  {
    title: 'Budget',
    fields: [
      { key: 'spend', label: 'Ad spend', unit: 'AED', step: 100, max: 150_000, note: 'What we pay the platform' },
      { key: 'agency', label: 'Agency fee', unit: 'AED', step: 50, max: 5000, note: 'Fixed fee for the period' },
    ],
  },
  {
    title: 'Leads',
    fields: [
      { key: 'cpl', label: 'Cost per inquiry (CPL)', unit: 'AED', step: 0.5, max: 150, note: 'Ad spend ÷ inquiries' },
      { key: 'conv', label: 'Lead conversion rate', unit: '%', step: 0.5, max: 100, note: 'Customers ÷ inquiries' },
      { key: 'cac', label: 'Cost per customer (CAC)', unit: 'AED', step: 1, max: 500, note: 'Ad spend ÷ customers. Moving it changes the conversion rate' },
    ],
  },
  {
    title: 'Each car',
    fields: [
      { key: 'perCustomer', label: 'Cars per customer', unit: 'cars', step: 0.01, max: 3, note: 'Cars ÷ customers' },
      { key: 'aov', label: 'Price per car (AOV)', unit: 'AED', step: 5, max: 800, note: 'Revenue ÷ cars' },
      { key: 'cost', label: 'Inspection cost per car', unit: 'AED', step: 1, max: 150, note: 'Fuel, commission, card fees, Salik' },
    ],
  },
]

const whole = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })
const isNum = (v: number | null): v is number => v !== null && Number.isFinite(v)
const money = (v: number | null) => (isNum(v) ? `${Math.round(v) < 0 ? '−' : ''}AED ${whole.format(Math.abs(Math.round(v)))}` : '–')
const count = (v: number | null) => (isNum(v) ? (Math.round(v * 10) / 10).toLocaleString('en-AE', { maximumFractionDigits: 1 }) : '–')
const times = (v: number | null) => (isNum(v) ? `${v.toFixed(2)}×` : '–')
const two = (v: number) => Math.round(v * 100) / 100
/** The next round number up: 1,240 → 2,000. */
const roundUp = (v: number) => {
  const mag = 10 ** Math.floor(Math.log10(v))
  return mag * Math.ceil(v / mag)
}
const inUnit = (unit: Field['unit'], v: number | null) => (v === null ? '–' : unit === 'AED' ? money(v) : unit === '%' ? `${two(v)}%` : `${two(v).toFixed(2)} cars`)

function actualOf(b: WhatIfBase): WhatIfValues {
  const per = (a: number, n: number) => (n > 0 ? a / n : null)
  return {
    spend: b.adSpend > 0 ? b.adSpend : null,
    agency: b.agencyFee,
    cpl: per(b.adSpend, b.inquiries) || null,
    conv: b.inquiries > 0 ? (b.customers / b.inquiries) * 100 : null,
    cac: per(b.adSpend, b.customers) || null,
    perCustomer: per(b.cars, b.customers),
    aov: per(b.revenue, b.cars),
    cost: per(b.inspectionCost, b.cars),
  }
}
const cacOf = (v: WhatIfValues) => (v.cpl !== null && v.conv ? two(v.cpl / (v.conv / 100)) : null)

export function WhatIf({
  label,
  base,
  ready,
  note,
  title = 'What if',
  costNote,
  emptyNote,
  onResult,
  presetAov,
  values,
  onValues,
  headerExtra,
  resetLabel,
}: {
  label: string
  base: WhatIfBase
  ready: boolean
  note?: string
  title?: string
  costNote?: string
  emptyNote?: string
  onResult?: (r: WhatIfResult | null) => void
  presetAov?: number
  /** Saved values to start from. */
  values?: Partial<WhatIfValues>
  onValues?: (v: WhatIfValues) => void
  headerExtra?: React.ReactNode
  resetLabel?: string
}) {
  const uid = useId()
  const actual = actualOf(base)
  const rounded = () => Object.fromEntries(Object.entries(actual).map(([k, v]) => [k, v === null ? null : two(v)])) as WhatIfValues
  const [v, setV] = useState<WhatIfValues>(() => ({ ...rounded(), ...(presetAov !== undefined ? { aov: presetAov } : {}), ...values }))
  const moved = (k: Key) => v[k] !== (actual[k] === null ? null : two(actual[k]!))
  const changed = (Object.keys(v) as Key[]).some(moved)
  const set = (k: Key, n: number | null) =>
    setV((was) => {
      const next = { ...was, [k]: n }
      // CAC is CPL ÷ conversion: moving it moves the conversion rate.
      if (k === 'cac' && n !== null && n > 0 && next.cpl) next.conv = Math.min(100, two((next.cpl / n) * 100))
      return next
    })

  const usable = ready && base.cars > 0
  const { spend, cpl, conv, perCustomer, aov, cost, agency } = v
  const full = spend !== null && cpl !== null && cpl > 0 && conv !== null && perCustomer !== null && aov !== null && cost !== null && agency !== null
  const inquiries = full ? spend / cpl : null
  const customers = full ? inquiries! * (conv / 100) : null
  const cars = full ? customers! * perCustomer : null
  const revenue = full ? cars! * aov : null
  const inspection = full ? cars! * cost : null
  const marketing = full ? spend + agency + base.otherCosts : null
  const profit = full ? revenue! - inspection! - marketing! : null
  const wasMarketing = base.adSpend + base.agencyFee + base.otherCosts
  const wasProfit = base.revenue - base.inspectionCost - wasMarketing

  const resultKey = usable && full ? [revenue, marketing, inspection, cars, profit].join('|') : ''
  useEffect(() => {
    if (!onResult) return
    const [r, m, i, c, p] = resultKey.split('|').map(Number)
    onResult(resultKey ? { revenue: r, marketing: m, inspection: i, cars: c, profit: p } : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the figures decide, not the parent's function identity
  }, [resultKey])
  useEffect(() => {
    onValues?.(v)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as above
  }, [v])

  if (!usable)
    return (
      <Card>
        <h2 className="text-base font-semibold text-text-primary">{title}</h2>
        <p className="mt-1 text-[13px] text-text-secondary">
          {emptyNote ??
            (ready
              ? 'Needs at least one paid car in this period. It starts from the actual figures, then lets you change them.'
              : `Needs this period’s ${label} ad spend and Alaan spend first. It starts from the actual figures, then lets you change them.`)}
        </p>
      </Card>
    )

  const diff = (was: number | null, now: number | null, kind: 'money' | 'num' | 'times') => {
    if (was === null || now === null || !changed) return null
    const d = now - was
    if (Math.abs(d) < (kind === 'times' ? 0.005 : 0.5)) return { text: 'no change', dir: 0 }
    const sign = d > 0 ? '+' : '−'
    const by = Math.abs(d)
    return { text: kind === 'money' ? `${sign}AED ${whole.format(Math.round(by))}` : kind === 'times' ? `${sign}${by.toFixed(2)}×` : `${sign}${count(by)}`, dir: d > 0 ? 1 : -1 }
  }
  const tiles: { label: string; was: number | null; now: number | null; fmt: (v: number | null) => string; kind: 'money' | 'num' | 'times'; good?: boolean }[] = [
    { label: 'Inquiries', was: base.inquiries, now: inquiries, fmt: count, kind: 'num', good: true },
    { label: 'Customers', was: base.customers, now: customers, fmt: count, kind: 'num', good: true },
    { label: 'Cars inspected', was: base.cars, now: cars, fmt: count, kind: 'num', good: true },
    { label: 'Revenue', was: base.revenue, now: revenue, fmt: money, kind: 'money', good: true },
    { label: base.agencyFee ? 'Ads + agency + other' : 'Ads + other marketing', was: wasMarketing, now: marketing, fmt: money, kind: 'money' },
    { label: 'Inspection cost', was: base.inspectionCost, now: inspection, fmt: money, kind: 'money' },
    { label: 'Profit per car', was: base.cars ? wasProfit / base.cars : null, now: profit !== null && cars ? profit / cars : null, fmt: money, kind: 'money', good: true },
    { label: 'ROAS', was: base.adSpend ? base.revenue / base.adSpend : null, now: revenue !== null && spend ? revenue / spend : null, fmt: times, kind: 'times', good: true },
  ]
  const change = diff(wasProfit, profit, 'money')

  const row = (f: Field) => {
    const was = actual[f.key]
    const now = f.key === 'cac' ? cacOf(v) : v[f.key]
    const top = Math.max(f.max, was ? roundUp(was * 1.25) : 0)
    const max = now !== null && now > top ? roundUp(now * 1.25) : top
    const isMoved = f.key === 'cac' ? now !== null && was !== null && Math.abs(now - was) > 0.5 : moved(f.key)
    // The thumb is 26px wide, so its centre runs from 13px to the end less 13px.
    const at = (n: number | null) => `calc(13px + (100% - 26px) * ${n === null ? 0 : Math.max(0, Math.min(1, n / max))})`
    const pct = isMoved && now !== null && was ? Math.round(((now - was) / was) * 100) : 0
    return (
      <div key={f.key} className="px-3 py-2.5 sm:px-4 sm:py-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <label htmlFor={`${uid}-${f.key}`} className="flex items-center gap-1.5 text-[14px] font-semibold leading-snug text-text-primary">
              {f.label}
            </label>
            <p className="hidden text-[11.5px] leading-snug text-text-secondary sm:block">{f.key === 'cost' && costNote ? costNote : f.note}</p>
          </div>
          <div className="flex h-10 shrink-0 items-center rounded-xl border border-border bg-card pl-3 pr-3 focus-within:border-text-secondary sm:h-11">
            {f.unit === 'AED' && <span className="mr-1.5 text-[12px] font-medium text-text-secondary">AED</span>}
            <input
              id={`${uid}-${f.key}`}
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              value={now ?? ''}
              onChange={(e) => {
                const n = e.target.value === '' ? null : Math.max(0, Number(e.target.value))
                set(f.key, f.key === 'conv' && n !== null ? Math.min(100, n) : n)
              }}
              className="no-spinner w-[84px] bg-transparent text-right text-[16px] font-semibold tabular-nums text-text-primary outline-none"
            />
            {f.unit !== 'AED' && <span className="ml-1.5 text-[12px] font-medium text-text-secondary">{f.unit}</span>}
          </div>
        </div>
        <div className="relative mt-0 sm:mt-1">
          <input
            type="range"
            aria-label={`${title === 'What if' ? '' : `${label} `}${f.label} slider`}
            className="wi-range"
            min={0}
            max={max}
            step={f.step}
            value={Math.min(now ?? 0, max)}
            style={{ '--p': at(now) } as React.CSSProperties}
            onChange={(e) => set(f.key, Number(e.target.value))}
          />
          {was !== null && <span aria-hidden title="Actual" className="pointer-events-none absolute top-[7px] h-4 w-[3px] -translate-x-1/2 rounded bg-text-secondary opacity-70" style={{ left: at(was) }} />}
        </div>
        <div className="flex items-center justify-between gap-2 text-[11.5px] text-text-secondary">
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block h-3 w-[3px] rounded bg-text-secondary opacity-70" />
            Actual {inUnit(f.unit, was === null ? null : two(was))}
          </span>
          {isMoved && (
            <span className="flex items-center gap-3">
              {pct !== 0 && (
                <b className="font-semibold tabular-nums text-text-primary">
                  {pct > 0 ? '+' : '−'}
                  {Math.abs(pct)}%
                </b>
              )}
              <button
                type="button"
                onClick={() => setV((x) => ({ ...x, ...(f.key === 'cac' ? { conv: actual.conv === null ? null : two(actual.conv) } : { [f.key]: was === null ? null : two(was) }) }))}
                className="-my-2.5 py-2.5 font-semibold text-text-primary underline underline-offset-2"
              >
                Reset
              </button>
            </span>
          )}
        </div>
      </div>
    )
  }

  const scale = Math.max(Math.abs(wasProfit), Math.abs(profit ?? 0), 1)
  const bar = (name: string, n: number | null, strong: boolean) => (
    <div className="flex items-center gap-3">
      <span className={cn('w-14 shrink-0 text-[11.5px]', strong ? 'font-semibold text-text-primary' : 'text-text-secondary')}>{name}</span>
      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-subtle">
        <div
          className={cn('h-full rounded-full transition-[width] duration-200', n !== null && n < 0 ? 'bg-fail' : strong ? 'bg-text-secondary' : 'bg-border')}
          style={{ width: `${n === null ? 0 : Math.max(2, (Math.abs(n) / scale) * 100)}%` }}
        />
      </div>
      <span className={cn('w-[88px] shrink-0 text-right text-[12px] tabular-nums', strong ? 'font-semibold text-text-primary' : 'text-text-secondary')}>{money(n)}</span>
    </div>
  )
  const tone = profit === null ? 'text-text-primary' : profit < 0 ? 'text-fail' : 'text-chart-positive'
  const changeTone = change?.dir === 1 ? 'text-chart-positive' : 'text-fail'

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-text-primary">{title}</h2>
          <p className="mt-1 hidden max-w-2xl text-[12.5px] leading-snug text-text-secondary sm:block">
            Drag a slider, or type a number, to see what {label} would have done. The small mark on each slider is the actual.{headerExtra ? '' : ' Nothing is saved.'} {note}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {headerExtra}
          <button type="button" onClick={() => setV(rounded())} disabled={!changed} className="btn-secondary h-10 px-4 text-sm disabled:cursor-not-allowed disabled:opacity-50">
            {resetLabel ?? 'Back to actual'}
          </button>
        </div>
      </div>

      {/* Phones and tablets: the result stays in view under the jump row while the sliders move. */}
      <div className="sticky top-[53px] z-20 -mx-5 mt-4 md:top-[118px] lg:hidden">
        <div className="flex items-center justify-between gap-3 border-b border-border bg-card px-5 py-2.5 shadow-sm">
          <div className="min-w-0">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-text-secondary">Profit if</p>
            <p className={cn('whitespace-nowrap text-[21px] font-semibold leading-tight tabular-nums', tone)}>{money(profit)}</p>
          </div>
          <div className="text-right text-[11.5px] text-text-secondary">
            <p>Actual {money(wasProfit)}</p>
            {change && change.dir !== 0 && <p className={cn('text-[12.5px] font-semibold tabular-nums', changeTone)}>{change.text}</p>}
          </div>
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:mt-4 sm:gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start lg:gap-6">
        <div className="overflow-hidden rounded-card-lg border border-border bg-card">
          {GROUPS.map((g, i) => (
            <section key={g.title} className={i ? 'border-t border-border' : ''}>
              <h3 className="px-3 pb-0 pt-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-text-secondary sm:px-4 sm:pb-1 sm:pt-4">{g.title}</h3>
              <div className="divide-y divide-border">{g.fields.filter((f) => f.key !== 'agency' || base.agencyFee > 0).map(row)}</div>
            </section>
          ))}
        </div>
        <aside className="space-y-3 lg:sticky lg:top-32">
          {!full && <p className="text-[12.5px] font-semibold text-attention">Fill in every number (cost per inquiry above 0) to see the result.</p>}
          <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
            {tiles.map((t) => {
              const d = diff(t.was, t.now, t.kind)
              return (
                <div key={t.label} className="min-w-0 rounded-card border border-border bg-card px-3 py-2 sm:px-3.5 sm:py-3">
                  <p className="text-[12px] font-medium leading-snug text-text-secondary">{t.label}</p>
                  <p className="mt-0.5 whitespace-nowrap text-[17px] font-semibold leading-tight tabular-nums text-text-primary sm:text-[20px]">{t.fmt(t.now)}</p>
                  <p className="mt-0.5 text-[11.5px] leading-snug text-text-secondary">
                    was {t.fmt(t.was)}
                    {d && d.dir !== 0 && (
                      <b className={cn('ml-1.5 font-semibold tabular-nums', !t.good ? 'text-text-secondary' : d.dir > 0 ? 'text-chart-positive' : 'text-fail')}>{d.text}</b>
                    )}
                  </p>
                </div>
              )
            })}
          </div>
          <div className="hidden rounded-card-lg border border-border bg-card px-5 py-4 lg:block">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-text-secondary">Contribution profit</p>
                <p className={cn('whitespace-nowrap text-[32px] font-semibold leading-[1.1] tracking-tight tabular-nums', tone)}>{money(profit)}</p>
              </div>
              {change && change.dir !== 0 && <span className={cn('mt-1 shrink-0 text-[13px] font-semibold tabular-nums', changeTone)}>{change.text}</span>}
            </div>
            <div className="mt-3.5 space-y-2">
              {bar('Actual', wasProfit, false)}
              {bar('What if', profit, true)}
            </div>
          </div>
        </aside>
      </div>
    </Card>
  )
}
