import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowRight } from 'lucide-react'
import { isCeo, requireAdmin } from '@/lib/auth'
import { loadPeriod } from '@/lib/overview'
import { dubaiToday, getFirstMarketingMonth, getInquiriesForDay, getMarketingOverview, getReportComments, type ChannelMetrics } from '@/lib/marketing'
import { AD_CHANNELS } from '@/lib/marketing-types'
import { dayLabel, lastDayOf, monthViewOf, viewDays, viewLong, viewShort } from '@/lib/marketing-halves'
import { PeriodControl } from '@/components/home/PeriodControl'
import { ChannelTrends } from '@/components/marketing/ChannelTrends'
import { BG } from '@/components/home/charts'
import { Card, MarketingHeader, Stat, StatGroup, aed, num, pct, profitTone, times } from '@/components/marketing/ui'
import { JumpBar } from '@/components/bookings/v2/JumpBar'
import { DailyGraphs } from '@/components/marketing/DailyGraphs'
import { HalvesTable } from '@/components/marketing/HalvesTable'
import { MissingStrip, pdfBlock, waitingFor } from '@/components/marketing/MissingSpend'
import { MonthTabs } from '@/components/marketing/MonthTabs'
import { MonthReportCard, PeriodReportCard } from '@/components/marketing/ReportCards'
import { cn } from '@/lib/utils'

export const metadata = { title: 'Overall summary · Marketing' }
export const dynamic = 'force-dynamic'

/**
 * Marketing "Overall summary": one card per ad channel with every number side by side,
 * the blended performance of all channels with its daily graphs, the two halves next to
 * each other, the month-by-month channel trends and the PDF report. A month is read
 * in halves, as on the channel pages. CEO only.
 */
