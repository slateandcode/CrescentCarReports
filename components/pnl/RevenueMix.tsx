'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'
import { Donut, type ChartColor } from '@/components/home/charts'
import { Card, CardTitle } from '@/components/marketing/ui'
import { Segmented } from '@/components/marketing/Segmented'
import { aed, compact, num, pct } from './format'

/**
 * Revenue mix donut (Figma 91:2): by where the customer came from — Google,
 * TikTok, Meta, Referral, Other and each B2B account — or by package.
 */

type View = 'source' | 'package'

export interface MixSlice {
  key: string
  label: string
  jobs: number
  revenue: number
}

const COLOR: Record<string, ChartColor> = {
  // By source
  google: 'chart-1',
  tiktok: 'chart-5',
  meta: 'chart-4',
  referral: 'chart-3',
  other: 'chart-6',
  alpha: 'chart-2',
  cashandcars: 'chart-7',
  // By package
  premium: 'chart-1',
  supercar: 'chart-3',
  standard: 'chart-4',
}
const DOT: Record<ChartColor, string> = {
  'chart-1': 'bg-chart-1',
  'chart-2': 'bg-chart-2',
  'chart-3': 'bg-chart-3',
  'chart-4': 'bg-chart-4',
  'chart-5': 'bg-chart-5',
  'chart-6': 'bg-chart-6',
  'chart-7': 'bg-chart-7',
  'chart-positive': 'bg-chart-positive',
}

export function RevenueMix({
  sources,
  packages,
  total,
  pricedJobs,
  periodLabel,
}: {
  sources: MixSlice[]
  packages: MixSlice[]
  total: number
  pricedJobs: number
  periodLabel: string
}) {
  const [view, setView] = useState<View>('source')
  const slices = view === 'source' ? sources : packages
  const color = (k: string) => COLOR[k] ?? 'chart-6'
  return (
    <Card>
      <CardTitle
        title="Revenue mix"
        sub={`${periodLabel} · completed and paid inspections, by ${view === 'source' ? 'where the customer came from' : 'package'}`}
        right={
          <Segmented<View>
            label="Revenue mix by"
            value={view}
            onChange={setView}
            options={[
              { value: 'source', label: 'Source' },
              { value: 'package', label: 'Package' },
            ]}
          />
        }
      />
      <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-center">
        <Donut
          segments={slices.map((m) => ({ label: m.label, value: m.revenue, color: color(m.key) }))}
          size={156}
          center={total > 0 ? `AED ${compact(total)}` : 'AED –'}
          centerLabel={`${num(pricedJobs)} paid jobs`}
        />
        <ul className="w-full min-w-0 flex-1 space-y-3">
          {slices.map((m) => (
            <li key={m.key} className="flex items-center gap-3">
              <span className={cn('h-2.5 w-2.5 shrink-0 rounded-[3px]', DOT[color(m.key)])} />
              <div className="min-w-0">
                <p className="text-[13.5px] font-semibold leading-tight text-text-primary">{m.label}</p>
                <p className="text-[11.5px] text-text-secondary">
                  {m.jobs} inspection{m.jobs === 1 ? '' : 's'}
                  {total > 0 && ` · ${pct(m.revenue / total, 0)}`}
                </p>
              </div>
              <span className="ml-auto whitespace-nowrap text-[13.5px] font-semibold text-text-primary tabular-nums">{m.jobs ? aed(m.revenue) : 'AED –'}</span>
            </li>
          ))}
        </ul>
      </div>
      {view === 'source' && <p className="mt-4 text-[11.5px] leading-snug text-text-secondary">Alpha and Cash & Cars are B2B jobs. Other = bookings with no source recorded, and customer invoices.</p>}
    </Card>
  )
}
