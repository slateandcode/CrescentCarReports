'use client'

import { useState } from 'react'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import type { PnlMonth } from '@/lib/pnl'
import { periodHref } from '@/lib/period-href'
import { Segmented } from '@/components/marketing/Segmented'
import { DASH, aed, aedSigned, compact, num, niceStep, pct } from './format'

/**
 * Monthly history (Figma 91:2 chart, 97:2 table; the table first, as in the
 * client's v515). Each month's bar is its
 * revenue split into costs (orange, from zero) and profit kept (green on top).
 * In a loss month the costs bar rises above the revenue marker and the loss
 * hangs below zero in red. Months without data stay blank. Every month's name
 * (chart axis, table row) opens that month's statement (client v329 history).
 */

type View = 'chart' | 'table'

/** This page for one month: `/pnl?period=month&m=YYYY-MM` (lib/overview.ts parsePeriod). */
const statementHref = (month: string) => periodHref('month', month, '/pnl')

export function MonthByMonth({
  months,
  year,
  highlight,
  allTime,
  currentYear,
}: {
  months: PnlMonth[]
  year: number
  /** YYYY-MM of every month of the selected period (a quarter's three, a year's twelve). */
  highlight: string[]
  /** All time is selected: the chart still shows one calendar year (this one). */
  allTime: boolean
  currentYear: boolean
}) {
  const [view, setView] = useState<View>('table')
  const first = months.findIndex((m) => m.hasData)
  const lastPast = months.reduce((a, m, i) => (m.future ? a : i), -1)
  const visible = first < 0 ? months.filter((m) => !m.future) : months.slice(first, lastPast + 1)
  // Column headers say "excl. payroll" only when NO month has payroll; when just some
  // months lack it, their Payroll cell already reads "AED –".
  const withLines = visible.filter((m) => m.lines)
  const payrollMissing = withLines.length > 0 && withLines.every((m) => m.lines!.payroll === null)

  return (
    <section className="rounded-card-lg border border-border bg-card p-5 sm:p-[22px]">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold leading-tight text-text-primary">Monthly history</h2>
          <p className="mt-1 text-[12.5px] leading-snug text-text-secondary">
            {allTime ? `${year} · all-time totals are above · ` : `${year} · `}
            {view === 'chart'
              ? 'Costs in orange, profit kept in green · tap a month for its numbers'
              : 'Newest month first · select a month to see its statement'}
          </p>
        </div>
        <Segmented<View>
          label="Monthly history view"
          value={view}
          onChange={setView}
          options={[
            { value: 'table', label: 'Table' },
            { value: 'chart', label: 'Chart' },
          ]}
        />
      </div>
      {view === 'chart' ? (
        <Chart months={visible} year={year} highlight={highlight} />
      ) : (
        <Table months={visible} year={year} payrollMissing={payrollMissing} currentYear={currentYear} />
      )}
    </section>
  )
}

// ── Chart ────────────────────────────────────────────────────────────────────