export default async function MarketingOverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams
  if (!isCeo(await requireAdmin())) redirect('/marketing/inquiries')
  const today = dubaiToday()
  const [[period, data], todays] = await Promise.all([
    loadPeriod(sp, getFirstMarketingMonth(), (p) =>
      getMarketingOverview({ start: p.start, end: p.end, previous: p.previous, year: Number(p.anchor.slice(0, 4)) }, { jobs: p.kind === 'month', month: p.kind === 'month', lifetime: true }),
    ),
    getInquiriesForDay(today),
  ])
  const year = Number(period.anchor.slice(0, 4))
  const nowYear = Number(today.slice(0, 4))
  const currentMonth = year < nowYear ? 11 : year > nowYear ? -1 : Number(today.slice(5, 7)) - 1
  // Trends are always Jan–Dec of the anchor year: a Quarter lights up its 3 months;
  // All time says plainly that the chart is one year while the totals are all-time.
  // A Month lights up its one month, a Quarter its three; Year and All time light nothing (the whole year shows).
  const qStart = period.kind === 'quarter' && period.start ? Number(period.start.slice(5, 7)) : null
  const trendHighlight =
    period.kind === 'month' && period.start
      ? [period.start.slice(0, 7)]
      : qStart === null
        ? undefined
        : [0, 1, 2].map((i) => `${year}-${String(qStart + i).padStart(2, '0')}`)
  const trendNote = period.kind === 'all' ? `${year} · all-time totals above` : period.kind === 'quarter' || period.kind === 'month' ? `${period.label} highlighted` : undefined
  const month = data.halves
  const ym = (period.start ?? today).slice(0, 7)
  const view = month ? monthViewOf(sp.view, ym, today) : 'end'
  const days = viewDays(ym, view)
  const { channels, all: a } = month ? month[view] : data
  const range = month ? viewLong(ym, view) : period.label
  const running = !!month && view !== 'mid' && today >= `${ym}-01` && today < `${ym}-${lastDayOf(ym)}`
  const inView = (d: string) => d >= days.from && d < days.end
  const missing = (line: 'ads_1' | 'ads_2') => (month ? AD_CHANNELS.filter((c) => month.spend[c.key][line].amount === null) : [])
  const noFirst = view === 'h2' ? [] : missing('ads_1')
  const noSecond = view === 'mid' ? [] : missing('ads_2')
  const comments = month ? await getReportComments('all', ym, view) : null
  const ltv = data.lifetime?.all
  const inqDelta = !month && data.previousInquiries ? Math.round(((a.inquiries - data.previousInquiries) / data.previousInquiries) * 100) : null
  const qs = period.kind === 'all' ? '?period=all' : `?period=${period.kind}&m=${period.anchor}`

  return (
    <div className="space-y-7">
      <MarketingHeader
        active="overview"
        inquiriesToday={todays.length}
        period={period}
        controls={<PeriodControl period={period} basePath={view === 'mid' || !month ? '/marketing' : `/marketing?view=${view}`} />}
      />

      <JumpBar
        center
        items={[
          { id: 'mk-channels', label: 'Channels' },
          { id: 'mk-blended', label: 'All channels together' },
          ...(month ? [{ id: 'mk-daily', label: 'Daily charts' }] : []),
          ...(month && view === 'end' ? [{ id: 'mk-halves', label: 'First vs second half' }] : []),
          { id: 'mk-trends', label: 'Month by month' },
          ...(period.kind !== 'all' ? [{ id: 'mk-report', label: 'Report' }] : []),
        ]}
      />

      {month && (
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
          <div>
            <h2 className="text-lg font-semibold text-text-primary">All channels</h2>
            <p className="text-[12.5px] text-text-secondary">
              Google + TikTok + Meta · {range}
              {running && ` · up to ${dayLabel(today)}`}
            </p>
          </div>
          <MonthTabs ym={ym} view={view} today={today} base={`/marketing${qs}`} label="Overall view" />
        </div>
      )}
      {(noFirst.length > 0 || noSecond.length > 0) && (
        <div className="space-y-1 rounded-card-lg border border-border bg-card px-4 py-3 text-[13px] font-medium text-attention">
          {(
            [
              ['mid', noFirst],
              ['h2', noSecond],
            ] as const
          ).map(
            ([v, list]) =>
              list.length > 0 && (
                <p key={v}>
                  Ad spend for {viewShort(ym, v)} is missing for {list.map((c) => c.label).join(', ')}. Enter it on those pages.
                </p>
              ),
          )}
        </div>
      )}

      <section id="mk-channels" className="scroll-mt-32">
        <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary">Channel performance · {range}</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 lg:gap-5">
          {AD_CHANNELS.map((c) => (
            <ChannelCard key={c.key} channel={c} m={channels[c.key]} href={`/marketing/channel/${c.key}${qs}${view === 'mid' || !month ? '' : `&view=${view}`}`} />
          ))}
        </div>
      </section>

      {/* Every channel together, each figure with how it's worked out. */}
      <section id="mk-blended" className="scroll-mt-32 space-y-5">
        <div>
          <h2 className="text-[15px] font-semibold text-text-primary">Blended marketing performance</h2>
          <p className="mt-0.5 text-[12.5px] text-text-secondary">Google + TikTok + Meta · {range}</p>
        </div>
        <MissingStrip missing={a.missing} ym={month ? ym : null} who="All channels" overall today={today} />
        <StatGroup title="Financial summary" cols={5}>
          <Stat label="Attributed revenue" value={aed(a.revenue || null)} note="Paid jobs from new customers" />
          <Stat label="Total ad spend" value={aed(a.adSpend || null)} note="Google + TikTok + Meta" />
          <Stat label="Total agency fee" value={aed(a.agencyFee || null)} note={a.otherCosts ? `+ ${aed(a.otherCosts)} creative / other` : 'Google agency, this period'} />
          <Stat label="Total inspection cost" value={aed(a.cars ? a.inspectionCost : null)} note="Fuel + commission + card fees + Salik & parking" />
          <Stat label="Contribution profit" value={aed(a.contribution)} tone={profitTone(a.contribution)} note="After marketing and direct job costs" />
        </StatGroup>
        <StatGroup title="Sales funnel" cols={5}>
          <Stat
            label="Inquiries"
            value={num(a.inquiries)}
            note={inqDelta === null ? 'Google + TikTok + Meta' : `${inqDelta > 0 ? '+' : inqDelta < 0 ? '−' : ''}${Math.abs(inqDelta)}% vs ${period.previousLabel}`}
          />
          <Stat label="Conversion rate" value={pct(a.conversion)} note="Inquiries → customers" />
          <Stat label="Customers acquired" value={num(a.customers)} />
          <Stat label="Cars inspected" value={num(a.cars)} />
          <Stat label="Avg cars per customer" value={carsPer(a)} note="Cars ÷ customers" />
        </StatGroup>
        <StatGroup title="Per-inspection economics" cols={5}>
          <Stat label="AOV" value={aed(a.aov)} note="Attributed revenue ÷ cars inspected" />
          <Stat label="Ad spend / car" value={aed(adPerCar(a))} note="Paid ad spend ÷ cars inspected" />
          <Stat label="Agency fee / car" value={aed(a.cars && a.agencyFee ? a.agencyFee / a.cars : null)} note="Agency fee ÷ cars inspected" />
          <Stat label="Avg inspection cost" value={aed(a.jobCostPerCar)} note="Fuel + commission + card fees + Salik & parking" />
          <Stat label="Contribution profit / car" value={aed(a.contributionPerCar)} tone={profitTone(a.contributionPerCar)} note="Contribution profit ÷ cars inspected" />
        </StatGroup>
        <StatGroup title="Customer lifetime value · all time" cols={2}>
          <Stat label="Revenue LTV" value={aed(ltv?.revenue)} note="AOV × cars per customer" />
          <Stat label="Contribution profit LTV" value={aed(ltv?.contribution)} tone={profitTone(ltv?.contribution)} note="Contribution profit / car × cars per customer" />
        </StatGroup>
        <StatGroup title="Marketing efficiency" cols={3}>
          <Stat label="CPL" value={aed(a.cpl)} note="Ad spend ÷ inquiries" />
          <Stat label="CAC" value={aed(a.cac)} note="Ad spend ÷ customers acquired" />
          <Stat label="ROAS" value={times(a.roas)} note="Attributed revenue ÷ ad spend" />
        </StatGroup>
        {month && (
          <div id="mk-daily" className="scroll-mt-32">
            <DailyGraphs
              key={view}
              from={days.from}
              to={days.to}
              today={today}
              leads={data.leads.filter((l) => inView(l.date)).map((l) => l.date)}
              jobs={data.jobs.filter((j) => inView(j.date)).map((j) => ({ date: j.date, revenue: j.revenue, cost: j.cost?.inspection ?? 0 }))}
              overhead={a.adSpend + a.agencyFee + a.otherCosts}
              waiting={waitingFor(a.missing)}
            />
          </div>
        )}
      </section>

      {month && view === 'end' && (
        <div id="mk-halves" className="scroll-mt-32">
          <HalvesTable
            ym={ym}
            h1={month.mid.all}
            h2={month.h2.all}
            total={a}
            hint={
              a.missing.ads.length
                ? `Enter the ${a.missing.ads.map((l) => viewShort(ym, l === 'ads_1' ? 'mid' : 'h2')).join(' and ')} ad spend on each channel page to fill the blanks.`
                : a.missing.alaan.length
                  ? 'Enter the Alaan spend on Operating costs to fill the blanks.'
                  : null
            }
          />
        </div>
      )}

      <div id="mk-trends" className="scroll-mt-32">
        <ChannelTrends trends={data.trends} year={year} currentMonth={currentMonth} highlight={trendHighlight} note={trendNote} />
      </div>

      {period.kind !== 'all' && (
        <div id="mk-report" className="scroll-mt-32">
          {(period.kind === 'quarter' || period.kind === 'year') && period.start && (
            <PeriodReportCard
              key={`${period.kind}-${period.start}`}
              who="all"
              kind={period.kind}
              year={Number(period.start.slice(0, 4))}
              quarter={Math.floor((Number(period.start.slice(5, 7)) - 1) / 3) + 1}
              today={today}
            />
          )}
          {month && comments && (
            <MonthReportCard key={`report-${ym}-${view}`} who="all" ym={ym} view={view} today={today} blocked={pdfBlock(a.missing, ym, null)} leads={0} comments={comments} />
          )}
        </div>
      )}
    </div>
  )
}

