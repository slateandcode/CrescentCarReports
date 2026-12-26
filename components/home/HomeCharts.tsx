'use client'

import { useState } from 'react'
import type { ChartPoint, ChartUnit } from '@/lib/overview'
import type { HomeDetail } from '@/lib/home-types'
import { loadHomeDetail } from '@/lib/routines-client'
import { BarDialog, type PickedBar } from './DayDialogs'
import { MonthBars } from './MonthBars'
import { RevenueBars } from './RevenueBars'

/** Revenue and Net profit across the period; a tap on a bar opens what is behind it. */
export function HomeCharts({ chart, unit, period, subtitle, revenue, received, netProfit }: { chart: ChartPoint[]; unit: ChartUnit; period: { kind: string; anchor: string }; subtitle: string; revenue: number | null; received: number | null; netProfit: number | null }) {
  const [pick, setPick] = useState<PickedBar | null>(null)
  // Everything behind both charts comes in one read, at the first tap.
  const [state, setState] = useState<{ for: ChartPoint[]; detail: HomeDetail | null; error: string | null } | null>(null)
  const mine = state?.for === chart ? state : null

  const open = (p: PickedBar) => {
    setPick(p)
    if (mine && !mine.error) return
    setState({ for: chart, detail: null, error: null })
    void loadHomeDetail(period.kind, period.anchor).then((r) => setState((s) => (s?.for !== chart ? s : r.ok ? { for: chart, detail: r.detail, error: null } : { for: chart, detail: null, error: r.error })))
  }

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2 lg:gap-5">
        <RevenueBars
          subtitle={subtitle}
          inspected={revenue}
          received={received}
          bars={chart.map((p) => ({ key: p.key, label: p.label, title: p.title, inspected: p.revenue, received: p.received ?? null }))}
          onPick={(key, basis) => open({ kind: 'revenue', key, basis })}
        />
        <MonthBars
          title="Net profit"
          total={netProfit}
          subtitle={subtitle}
          footnote={unit === 'day' ? 'Each day: its revenue minus its own job costs and an even share of the month’s other costs. The days add up to the month.' : undefined}
          color="chart-positive"
          months={chart.map((p) => ({
            key: p.key,
            label: p.label,
            title: p.title,
            value: p.netProfit,
            active: true,
            note: p.revenue && p.netProfit !== null ? `${((p.netProfit / p.revenue) * 100).toFixed(1).replace('-', '−')}% margin` : null,
          }))}
          onPick={(key) => open({ kind: 'profit', key, basis: 'inspected' })}
        />
      </div>
      {pick && (
        <BarDialog pick={pick} bars={chart} daily={unit === 'day'} detail={mine?.detail ?? null} error={mine?.error ?? null} onClose={() => setPick(null)} onPick={(key) => setPick({ ...pick, key })} />
      )}
    </>
  )
}