function Chart({ months, year, highlight }: { months: PnlMonth[]; year: number; highlight: string[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 720
  const PT = 30
  const PH = 230
  const AX = 58
  const H = PT + PH + 30
  // A month with cars but no money in or out has nothing to draw (no "Profit AED 0").
  const data = months.map((m) => (m.hasData && m.lines && (m.lines.revenue !== 0 || m.lines.totalCosts !== 0) ? { r: m.lines.revenue, c: m.lines.totalCosts } : null))
  const any = data.some((d) => d !== null)
  const maxPos = Math.max(0, ...data.map((d) => (d ? Math.max(d.r, d.c) : 0)))
  const maxLoss = Math.max(0, ...data.map((d) => (d ? d.c - d.r : 0)))
  const step = niceStep(maxPos || 1000)
  const topV = Math.max(step, Math.ceil(maxPos / step) * step)
  const botV = maxLoss > 0 ? -Math.ceil(maxLoss / step) * step : 0
  const Y = (v: number) => PT + ((topV - v) / (topV - botV)) * PH
  const k = Math.max(1, months.length)
  const slot = (W - AX - 8) / k
  const bw = Math.min(64, slot * 0.42)
  const X = (i: number) => AX + slot * (i + 0.5)
  const ticks: number[] = []
  for (let v = botV; v <= topV + 1e-6; v += step) ticks.push(v)

  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`Revenue, costs and profit by month, ${year}`}>
        {botV < 0 && <rect x={AX} y={Y(0)} width={W - AX - 8} height={Y(botV) - Y(0)} className="fill-fail" opacity={0.06} />}
        {ticks.map((v) => (
          <g key={v}>
            <line x1={AX} x2={W - 8} y1={Y(v)} y2={Y(v)} className={v === 0 ? 'stroke-text-muted' : 'stroke-border'} strokeWidth={1} opacity={v === 0 ? 0.9 : 0.7} />
            <text x={AX - 8} y={Y(v) + 4} textAnchor="end" className={cn('text-[11px] font-medium', v === 0 ? 'fill-text-primary' : 'fill-text-muted')}>
              {v === 0 ? 'AED 0' : `AED ${compact(v)}`}
            </text>
          </g>
        ))}

        {months.map((m, i) => {
          const d = data[i]
          const x = X(i)
          const on = hover === i
          return (
            <g key={m.month}>
              {d && (
                <>
                  {on && <rect x={x - slot / 2 + 4} y={PT - 24} width={slot - 8} height={PH + 24} rx={8} className="fill-subtle" opacity={0.7} />}
                  {d.c > 0 && <rect x={x - bw / 2} y={Y(d.c)} width={bw} height={Math.max(1.5, Y(0) - Y(d.c))} rx={5} className="fill-chart-5" />}
                  {d.r > d.c && <rect x={x - bw / 2} y={Y(d.r)} width={bw} height={Math.max(1.5, Y(d.c) - Y(d.r) + (d.c > 0 ? 5 : 0))} rx={5} className="fill-chart-positive" />}
                  {d.c > 0 && d.r > d.c && <rect x={x - bw / 2} y={Y(d.c)} width={bw} height={Math.min(5, Y(0) - Y(d.c))} className="fill-chart-5" />}
                  {d.c > d.r && <rect x={x - bw / 2} y={Y(0)} width={bw} height={Math.max(1.5, Y(d.r - d.c) - Y(0))} rx={5} className="fill-fail" />}
                  {/* Only in a loss month does the bar top stop being revenue — mark where revenue was. */}
                  {d.c > d.r && d.r > 0 && (
                    <line x1={x - bw / 2 - 5} x2={x + bw / 2 + 5} y1={Y(d.r)} y2={Y(d.r)} className="stroke-text-primary" strokeWidth={2} strokeLinecap="round" />
                  )}
                </>
              )}
              <rect
                x={x - slot / 2}
                y={0}
                width={slot}
                height={H - 30}
                fill="transparent"
                onMouseEnter={() => setHover(d ? i : null)}
                onClick={() => setHover((h) => (h === i || !d ? null : i))}
              />
            </g>
          )
        })}
      </svg>
      {/* Month names: links to that month's statement (HTML over the axis, so they stay tappable at phone size). */}
      <div className="absolute inset-x-0 bottom-0" style={{ height: `${(30 / H) * 100}%` }}>
        {months.map((m, i) => (
          <Link
            key={m.month}
            href={statementHref(m.month)}
            title={`Open the ${m.label} statement`}
            onMouseEnter={() => setHover(data[i] ? i : null)}
            className={cn(
              'absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded px-1 py-0.5 text-[11px] underline-offset-2 hover:text-chart-1 hover:underline sm:text-[12px]',
              highlight.includes(m.month) ? 'font-semibold text-text-primary' : 'font-medium text-text-secondary',
            )}
            style={{ left: `${(X(i) / W) * 100}%` }}
          >
            {m.short}
          </Link>
        ))}
      </div>
      </div>

      {!any && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-8">
          <p className="rounded-full border border-border bg-card px-3 py-1 text-center text-xs font-medium text-text-secondary">No revenue or costs recorded in {year} yet</p>
        </div>
      )}

      {hover !== null && months[hover]?.lines && (
        <Tooltip m={months[hover]} left={(X(hover) / W) * 100} flip={X(hover) > W * 0.6} />
      )}

      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[12px] font-medium text-text-secondary">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px] bg-chart-5" /> Costs
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px] bg-chart-positive" /> Profit kept
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px] bg-fail" /> Loss
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-[2px] w-4 rounded bg-text-primary" /> Revenue, in a loss month
        </span>
      </div>
    </div>
  )
}

