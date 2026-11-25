import { Download } from 'lucide-react'
import { requireCeo } from '@/lib/auth'
import { loadPeriod } from '@/lib/overview'
import { getFirstPnlMonth, getPnl, getPnlMonthly } from '@/lib/pnl'
import { monthCloseStatus } from '@/lib/month-close'
import { PeriodControl } from '@/components/home/PeriodControl'
import { periodHref } from '@/lib/period-href'
import { BTN_SECONDARY, PageHeader } from '@/components/business/PageHeader'
import { PnlHero } from '@/components/pnl/Hero'
import { Waterfall } from '@/components/pnl/Waterfall'
import { PerInspection, ProfitStatement } from '@/components/pnl/Breakdown'
import { RevenueMix } from '@/components/pnl/RevenueMix'
import { WhatIf } from '@/components/pnl/WhatIf'
import { MonthByMonth } from '@/components/pnl/MonthByMonth'
import { Fold } from '@/components/pnl/Fold'

export const metadata = { title: 'Profit & Loss' }
export const dynamic = 'force-dynamic'

export default async function PnlPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams
  // Admin check, period floor and page data all load in one parallel round.
  const [, [period, [data, months]]] = await Promise.all([
    requireCeo(),
    loadPeriod(sp, getFirstPnlMonth(), (p) => Promise.all([getPnl(p), getPnlMonthly(Number(p.anchor.slice(0, 4)))])),
  ])
  const year = Number(period.anchor.slice(0, 4))
  // Month view: Operating costs / Marketing / Cash · Draft or Finalized (v591).
  const closes = period.kind === 'month' ? await monthCloseStatus(period.anchor) : null
  const currentYear = data.today.slice(0, 4) === String(year)
  // Every YYYY-MM of the selected period inside the chart's year, so a quarter lights up its
  // three months and a year all twelve. All time lights none: the chart is just this year.
  const highlight = period.start
    ? months.map((m) => m.month).filter((ym) => ym >= period.start!.slice(0, 7) && ym < period.end.slice(0, 7))
    : []
  const exportLabel = period.kind === 'all' ? 'all-time' : period.label

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        crumb="Business / Profit & Loss"
        title="Profit & Loss"
        description="Revenue, expenses and profit for the selected period."
        controls={
          <>
            <PeriodControl period={period} basePath="/pnl" />
            <a href={periodHref(period.kind, period.anchor, '/pnl/export')} download className={BTN_SECONDARY} title={`Download the ${exportLabel} P&L, month by month, as CSV`}>
              <Download size={15} strokeWidth={2.4} /> Export {exportLabel} CSV
            </a>
          </>
        }
      />

      {/* The client's order (v515): headline tiles, the plain statement, per-inspection
          figures; charts and the forecast folded away; then the monthly history. */}
      <PnlHero data={data} />

      <ProfitStatement data={data} period={period} closes={closes} />

      <PerInspection data={data} />

      <div className="space-y-3">
        <Fold title="Charts" sub="From revenue to profit · revenue mix by source or package">
          <div className="grid gap-4 xl:grid-cols-[7fr_5fr] xl:gap-5">
            <Waterfall lines={data.lines} period={period} />
            <RevenueMix sources={data.sources} packages={data.mix} total={data.lines.revenue} pricedJobs={data.pricedJobs} periodLabel={period.label} />
          </div>
        </Fold>

        <Fold title="Forecast / scenario" sub={`What if… a monthly forecast from ${data.base.label}`}>
          <WhatIf
            key={data.base.label}
            seed={data.base.seed}
            baseLabel={data.base.label}
            baseShort={data.base.short}
            isCurrentMonth={data.base.isCurrentMonth}
            isPeriod={period.kind === 'month' && period.label === data.base.label}
            actualNet={data.base.lines.netProfit}
            fuelTracked={data.base.lines.fuel !== null}
          />
        </Fold>
      </div>

      <MonthByMonth months={months} year={year} highlight={highlight} allTime={period.kind === 'all'} currentYear={currentYear} />
    </div>
  )
}
