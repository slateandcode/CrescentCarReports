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
import { ForecastSuite } from '@/components/pnl/ForecastSuite'
import { MonthByMonth } from '@/components/pnl/MonthByMonth'
import { Section } from '@/components/pnl/Section'
import { JumpBar } from '@/components/bookings/v2/JumpBar'
import { getScenarios } from '@/lib/pnl-scenarios'

export const metadata = { title: 'Profit & Loss' }
export const dynamic = 'force-dynamic'

const JUMPS = [
  { id: 'pnl-summary', label: 'Summary' },
  { id: 'pnl-charts', label: 'Charts' },
  { id: 'pnl-months', label: 'Monthly history' },
  { id: 'pnl-whatif', label: 'What if' },
  { id: 'pnl-overall', label: 'Overall forecast' },
  { id: 'pnl-team', label: 'Team needed' },
  { id: 'pnl-pay', label: 'Pay per person' },
  { id: 'pnl-fixed', label: 'Fixed costs' },
  { id: 'pnl-gateway', label: 'Gateway fees' },
  { id: 'pnl-table', label: 'Forecast P&L' },
  { id: 'pnl-save', label: 'Save' },
]

export default async function PnlPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams
  // Admin check, period floor and page data all load in one parallel round.
  const [, scenarios, [period, [data, months]]] = await Promise.all([
    requireCeo(),
    getScenarios(),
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

      <JumpBar items={JUMPS} />

      <div id="pnl-summary" className="scroll-mt-32 space-y-5 sm:space-y-6">
        <PnlHero data={data} />
        <ProfitStatement data={data} period={period} closes={closes} />
        <PerInspection data={data} />
      </div>

      <div id="pnl-charts" className="scroll-mt-32">
        <Section title="Charts" sub="From revenue to profit · revenue mix by source or package">
          <div className="grid gap-6 xl:grid-cols-[7fr_5fr] xl:gap-8">
            <Waterfall lines={data.lines} period={period} />
            <RevenueMix sources={data.sources} packages={data.mix} total={data.lines.revenue} pricedJobs={data.pricedJobs} periodLabel={period.label} />
          </div>
        </Section>
      </div>

      <div id="pnl-months" className="scroll-mt-32">
        <MonthByMonth months={months} year={year} highlight={highlight} allTime={period.kind === 'all'} currentYear={currentYear} />
      </div>

      <div id="pnl-whatif" className="scroll-mt-32">
        <Section title="What if" sub={`Change anything and see the profit · starts from ${data.base.label}`}>
          <ForecastSuite key={data.base.label} base={data.base} scenarios={scenarios} />
        </Section>
      </div>
    </div>
  )
}
