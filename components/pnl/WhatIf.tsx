'use client'

import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ForecastSeed } from '@/lib/pnl'
import { Card, CardTitle } from '@/components/marketing/ui'
import { DASH, aed, aedPlain, pct } from './format'

/**
 * "What if…" forecast (Figma 91:2). Pure client-side: five assumptions, each a
 * slider plus a synced number box. Payroll follows the client's formula (v325):
 * fixed salaries + inspections × average inspector commission, from Payroll's
 * settings — typed in by hand only until Payroll is set up. "Reset" re-seeds
 * from the base month's actuals.
 */

type Key = 'inspections' | 'aov' | 'marketing' | 'fuel' | 'other' | 'payroll'
type Values = Record<Key, string>

interface Field {
  key: Exclude<Key, 'payroll'>
  label: string
  unit: 'AED' | 'cars'
  step: number
  floorMax: number
  hint?: string
}

const FIELDS: Field[] = [
  { key: 'inspections', label: 'Expected inspections', unit: 'cars', step: 1, floorMax: 100 },
  { key: 'aov', label: 'Expected average order value', unit: 'AED', step: 5, floorMax: 800 },
  { key: 'marketing', label: 'Expected marketing spend', unit: 'AED', step: 100, floorMax: 20000 },
  { key: 'fuel', label: 'Fuel per inspection', unit: 'AED', step: 1, floorMax: 100 },
  { key: 'other', label: 'Other operating costs', unit: 'AED', step: 100, floorMax: 20000, hint: 'Vehicle, tools and overhead for the month' },
]

const str = (v: number | null) => (v === null ? '' : String(Math.round(v)))
const n = (s: string) => {
  const v = parseFloat(s)
  return Number.isFinite(v) && v > 0 ? v : 0
}

function fromSeed(seed: ForecastSeed, payroll: string): Values {
  return {
    inspections: str(seed.inspections),
    aov: str(seed.aov),
    marketing: str(seed.marketing),
    fuel: str(seed.fuelPerInspection),
    other: str(seed.otherOperating),
    payroll,
  }
}

