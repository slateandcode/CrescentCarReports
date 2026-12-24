'use client'

import { useEffect, useId, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ForecastBase, SourceSeed } from '@/lib/pnl'
import type { B2BValues, ClientRow, SimpleValues } from '@/lib/pnl-scenarios'
import { Card } from '@/components/marketing/ui'

/**
 * The P&L forecast's boxes for sources without ad spend: Referral and Other
 * (cars, price, cost) and B2B (one block per client). Google, Meta and TikTok
 * use Marketing's own what-if (components/marketing/WhatIf.tsx).
 */

export interface BoxResult {
  revenue: number
  marketing: number
  inspection: number
  cars: number
  /** B2B: the clients one by one. */
  parts?: { label: string; revenue: number }[]
}

/** Every source but B2B starts at this price per car, AED (the client's preset). */
export const PRESET_PRICE = 350

/** What was typed, as an amount; empty or below zero counts as 0. */
export const amountOf = (s: string) => {
  const n = parseFloat(s)
  return Number.isFinite(n) && n > 0 ? n : 0
}

const nf = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })
const money = (v: number) => `${Math.round(v) < 0 ? '−' : ''}AED ${nf.format(Math.abs(Math.round(v)))}`

const INPUT = 'no-spinner bg-transparent text-right font-semibold tabular-nums text-text-primary outline-none'
const FRAME = 'flex items-center rounded-xl border border-border bg-card px-3 focus-within:border-text-secondary'
const UNIT = 'text-[12px] font-medium text-text-secondary'
export const TEXT_INPUT =
  'h-10 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-[14px] text-text-primary outline-none placeholder:font-normal placeholder:text-text-muted focus:border-text-secondary'

export function NumberBox({ id, value, onChange, unit, className, inputClass }: { id: string; value: string; onChange: (v: string) => void; unit: string; className?: string; inputClass?: string }) {
  return (
    <div className={cn(FRAME, className)}>
      {unit === 'AED' && <span className={cn('mr-1.5', UNIT)}>AED</span>}
      <input id={id} type="number" inputMode="decimal" min={0} step="any" value={value} onChange={(e) => onChange(e.target.value)} className={cn(INPUT, inputClass)} />
      {unit !== 'AED' && <span className={cn('ml-1.5', UNIT)}>{unit}</span>}
    </div>
  )
}

/** A number with a slider under it; the small mark on the slider is the actual. */
function SliderRow({
  label,
  slider,
  note,
  unit,
  value,
  max,
  actual,
  onChange,
}: {
  label: string
  /** What a screen reader calls the slider. */
  slider: string
  note?: string
  unit: 'AED' | 'cars'
  value: string
  max: number
  /** null for a client that doesn't exist yet. */
  actual: number | null
  onChange: (v: string) => void
}) {
  const id = useId()
  const now = amountOf(value)
  const top = Math.max(max, now)
  // The thumb is 26px wide, so its centre runs from 13px to the end less 13px.
  const at = (n: number) => `calc(13px + (100% - 26px) * ${Math.max(0, Math.min(1, n / top))})`
  return (
    <div className={cn('px-3 py-2.5 sm:px-4', note ? 'sm:py-3.5' : 'sm:py-3')}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <label htmlFor={id} className={cn('font-semibold leading-snug text-text-primary', note ? 'text-[14px]' : 'text-[13.5px]')}>
            {label}
          </label>
          {note && <p className="hidden text-[11.5px] leading-snug text-text-secondary sm:block">{note}</p>}
        </div>
        <NumberBox id={id} value={value} onChange={onChange} unit={unit} className={cn('h-10 shrink-0', note && 'sm:h-11')} inputClass="w-[84px] text-[16px]" />
      </div>
      <div className={cn('relative', note && 'sm:mt-1')}>
        <input
          type="range"
          aria-label={slider}
          className="wi-range"
          min={0}
          max={top}
          step={1}
          value={now}
          style={{ '--p': at(now) } as React.CSSProperties}
          onChange={(e) => onChange(e.target.value)}
        />
        {actual !== null && <span aria-hidden title="Actual" className="pointer-events-none absolute top-[7px] h-4 w-[3px] -translate-x-1/2 rounded bg-text-secondary opacity-70" style={{ left: at(actual) }} />}
      </div>
      <p className="flex items-center gap-1.5 text-[11.5px] text-text-secondary">
        <span aria-hidden className="inline-block h-3 w-[3px] rounded bg-text-secondary opacity-70" />
        {actual === null ? 'New client' : `Actual ${unit === 'AED' ? money(actual) : `${actual} cars`}`}
      </p>
    </div>
  )
}