function Tooltip({ m, left, flip }: { m: PnlMonth; left: number; flip: boolean }) {
  const l = m.lines!
  const rows: [string, string][] = [
    ['Revenue', aed(l.revenue)],
    ['Marketing', aed(l.marketing)],
    ['Payroll', aed(l.payroll)],
    ['Operating', aed(l.operating)],
    ['Total costs', aed(l.totalCosts)],
  ]
  return (
    <div
      className="pointer-events-none absolute top-2 z-10 w-56 rounded-xl border border-border bg-card px-3 py-2.5 text-xs shadow-[0_8px_24px_rgba(0,0,0,0.18)]"
      style={{ left: `calc(${left}% ${flip ? '- 14.5rem' : '+ 1.5rem'})` }}
    >
      <p className="mb-1.5 font-semibold text-text-secondary">
        {m.label} · {num(m.cars)} cars
      </p>
      {rows.map(([k, v]) => (
        <p key={k} className="flex justify-between gap-3 py-0.5">
          <span className="text-text-secondary">{k}</span>
          <span className="font-semibold tabular-nums text-text-primary">{v}</span>
        </p>
      ))}
      <p className="mt-1 flex items-center justify-between gap-3 border-t border-border pt-1.5 font-semibold text-text-primary">
        <span className="flex items-center gap-1.5">
          <span className={cn('h-2 w-2 rounded-full', l.netProfit < 0 ? 'bg-fail' : 'bg-chart-positive')} />
          {l.netProfit < 0 ? 'Loss' : 'Net profit'}
          {l.payroll === null ? ' · before payroll' : ''}
        </span>
        <span className={cn('tabular-nums', l.netProfit < 0 ? 'text-fail' : 'text-chart-positive')}>{aedSigned(l.netProfit)}</span>
      </p>
    </div>
  )
}

// ── Table ────────────────────────────────────────────────────────────────────

