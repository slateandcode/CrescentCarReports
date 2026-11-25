import Link from 'next/link'
import { ArrowRight, Phone } from 'lucide-react'
import { isCeo, requireAdmin } from '@/lib/auth'
import { loadPeriod } from '@/lib/overview'
import { dubaiToday, getFirstMarketingMonth, getMarketingOverview, getInquiriesForDay, type ChannelMetrics } from '@/lib/marketing'
import { AD_CHANNELS, CALL_CHECK_SOURCES } from '@/lib/marketing-types'
import { PeriodControl } from '@/components/home/PeriodControl'
import { ChannelTrends } from '@/components/marketing/ChannelTrends'
import { BG } from '@/components/home/charts'
import { Card, MarketingHeader, Stat, StatGroup, aed, num, pct, profitTone, times } from '@/components/marketing/ui'
import { MarketingCloseBar } from '@/components/marketing/MonthClose'
import { cn } from '@/lib/utils'

export const metadata = { title: 'Overall summary · Marketing' }
export const dynamic = 'force-dynamic'

/**
 * Marketing "Overall summary" (client mockups v515 / v591): one card per ad channel
 * with every number side by side, the month-by-month channel trends (one small chart
 * per metric), then the blended performance of all channels as labelled figures.
 */
export default async function MarketingOverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams
  const today = dubaiToday()
  // Admin check, period floor and page data all load in one parallel round.
  const [session, [period, data], todays] = await Promise.all([
    requireAdmin(),
    loadPeriod(sp, getFirstMarketingMonth(), (p) =>
      getMarketingOverview({ start: p.start, end: p.end, previous: p.previous, year: Number(p.anchor.slice(0, 4)) }),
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
  const a = data.all
  const inqDelta = data.previousInquiries ? Math.round(((a.inquiries - data.previousInquiries) / data.previousInquiries) * 100) : null
  const qs = period.kind === 'all' ? '?period=all' : `?period=${period.kind}&m=${period.anchor}`

  return (
    <div className="space-y-7">
      <MarketingHeader active="overview" inquiriesToday={todays.length} period={period} controls={<PeriodControl period={period} basePath="/marketing" />} />

      <MarketingCloseBar
        period={period}
        ceo={isCeo(session)}
        summary={{ google: data.channels.google.adSpend, tiktok: data.channels.tiktok.adSpend, meta: data.channels.meta.adSpend, other: a.agencyFee + a.otherCosts }}
      />

      <section>
        <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary">Channel performance · {period.label}</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 lg:gap-5">
          {AD_CHANNELS.map((c) => (
            <ChannelCard key={c.key} channel={c} m={data.channels[c.key]} href={`/marketing/channel/${c.key}${qs}`} />
          ))}
        </div>
      </section>

      <ChannelTrends trends={data.trends} year={year} currentMonth={currentMonth} highlight={trendHighlight} note={trendNote} />

      {/* v591 "Blended marketing performance": every channel together, each figure with how it's worked out. */}
      <section className="space-y-5">
        <div>
          <h2 className="text-[15px] font-semibold text-text-primary">Blended marketing performance</h2>
          <p className="mt-0.5 text-[12.5px] text-text-secondary">Google + TikTok + Meta · {period.label}</p>
        </div>
        <StatGroup title="Financial summary" cols={5}>
          <Stat label="Attributed revenue" value={aed(a.revenue || null)} note="Paid jobs from new customers" />
          <Stat label="Total ad spend" value={aed(a.adSpend || null)} note="Google + TikTok + Meta bank charges" />
          <Stat label="Total agency fee" value={aed(a.agencyFee || null)} note={a.otherCosts ? `+ ${aed(a.otherCosts)} creative / other` : 'Google agency, this period'} />
          <Stat label="Total inspection cost" value={aed(a.cars ? a.inspectionCost : null)} note="Fuel + commission + card processing" />
          <Stat label="Contribution profit" value={aed(a.contribution)} tone={profitTone(a.contribution)} note="After marketing and direct job costs" />
        </StatGroup>
        <StatGroup title="Sales funnel" cols={4}>
          <Stat
            label="Inquiries"
            value={num(a.inquiries)}
            note={inqDelta === null ? 'Google + TikTok + Meta' : `${inqDelta > 0 ? '+' : inqDelta < 0 ? '−' : ''}${Math.abs(inqDelta)}% vs ${period.previousLabel}`}
          />
          <Stat label="Customers acquired" value={num(a.customers)} />
          <Stat label="Cars inspected" value={num(a.cars)} />
          <Stat label="Conversion rate" value={pct(a.conversion)} note="Inquiries → customers" />
        </StatGroup>
        <StatGroup title="Marketing efficiency" cols={3}>
          <Stat label="CPL" value={aed(a.cpl)} note="Ad spend ÷ inquiries" />
          <Stat label="CAC" value={aed(a.cac)} note="Ad spend ÷ customers acquired" />
          <Stat label="ROAS" value={times(a.roas)} note="Attributed revenue ÷ ad spend" />
        </StatGroup>
        <StatGroup title="Per-inspection economics" cols={4}>
          <Stat label="AOV" value={aed(a.aov)} note="Attributed revenue ÷ cars inspected" />
          <Stat label="Ad spend / car" value={aed(adPerCar(a))} note="Paid ad spend ÷ cars inspected" />
          <Stat label="Avg inspection cost" value={aed(a.jobCostPerCar)} note="Fuel + commission + card processing" />
          <Stat label="Contribution profit / car" value={aed(a.contributionPerCar)} tone={profitTone(a.contributionPerCar)} note="Contribution profit ÷ cars inspected" />
        </StatGroup>
      </section>
    </div>
  )
}

/** Ad spend per car inspected (mockup v456 "Ad spend / car"); null with no cars or no spend. */
const adPerCar = (m: ChannelMetrics) => (m.cars && m.adSpend ? m.adSpend / m.cars : null)

/**
 * One ad channel (v515 "Channel performance" card): its ad spend in the header, then
 * every number as a two-column sheet — volume, money, efficiency, then what's left.
 */
function ChannelCard({ channel, m, href }: { channel: (typeof AD_CHANNELS)[number]; m: ChannelMetrics; href: string }) {
  const f = m.followUp
  const cells: { label: string; value: string; tip?: string; tone?: 'fail' | 'positive' }[] = [
    { label: 'Tracked inquiries', value: num(m.inquiries) },
    { label: 'Conversion rate', value: pct(m.conversion), tip: 'Customers ÷ inquiries' },
    { label: 'Customers', value: num(m.customers) },
    { label: 'Cars inspected', value: num(m.cars) },
    { label: 'Revenue', value: aed(m.revenue || null), tip: 'Paid jobs from the channel’s new customers' },
    { label: 'AOV', value: aed(m.aov), tip: 'Revenue ÷ cars inspected' },
    { label: 'CPL', value: aed(m.cpl), tip: 'Ad spend ÷ paid-ad inquiries' },
    { label: 'CAC', value: aed(m.cac), tip: 'Ad spend ÷ paid-ad customers' },
    { label: 'ROAS', value: times(m.roas), tip: 'Paid-ad revenue ÷ ad spend' },
    { label: 'Ad spend / car', value: aed(adPerCar(m)), tip: 'Ad spend ÷ cars inspected' },
    { label: 'Total inspection cost', value: aed(m.cars ? m.inspectionCost : null), tip: 'Fuel + commission + card processing' },
    { label: 'Avg inspection cost', value: aed(m.jobCostPerCar), tip: 'Per car: fuel + commission + card processing' },
    { label: 'Contribution profit / car', value: aed(m.contributionPerCar), tone: profitTone(m.contributionPerCar) },
    { label: 'Contribution profit', value: aed(m.contribution), tone: profitTone(m.contribution), tip: 'After marketing, job costs and field extras' },
  ]
  const extra = [m.agencyFee ? `${aed(m.agencyFee)} agency` : null, m.otherCosts ? `${aed(m.otherCosts)} other` : null].filter(Boolean).join(' · ')
  const callCheck = CALL_CHECK_SOURCES.includes(channel.key) && f.checkDue > 0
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
        {/* Always two lines, so the three cards' figures line up row for row. */}
        <p className="mt-1.5 truncate text-[12px] tabular-nums text-text-secondary">{extra ? `+ ${extra}` : 'Ads only'}</p>
        <p className="flex items-center gap-1 text-[12px] tabular-nums text-text-secondary">
          <Phone size={11} className="shrink-0" />
          {callCheck ? `${num(f.checkCalled)} of ${num(f.checkDue)} called back` : 'No call-backs due'}
        </p>
      </div>
      <dl className="grid grid-cols-2 border-t border-border">
        {cells.map((c, i) => (
          <div key={c.label} title={c.tip} className={cn('min-w-0 border-border px-5 py-2.5', i % 2 === 0 && 'border-r', i >= 2 && 'border-t')}>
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