type Totals = { cars: number; revenue: number; cost: number }

/** Four figures against the actual, over the contribution profit. */
function Results({ now, was, bars = false }: { now: Totals; was: Totals; bars?: boolean }) {
  const profit = now.revenue - now.cost
  const wasProfit = was.revenue - was.cost
  const tiles = [
    { label: 'Cars inspected', now: now.cars, was: was.cars, fmt: (v: number) => String(Math.round(v)), good: true },
    { label: 'Revenue', now: now.revenue, was: was.revenue, fmt: money, good: true },
    { label: 'Inspection cost', now: now.cost, was: was.cost, fmt: money, good: false },
    { label: 'Profit per car', now: now.cars ? profit / now.cars : 0, was: was.cars ? wasProfit / was.cars : 0, fmt: money, good: true },
  ]
  const scale = Math.max(Math.abs(wasProfit), Math.abs(profit), 1)
  return (
    <aside className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
        {tiles.map((t) => {
          const by = t.now - t.was
          return (
            <div key={t.label} className="min-w-0 rounded-card border border-border bg-card px-3 py-2 sm:px-3.5 sm:py-3">
              <p className="text-[12px] font-medium leading-snug text-text-secondary">{t.label}</p>
              <p className="mt-0.5 whitespace-nowrap text-[17px] font-semibold leading-tight tabular-nums text-text-primary sm:text-[20px]">{t.fmt(t.now)}</p>
              <p className="mt-0.5 text-[11.5px] leading-snug text-text-secondary">
                was {t.fmt(t.was)}
                {Math.abs(by) >= 0.5 && (
                  <b className={cn('ml-1.5 font-semibold tabular-nums', !t.good ? 'text-text-secondary' : by > 0 ? 'text-chart-positive' : 'text-fail')}>
                    {by > 0 ? '+' : '−'}
                    {t.fmt(Math.abs(by))}
                  </b>
                )}
              </p>
            </div>
          )
        })}
      </div>
      <div className="rounded-card-lg border border-border bg-card px-4 py-3 sm:px-5 sm:py-4">
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-text-secondary">Contribution profit</p>
        <p className={cn('whitespace-nowrap font-semibold leading-[1.1] tracking-tight tabular-nums sm:text-[32px]', bars ? 'text-[32px]' : 'text-[28px]', profit < 0 ? 'text-fail' : 'text-chart-positive')}>
          {money(profit)}
        </p>
        {bars ? (
          <div className="mt-3.5 space-y-2">
            {[
              { name: 'Actual', v: wasProfit, strong: false },
              { name: 'What if', v: profit, strong: true },
            ].map((b) => (
              <div key={b.name} className="flex items-center gap-3">
                <span className={cn('w-14 shrink-0 text-[11.5px]', b.strong ? 'font-semibold text-text-primary' : 'text-text-secondary')}>{b.name}</span>
                <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-subtle">
                  <div
                    className={cn('h-full rounded-full transition-[width] duration-200', b.v < 0 ? 'bg-fail' : b.strong ? 'bg-text-secondary' : 'bg-border')}
                    style={{ width: `${Math.max(2, (Math.abs(b.v) / scale) * 100)}%` }}
                  />
                </div>
                <span className={cn('w-[88px] shrink-0 text-right text-[12px] tabular-nums', b.strong ? 'font-semibold text-text-primary' : 'text-text-secondary')}>{money(b.v)}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-[12px] text-text-secondary">Actual {money(wasProfit)}</p>
        )}
      </div>
    </aside>
  )
}

function BoxCard({ title, sub, header, onReset, children }: { title: string; sub: string; header: React.ReactNode; onReset: () => void; children: React.ReactNode }) {
  return (
    <Card className="p-4 sm:p-[22px]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-text-primary">{title}</h2>
          <p className="mt-1 hidden max-w-2xl text-[12.5px] leading-snug text-text-secondary sm:block">{sub}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {header}
          <button type="button" onClick={onReset} className="btn-secondary h-10 px-4 text-sm">
            Reset
          </button>
        </div>
      </div>
      <div className="mt-3 grid gap-3 sm:mt-4 sm:gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start lg:gap-6">{children}</div>
    </Card>
  )
}

/** Tell the page what a box came to whenever a figure (`key`) moves. */
function useReport(onResult: (r: BoxResult) => void, result: BoxResult, key: string) {
  useEffect(() => {
    onResult(result)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the figures decide, not the objects' identity
  }, [key])
}

interface BoxProps<V> {
  seed: SourceSeed
  baseLabel: string
  /** Saved values to start from. */
  initial?: V
  onResult: (r: BoxResult) => void
  onValues: (v: V) => void
  header: React.ReactNode
}

/** Referral and Other: cars × price − cost. */
export function SimpleBox({ seed, baseLabel, initial, onResult, onValues, header }: BoxProps<SimpleValues>) {
  const was = { cars: seed.cars, aov: Math.round(seed.aov ?? 0), cost: Math.round(seed.costPerCar) }
  const [v, setV] = useState<SimpleValues>(initial ?? { cars: String(was.cars), aov: String(PRESET_PRICE), cost: String(was.cost) })
  const cars = amountOf(v.cars)
  const revenue = cars * amountOf(v.aov)
  const cost = cars * amountOf(v.cost)
  useReport(onResult, { revenue, marketing: 0, inspection: cost, cars }, `${revenue}|${cost}|${cars}`)
  useEffect(() => {
    onValues(v)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as above
  }, [v])

  const rows: { key: keyof SimpleValues; label: string; note: string; unit: 'AED' | 'cars'; max: number }[] = [
    { key: 'cars', label: 'Cars inspected', note: 'In the month', unit: 'cars', max: Math.max(40, was.cars * 2) },
    { key: 'aov', label: 'Price per car (AOV)', note: 'Revenue ÷ cars', unit: 'AED', max: Math.max(800, Math.ceil(was.aov * 1.25)) },
    { key: 'cost', label: 'Inspection cost per car', note: 'Fuel and commission. Gateway fees are separate', unit: 'AED', max: Math.max(150, Math.ceil(was.cost * 1.25)) },
  ]
  return (
    <BoxCard
      title={`${seed.label} · what if`}
      sub={`No ad spend here, so it is cars, price and cost. Based on ${baseLabel}.`}
      header={header}
      onReset={() => setV({ cars: String(was.cars), aov: String(was.aov), cost: String(was.cost) })}
    >
      <div className="divide-y divide-border overflow-hidden rounded-card-lg border border-border bg-card">
        {rows.map((r) => (
          <SliderRow key={r.key} label={r.label} slider={`${seed.label} ${r.label} slider`} note={r.note} unit={r.unit} max={r.max} actual={was[r.key]} value={v[r.key]} onChange={(x) => setV((o) => ({ ...o, [r.key]: x }))} />
        ))}
      </div>
      <Results now={{ cars, revenue, cost }} was={{ cars: was.cars, revenue: was.cars * was.aov, cost: was.cars * was.cost }} bars />
    </BoxCard>
  )
}

/** B2B: one block per client, one inspection cost for all of them. */
export function ClientsBox({ seed, clients, baseLabel, initial, onResult, onValues, header }: BoxProps<B2BValues> & { clients: ForecastBase['b2bClients'] }) {
  const costId = useId()
  const wasCost = Math.round(seed.costPerCar)
  const start = (): B2BValues => ({ rows: clients.map((c) => ({ id: c.key, label: c.label, cars: String(c.cars), aov: String(Math.round(c.aov)) })), cost: String(wasCost) })
  const [v, setV] = useState<B2BValues>(initial ?? start)
  const parts = v.rows.map((r) => ({ label: r.label, cars: amountOf(r.cars), revenue: amountOf(r.cars) * amountOf(r.aov) }))
  const cars = parts.reduce((a, p) => a + p.cars, 0)
  const revenue = parts.reduce((a, p) => a + p.revenue, 0)
  const cost = cars * amountOf(v.cost)
  const wasCars = clients.reduce((a, c) => a + c.cars, 0)
  useReport(onResult, { revenue, marketing: 0, inspection: cost, cars, parts }, JSON.stringify([cost, parts]))
  useEffect(() => {
    onValues(v)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as above
  }, [v])
  const set = (id: string, change: Partial<ClientRow>) => setV((o) => ({ ...o, rows: o.rows.map((r) => (r.id === id ? { ...r, ...change } : r)) }))

  return (
    <BoxCard
      title="B2B · what if"
      sub={`Bank transfer, so no gateway fee. Each client has their own volume and price. Based on ${baseLabel}.`}
      header={header}
      onReset={() => setV(start())}
    >
      <div className="space-y-3">
        {v.rows.map((r) => {
          const was = clients.find((c) => c.key === r.id)
          const name = r.label || 'New client'
          return (
            <div key={r.id} className="overflow-hidden rounded-card-lg border border-border bg-card">
              <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5 sm:px-4">
                {r.added ? (
                  <>
                    <input aria-label="Client name" value={r.label} maxLength={60} placeholder="Client name, e.g. Kandy Cars" onChange={(e) => set(r.id, { label: e.target.value })} className={cn(TEXT_INPUT, 'font-semibold')} />
                    <button
                      type="button"
                      aria-label="Remove this client"
                      onClick={() => setV((o) => ({ ...o, rows: o.rows.filter((x) => x.id !== r.id) }))}
                      className="grid h-10 w-9 shrink-0 place-items-center rounded-[10px] text-text-secondary hover:bg-subtle"
                    >
                      <Trash2 size={15} strokeWidth={2.2} />
                    </button>
                  </>
                ) : (
                  <p className="text-[14px] font-semibold text-text-primary">{r.label}</p>
                )}
              </div>
              <div className="divide-y divide-border">
                <SliderRow label="Cars a month" slider={`${name} cars a month slider`} unit="cars" value={r.cars} max={Math.max(40, Math.ceil((was?.cars ?? 10) * 3))} actual={was ? was.cars : null} onChange={(x) => set(r.id, { cars: x })} />
                <SliderRow
                  label="Price per car"
                  slider={`${name} price per car slider`}
                  unit="AED"
                  value={r.aov}
                  max={Math.max(800, Math.ceil((was?.aov ?? PRESET_PRICE) * 1.5))}
                  actual={was ? Math.round(was.aov) : null}
                  onChange={(x) => set(r.id, { aov: x })}
                />
              </div>
            </div>
          )
        })}
        <button
          type="button"
          onClick={() => setV((o) => ({ ...o, rows: [...o.rows, { id: `n${Date.now()}`, label: '', cars: '10', aov: String(PRESET_PRICE), added: true }] }))}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-subtle px-3.5 text-[13px] font-semibold text-text-primary transition hover:brightness-95"
        >
          <Plus size={14} strokeWidth={2.4} /> Add a client
        </button>
        <div className="flex items-center justify-between gap-3 rounded-card-lg border border-border bg-card px-3 py-2.5 sm:px-4 sm:py-3">
          <label htmlFor={costId} className="text-[13.5px] font-semibold text-text-primary">
            Inspection cost per car
            <span className="block text-[11.5px] font-normal text-text-secondary">Fuel and commission, the same for every client</span>
          </label>
          <NumberBox id={costId} value={v.cost} onChange={(x) => setV((o) => ({ ...o, cost: x }))} unit="AED" className="h-10 shrink-0" inputClass="w-[84px] text-[16px]" />
        </div>
      </div>
      <Results now={{ cars, revenue, cost }} was={{ cars: wasCars, revenue: clients.reduce((a, c) => a + c.cars * c.aov, 0), cost: wasCars * wasCost }} />
    </BoxCard>
  )
}