function Table({ months, year, payrollMissing, currentYear }: { months: PnlMonth[]; year: number; payrollMissing: boolean; currentYear: boolean }) {
  const rows = months.filter((m) => m.hasData && m.lines).reverse()
  const sum = (f: (m: PnlMonth) => number | null) => {
    const vals = rows.map(f)
    return vals.some((v) => v === null) ? null : vals.reduce<number>((a, v) => a + (v ?? 0), 0)
  }
  const tot = {
    cars: sum((m) => m.cars),
    revenue: sum((m) => m.lines!.revenue) ?? 0,
    marketing: sum((m) => m.lines!.marketing),
    // Payroll starts the month it was set up: total the months that have it.
    payroll: rows.some((m) => m.lines!.payroll !== null) ? rows.reduce((a, m) => a + (m.lines!.payroll ?? 0), 0) : null,
    operating: sum((m) => m.lines!.operating),
    totalCosts: sum((m) => m.lines!.totalCosts) ?? 0,
    netProfit: sum((m) => m.lines!.netProfit) ?? 0,
  }
  const th = 'px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.06em] text-text-secondary whitespace-nowrap'
  const td = 'px-4 py-3.5 text-right tabular-nums whitespace-nowrap'

  if (rows.length === 0) {
    return <p className="-mx-5 border-t border-border px-5 pb-4 pt-10 text-center text-[13px] text-text-secondary sm:-mx-[22px]">No revenue or costs recorded in {year} yet.</p>
  }

  return (
    <div className="-mx-5 -mb-5 overflow-x-auto rounded-b-[15px] border-t border-border sm:-mx-[22px] sm:-mb-[22px]">
      <table className="w-full min-w-[860px] border-collapse text-[13px]">
        <thead className="bg-subtle">
          <tr>
            <th className={cn(th, 'pl-5 text-left sm:pl-[22px]')}>Month</th>
            <th className={th}>Cars</th>
            <th className={th}>Revenue</th>
            <th className={th}>Marketing</th>
            <th className={th}>Payroll</th>
            <th className={th}>Operating</th>
            <th className={th}>
              Total costs
              {payrollMissing && <span className="block text-[9.5px] normal-case tracking-normal">excl. payroll</span>}
            </th>
            <th className={th}>
              Net profit
              {payrollMissing && <span className="block text-[9.5px] normal-case tracking-normal">before payroll</span>}
            </th>
            <th className={cn(th, 'pr-5 sm:pr-[22px]')}>Margin</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => {
            const l = m.lines!
            const loss = l.netProfit < 0
            // A month with no money in or out is neither a profit nor a loss.
            const quiet = l.netProfit === 0 && !l.revenue && !l.totalCosts
            return (
              <tr key={m.month} className="relative border-t border-border transition-colors hover:bg-subtle/50">
                <td className="whitespace-nowrap py-3.5 pl-5 pr-4 sm:pl-[22px]">
                  {/* The whole row opens that month's statement. */}
                  <Link href={statementHref(m.month)} className="flex items-center gap-2.5 font-semibold text-text-primary after:absolute after:inset-0 hover:text-chart-1">
                    <span className={cn('h-5 w-1 rounded-full', quiet ? 'bg-border' : loss ? 'bg-fail' : 'bg-chart-positive')} />
                    {m.label}
                  </Link>
                </td>
                <td className={cn(td, 'font-semibold text-text-primary')}>{num(m.cars)}</td>
                <td className={cn(td, 'font-semibold text-text-primary')}>{aed(l.revenue)}</td>
                <td className={cn(td, 'text-text-secondary')}>{aed(l.marketing)}</td>
                <td className={cn(td, 'text-text-secondary')}>{aed(l.payroll)}</td>
                <td className={cn(td, 'text-text-secondary')}>{aed(l.operating)}</td>
                <td className={cn(td, 'font-semibold text-text-primary')}>{aed(l.totalCosts)}</td>
                <td className={td}>
                  {quiet ? (
                    <span className="text-text-muted">No activity</span>
                  ) : (
                    <span className="inline-flex items-center gap-2">
                      <span className={cn('rounded-md px-1.5 py-0.5 text-[11px] font-semibold', loss ? 'bg-fail/10 text-fail' : 'bg-chart-positive/10 text-chart-positive')}>
                        {loss ? 'Loss' : 'Profit'}
                      </span>
                      <span className={cn('font-semibold', loss ? 'text-fail' : 'text-chart-positive')}>{aedSigned(l.netProfit)}</span>
                    </span>
                  )}
                </td>
                <td className={cn(td, 'pr-5 font-semibold sm:pr-[22px]', quiet ? 'text-text-muted' : loss ? 'text-fail' : 'text-chart-positive')}>{pct(l.margin)}</td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="border-t border-border bg-subtle font-semibold text-text-primary">
            <td className="whitespace-nowrap py-3.5 pl-5 pr-4 sm:pl-[22px]">{currentYear ? 'Year to date' : `Full year ${year}`}</td>
            <td className={td}>{num(tot.cars)}</td>
            <td className={td}>{aed(tot.revenue)}</td>
            <td className={td}>{aed(tot.marketing)}</td>
            <td className={td}>{tot.payroll === null ? `AED ${DASH}` : aed(tot.payroll)}</td>
            <td className={td}>{aed(tot.operating)}</td>
            <td className={td}>{aed(tot.totalCosts)}</td>
            <td className={cn(td, tot.netProfit < 0 ? 'text-fail' : 'text-chart-positive')}>{aedSigned(tot.netProfit)}</td>
            <td className={cn(td, 'pr-5 sm:pr-[22px]')}>{pct(tot.revenue > 0 ? tot.netProfit / tot.revenue : null)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