export function WhatIf({
  seed,
  baseLabel,
  baseShort,
  isCurrentMonth,
  isPeriod,
  actualNet,
  fuelTracked,
}: {
  seed: ForecastSeed
  baseLabel: string
  baseShort: string
  isCurrentMonth: boolean
  /** The selected period IS the base month; otherwise the panel says what it's seeded from. */
  isPeriod: boolean
  /** Net profit of the base month so far (before payroll when it has none). */
  actualNet: number
  fuelTracked: boolean
}) {
  const basis = seed.payrollBasis
  const seededPayroll = seed.payroll !== null
  const [v, setV] = useState<Values>(() => fromSeed(seed, str(seed.payroll)))
  const set = (k: Key, s: string) => setV((o) => ({ ...o, [k]: s }))

  const cars = n(v.inspections)
  const revenue = cars * n(v.aov)
  const costs = n(v.marketing) + n(v.fuel) * cars + n(v.other)
  // With pay settings, payroll moves with the inspections; before them it's typed in.
  const payroll = basis ? basis.fixed + cars * basis.avgCommission : v.payroll.trim() === '' ? null : n(v.payroll)
  const totalCosts = costs + (payroll ?? 0)
  const net = revenue - totalCosts
  const margin = revenue > 0 ? net / revenue : null
  const perCar = cars > 0 ? net / cars : null

  const seedMax: Record<Field['key'], number> = {
    inspections: seed.inspections,
    aov: seed.aov ?? 0,
    marketing: seed.marketing,
    fuel: seed.fuelPerInspection ?? 0,
    other: seed.otherOperating,
  }

  const actualLabel = isCurrentMonth ? 'This month so far' : `${baseShort} actual`
  const scale = Math.max(1, Math.abs(actualNet), Math.abs(net))

  return (
    <Card>
      <CardTitle
        title="What if…"
        sub={`${isPeriod ? '' : `Monthly forecast · based on ${baseLabel} · `}${basis || seededPayroll ? 'Drag a slider or type an exact number' : 'Drag a slider or type an exact number — payroll is typed in until Payroll is set up'}`}
        right={
          <button
            type="button"
            onClick={() => setV((o) => fromSeed(seed, seededPayroll ? str(seed.payroll) : o.payroll))}
            className="inline-flex items-center gap-1.5 rounded-[10px] bg-subtle px-3 py-2 text-[12.5px] font-semibold text-text-primary transition hover:brightness-95"
            title={`Seed the assumptions from ${baseLabel}'s actuals`}
          >
            <RotateCcw size={13} strokeWidth={2.4} />
            {isCurrentMonth ? 'Reset to this month' : `Reset to ${baseShort}`}
          </button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-9">
        <div className="space-y-5">
          {FIELDS.map((f) => {
            const value = n(v[f.key])
            const max = Math.max(f.floorMax, Math.ceil((seedMax[f.key] * 2) / f.step) * f.step, value)
            const id = `whatif-${f.key}`
            return (
              <div key={f.key}>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <label htmlFor={id} className="min-w-0 text-[13.5px] font-medium text-text-secondary">
                    {f.label}
                    {f.key === 'fuel' && !fuelTracked && <span className="block text-[12px] font-normal text-text-secondary">Fuel isn’t tracked yet — enter an estimate</span>}
                    {f.hint && <span className="block text-[12px] font-normal text-text-secondary">{f.hint}</span>}
                  </label>
                  <NumberBox id={id} unit={f.unit} value={v[f.key]} step={f.step} onChange={(s) => set(f.key, s)} />
                </div>
                <input
                  type="range"
                  aria-label={f.label}
                  min={0}
                  max={max}
                  step={f.step}
                  value={value}
                  onChange={(e) => set(f.key, e.target.value)}
                  className="h-1.5 w-full cursor-pointer accent-chart-1"
                />
              </div>
            )
          })}
          {/* Payroll: the last assumption, on its own rule (derived from Payroll, or typed in). */}
          {basis ? (
            <div className="border-t border-border pt-4">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-[13.5px] font-medium text-text-secondary">Forecast payroll</p>
                <p className="text-[14px] font-semibold tabular-nums text-text-primary">{aed(payroll)}</p>
              </div>
              <p className="mt-1 text-[12px] leading-snug text-text-secondary">
                {aed(basis.fixed)} fixed salaries + {Math.round(cars)} inspections × {aed(basis.avgCommission)} average inspector commission. Set in Payroll.
              </p>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
              <label htmlFor="whatif-payroll" className="min-w-0 text-[13.5px] font-medium text-text-secondary">
                Monthly payroll
                <span className="block text-[12px] font-normal text-text-secondary">
                  {seededPayroll ? `Salaries and commission — from ${baseShort}’s payroll` : 'Salaries + commission — typed in until Payroll is set up'}
                </span>
              </label>
              <NumberBox id="whatif-payroll" unit="AED" value={v.payroll} step={500} placeholder="type it" onChange={(s) => set('payroll', s)} />
            </div>
          )}
        </div>

        {/* The result: theme tokens (a light teal wash), so it reads in both themes and stays
            quieter than the page's one dark hero. */}
        <div className="flex flex-col rounded-[14px] border border-chart-1/25 bg-chart-1/[0.06] p-5 sm:p-6">
          <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-text-secondary">
            Forecast net profit{payroll === null && ' · before payroll'}
          </p>
          <p className={cn('mt-2 whitespace-nowrap text-[40px] font-semibold leading-none tracking-tight tabular-nums sm:text-[48px]', net < 0 ? 'text-fail' : 'text-text-primary')}>
            {aedPlain(net)}
          </p>
          <p className="mt-2.5 text-[13px] text-text-secondary tabular-nums">
            {pct(margin)} margin · {aedPlain(perCar)} per car
          </p>

          <div className="mt-6 space-y-3.5">
            {[
              { label: actualLabel, value: actualNet, bar: 'bg-chart-2' },
              { label: 'Forecast', value: net, bar: 'bg-chart-1' },
            ].map((b) => (
              <div key={b.label}>
                <div className="mb-1.5 flex items-center justify-between text-[12.5px]">
                  <span className="text-text-secondary">{b.label}</span>
                  <span className={cn('font-semibold tabular-nums', b.value < 0 ? 'text-fail' : 'text-text-primary')}>{aedPlain(b.value)}</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-subtle">
                  <div className={cn('h-full rounded-full', b.value < 0 ? 'bg-fail' : b.bar)} style={{ width: `${(Math.abs(b.value) / scale) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>

          {/* Three figures split by rules, not three boxes. */}
          <dl className="mt-6 grid grid-cols-1 divide-y divide-border border-y border-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            {[
              ['Revenue', aed(revenue)],
              ['Payroll', payroll === null ? `AED ${DASH}` : aed(payroll)],
              ['Total costs', aed(totalCosts)],
            ].map(([l, val]) => (
              <div key={l} className="flex min-w-0 items-baseline justify-between gap-3 py-2.5 sm:block sm:px-3 sm:py-3 sm:first:pl-0 sm:last:pr-0">
                <dt className="text-[12px] text-text-secondary">{l}</dt>
                <dd className="truncate text-[14px] font-semibold text-text-primary tabular-nums">{val}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-[12px] leading-snug text-text-secondary">
            Revenue = inspections × average order value. Total costs = payroll + marketing + fuel × inspections + other operating costs.
          </p>
        </div>
      </div>
    </Card>
  )
}

function NumberBox({
  id,
  unit,
  value,
  step,
  placeholder,
  onChange,
}: {
  id: string
  unit: 'AED' | 'cars'
  value: string
  step: number
  placeholder?: string
  onChange: (s: string) => void
}) {
  return (
    <div className="flex h-9 w-[132px] shrink-0 items-center gap-1.5 rounded-[10px] border border-border bg-card px-2.5 focus-within:border-chart-1">
      {unit === 'AED' && <span className="text-[11.5px] font-medium text-text-secondary">AED</span>}
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={0}
        step={step}
        value={value}
        placeholder={placeholder ?? DASH}
        onChange={(e) => onChange(e.target.value)}
        className="w-full min-w-0 bg-transparent text-[14px] font-semibold text-text-primary tabular-nums outline-none placeholder:font-normal placeholder:text-text-muted"
      />
      {unit === 'cars' && <span className="text-[11.5px] font-medium text-text-secondary">cars</span>}
    </div>
  )
}