const carsPer = (m: ChannelMetrics) => (m.customers ? (m.cars / m.customers).toFixed(2) : '–')
/** Ad spend per car inspected (mockup v456 "Ad spend / car"); null with no cars or no spend. */
const adPerCar = (m: ChannelMetrics) => (m.cars && m.adSpend ? m.adSpend / m.cars : null)

/**
 * One ad channel (v515 "Channel performance" card): its ad spend in the header, then
 * every number as a two-column sheet — volume, money, efficiency, then what's left.
 */
function ChannelCard({ channel, m, href }: { channel: (typeof AD_CHANNELS)[number]; m: ChannelMetrics; href: string }) {
  const cells: { label: string; value: string; tip?: string; tone?: 'fail' | 'positive' }[] = [
    { label: 'Tracked inquiries', value: num(m.inquiries) },
    { label: 'Conversion rate', value: pct(m.conversion), tip: 'Customers ÷ inquiries' },
    { label: 'Customers', value: num(m.customers) },
    { label: 'Cars inspected', value: num(m.cars) },
    { label: 'Avg cars per customer', value: carsPer(m), tip: 'Cars inspected ÷ customers' },
    { label: 'Revenue', value: aed(m.revenue || null), tip: 'Paid jobs from the channel’s new customers' },
    { label: 'AOV', value: aed(m.aov), tip: 'Revenue ÷ cars inspected' },
    { label: 'CPL', value: aed(m.cpl), tip: 'Ad spend ÷ paid-ad inquiries' },
    { label: 'CAC', value: aed(m.cac), tip: 'Ad spend ÷ paid-ad customers' },
    { label: 'ROAS', value: times(m.roas), tip: 'Paid-ad revenue ÷ ad spend' },
    { label: 'Ad spend / car', value: aed(adPerCar(m)), tip: 'Ad spend ÷ cars inspected' },
    { label: 'Total inspection cost', value: aed(m.cars ? m.inspectionCost : null), tip: 'Fuel + commission + card fees + Salik & parking' },
    { label: 'Avg inspection cost', value: aed(m.jobCostPerCar), tip: 'Per car: fuel + commission + card fees + Salik & parking' },
    { label: 'Contribution profit / car', value: aed(m.contributionPerCar), tone: profitTone(m.contributionPerCar) },
    { label: 'Contribution profit', value: aed(m.contribution), tone: profitTone(m.contribution), tip: 'After marketing and all inspection costs' },
  ]
  const extra = [m.agencyFee ? `${aed(m.agencyFee)} agency` : null, m.otherCosts ? `${aed(m.otherCosts)} other` : null].filter(Boolean).join(' · ')
  return (
    <Card className="flex min-w-0 flex-col p-0 sm:p-0">
      <div className="px-5 pb-3.5 pt-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="flex items-center gap-2 text-[18px] font-semibold leading-tight text-text-primary">
            <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', BG[channel.color])} />
            {channel.label}
          </p>
          <span className="ml-auto whitespace-nowrap rounded-full border border-border bg-subtle px-2.5 py-1 text-[12px] font-semibold tabular-nums text-text-primary">
            Ad spend · {aed(m.adSpend || null)}
          </span>
        </div>
        <p className="mt-1.5 truncate text-[12px] tabular-nums text-text-secondary">{extra ? `+ ${extra}` : 'Ads only'}</p>
      </div>
      <dl className="grid grid-cols-2 border-t border-border">
        {cells.map((c, i) => (
          <div key={c.label} title={c.tip} className={cn('min-w-0 border-border px-5 py-2.5', i === cells.length - 1 && i % 2 === 0 ? 'col-span-2' : i % 2 === 0 && 'border-r', i >= 2 && 'border-t')}>
            <dt className="truncate text-[12px] font-medium text-text-secondary">{c.label}</dt>
            <dd className={cn('text-[16px] font-semibold tabular-nums', c.tone === 'fail' ? 'text-fail' : c.tone === 'positive' ? 'text-chart-positive' : 'text-text-primary')}>
              {c.value}
            </dd>
          </div>
        ))}
      </dl>
      <Link href={href} className="mt-auto flex min-h-[44px] items-center gap-1 border-t border-border px-5 text-[13px] font-semibold text-chart-1 hover:bg-subtle/50">
        Open {channel.label} Ads <ArrowRight size={14} />
      </Link>
    </Card>
  )
}
