import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ChevronDown } from 'lucide-react'
import { isCeo, requireAdmin } from '@/lib/auth'
import { loadPeriod } from '@/lib/overview'
import { dubaiToday, getFirstMarketingMonth, getInquiriesForDay, getMarketingOverview, getReportComments, type ChannelJob } from '@/lib/marketing'
import { isFinalized } from '@/lib/month-close'
import { AD_CHANNELS, ATTRIBUTION_LABEL, formatPhone } from '@/lib/marketing-types'
import { dayLabel, lastDayOf, monthViewOf, viewDays, viewLong, viewShort } from '@/lib/marketing-halves'
import { PeriodControl } from '@/components/home/PeriodControl'
import { BG } from '@/components/home/charts'
import { MarketingHeader, Stat, StatGroup, aed, num, pct, profitTone, times } from '@/components/marketing/ui'
import { ContributionBreakdown } from '@/components/marketing/ContributionBreakdown'
import { JumpBar } from '@/components/bookings/v2/JumpBar'
import { DailyGraphs } from '@/components/marketing/DailyGraphs'
import { HalvesTable } from '@/components/marketing/HalvesTable'
import { MissingStrip, pdfBlock, waitingFor } from '@/components/marketing/MissingSpend'
import { MonthTabs } from '@/components/marketing/MonthTabs'
import { MonthReportCard, PeriodReportCard } from '@/components/marketing/ReportCards'
import { AgencyFeeCard, FinalizedNote, SpendCard } from '@/components/marketing/SpendCard'
import { WhatIf } from '@/components/marketing/WhatIf'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params
  const c = AD_CHANNELS.find((x) => x.key === channel)
  return { title: `${c?.label ?? 'Channel'} · Marketing` }
}

const km = (v: number) => `${v.toLocaleString('en-AE', { maximumFractionDigits: 1 })} km`

/**
 * One ad channel (client handover, Dec 2026). A month is read in halves: 1–15,
 * 16–month end and the full month; Quarter, Year and All time show their totals.
 * Every figure counts paid inspections that already happened, and the ad spend
 * the admin sends twice a month (which the CEO can correct here). CEO only.
 */
export default async function ChannelPage({
  params,
  searchParams,
}: {
  params: Promise<{ channel: string }>
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const [{ channel: key }, sp] = await Promise.all([params, searchParams])
  const ch = AD_CHANNELS.find((c) => c.key === key)
  if (!ch) notFound()
  if (!isCeo(await requireAdmin())) redirect('/marketing/inquiries')
  const today = dubaiToday()
  const google = ch.key === 'google'
  const [[period, data], todays] = await Promise.all([
    loadPeriod(sp, getFirstMarketingMonth(), (p) =>
      getMarketingOverview({ start: p.start, end: p.end, previous: p.previous, year: Number(p.anchor.slice(0, 4)) }, { jobs: true, month: p.kind === 'month', lifetime: true }),
    ),
    getInquiriesForDay(today),
  ])
  const month = data.halves
  const ym = (period.start ?? today).slice(0, 7)
  const view = month ? monthViewOf(sp.view, ym, today) : 'end'
  const days = viewDays(ym, view)
  const m = month ? month[view].channels[ch.key] : data.channels[ch.key]
  const inView = (d: string) => !month || (d >= days.from && d < days.end)
  const leads = data.leads.filter((l) => l.channel === ch.key && inView(l.date))
  // Newest first; only paid inspections already done are in here.
  const jobs = data.jobs.filter((j) => j.channel === ch.key && inView(j.date)).sort((a, b) => b.date.localeCompare(a.date))
  const range = month ? viewLong(ym, view) : period.label
  const running = !!month && view !== 'mid' && today >= `${ym}-01` && today < `${ym}-${lastDayOf(ym)}`
  const [locked, comments] = month ? await Promise.all([isFinalized('marketing', ym), getReportComments(ch.key, ym, view)]) : [false, null]
  const spend = month?.spend[ch.key]
  const missing = m.missing
  const waiting = waitingFor(missing)
  // On a quarter or a year, months still missing are left out; the figures are blank only when nothing is left.
  const noProfit = !!waiting && m.contribution === null
  const ltv = data.lifetime?.[ch.key]
  const monthName = new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

  const base = `/marketing/channel/${ch.key}`
  const qs = period.kind === 'all' ? '?period=all' : `?period=${period.kind}&m=${period.anchor}`
  const adPerCar = m.cars && m.adSpend ? m.adSpend / m.cars : null
  const fmtD = (d: string) => dayLabel(d)
  const social = !google
  const sumOf = (list: ChannelJob[], f: (j: ChannelJob) => number) => list.reduce((a, j) => a + f(j), 0)
  const avg = (f: (j: ChannelJob) => number) => sumOf(jobs, f) / jobs.length
  /** A job's margin before marketing: paid − trip cost − card fee − Salik & parking; blank until its Alaan spend is in. */
  const margin = (j: ChannelJob) => (j.cost && j.cost.salik !== null ? j.revenue - j.cost.inspection : null)
  // Quarter and longer: the averages and totals of those two columns count the jobs that have them.
  const costed = jobs.filter((j) => margin(j) !== null)

  const jobsHead = (
    <div className="px-5 pb-4 pt-5">
      <h2 className="text-base font-semibold text-text-primary">
        {ch.label} jobs · {range}
      </h2>
      <p
        className="mt-1 max-w-3xl text-[12.5px] leading-snug text-text-secondary"
        title={`The booking’s source, or the ${ch.label} inquiry it came from when no source was recorded. Trip cost = fuel + commission; contribution = amount paid − trip cost − card fee − Salik & parking (from the Alaan statement, shared equally between the half month’s cars), before marketing.`}
      >
        New {ch.label} customers, by inspection date · contribution is before marketing
      </p>
    </div>
  )
  const jobsTable = (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1040px] border-collapse text-[13px]">
        <thead>
          <tr className="bg-subtle/50 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
            <th className="py-2.5 pl-5">Date</th>
            <th className="py-2.5 pr-3">Report · inspector</th>
            <th className="py-2.5 pr-3">Package</th>
            <th className="py-2.5 pr-3">Customer</th>
            {social && <th className="py-2.5 pr-3">Ad?</th>}
            <th className="py-2.5 pr-3 text-right">Paid</th>
            <th className="py-2.5 pr-3 text-right">Travel</th>
            <th className="py-2.5 pr-3 text-right">Fuel</th>
            <th className="py-2.5 pr-3 text-right">Commission</th>
            <th className="py-2.5 pr-3 text-right">Trip cost</th>
            <th className="py-2.5 pr-3 text-right">Card fee</th>
            <th className="py-2.5 pr-3 text-right">Salik &amp; parking</th>
            <th className="py-2.5 pr-5 text-right">Contribution</th>
          </tr>
        </thead>
        <tbody>
          {jobs.length === 0 && (
            <tr className="border-t border-border">
              <td colSpan={social ? 13 : 12} className="px-5 py-10 text-center text-[13px] text-text-secondary">
                No {ch.label} jobs from new customers in {range} yet.
              </td>
            </tr>
          )}
          {google && jobs.length > 0 && (
            <tr className="border-t border-border bg-accent-muted font-semibold text-text-primary">
              <td className="py-3 pl-5" colSpan={4}>
                Average per job
                <span className="ml-2 font-medium text-text-secondary">
                  {jobs.length} paid job{jobs.length === 1 ? '' : 's'}
                </span>
              </td>
              <td className="py-3 pr-3 text-right tabular-nums">{aed(avg((j) => j.revenue))}</td>
              <td className="py-3 pr-3 text-right tabular-nums">{km(avg((j) => j.cost?.km ?? 0))}</td>
              <td className="py-3 pr-3 text-right tabular-nums">{aed(avg((j) => j.cost?.fuel ?? 0))}</td>
              <td className="py-3 pr-3 text-right tabular-nums">{aed(avg((j) => j.cost?.commission ?? 0))}</td>
              <td className="py-3 pr-3 text-right tabular-nums">{aed(avg((j) => j.cost?.trip ?? 0))}</td>
              <td className="py-3 pr-3 text-right tabular-nums">{aed(avg((j) => j.cost?.cardFee ?? 0))}</td>
              <td className="py-3 pr-3 text-right tabular-nums">{costed.length ? aed(sumOf(costed, (j) => j.cost?.salik ?? 0) / costed.length) : '–'}</td>
              <td className="py-3 pr-5 text-right tabular-nums">{costed.length ? aed(sumOf(costed, (j) => margin(j) ?? 0) / costed.length) : '–'}</td>
            </tr>
          )}
          {jobs.map((j) => {
            const c = j.cost
            const mg = margin(j)
            return (
              <tr key={j.id} className="border-t border-border">
                <td className="whitespace-nowrap py-3 pl-5 pr-3">
                  <span className="block font-medium text-text-secondary">{fmtD(j.date)}</span>
                  {j.inquiryAt && (
                    <span className="block text-[11px] text-text-secondary">
                      lead {new Date(j.inquiryAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dubai' })}
                    </span>
                  )}
                </td>
                <td className="py-3 pr-3">
                  {/* A 36px tap target on a one-line link; the negative margin keeps the row height. */}
                  <Link href={`/bookings/${j.id}`} className="-my-2.5 inline-flex min-h-9 items-center font-semibold text-chart-1 hover:underline">
                    {j.report ?? 'Open booking'}
                  </Link>
                  <span className="block text-[11.5px] text-text-secondary">
                    {j.inspector ?? 'Unassigned'}
                    {c?.trainee ? ' · trainee' : ''}
                  </span>
                </td>
                <td className="py-3 pr-3 text-text-secondary">{j.pkg}</td>
                <td className="whitespace-nowrap py-3 pr-3 text-text-primary tabular-nums">{j.phone ? formatPhone(j.phone) : j.customer}</td>
                {social && <td className="py-3 pr-3 text-text-secondary">{j.attribution ? ATTRIBUTION_LABEL[j.attribution] : j.paid ? ATTRIBUTION_LABEL.paid : '–'}</td>}
                <td className="py-3 pr-3 text-right tabular-nums">
                  <span className="font-semibold text-text-primary">{aed(j.revenue)}</span>
                </td>
                <td className="whitespace-nowrap py-3 pr-3 text-right tabular-nums text-text-secondary">
                  {c ? km(c.km) : '–'}
                  {c?.kmEstimated && <span className="block text-[11px] text-text-secondary">estimated</span>}
                </td>
                <td className="py-3 pr-3 text-right tabular-nums text-text-secondary">{c ? aed(c.fuel) : '–'}</td>
                <td className="py-3 pr-3 text-right tabular-nums text-text-secondary">{c ? aed(c.commission) : '–'}</td>
                <td className="py-3 pr-3 text-right font-medium tabular-nums text-text-primary">{c ? aed(c.trip) : '–'}</td>
                <td className="py-3 pr-3 text-right tabular-nums text-text-secondary">{c ? aed(c.cardFee) : '–'}</td>
                <td className="py-3 pr-3 text-right tabular-nums text-text-secondary">{c && c.salik !== null ? aed(c.salik) : '–'}</td>
                <td className={cn('py-3 pr-5 text-right font-semibold tabular-nums', mg === null ? 'text-text-muted' : mg < 0 ? 'text-fail' : 'text-chart-positive')}>
                  {mg === null ? '–' : aed(mg)}
                </td>
              </tr>
            )
          })}
        </tbody>
        {jobs.length > 0 && (
          <tfoot>
            <tr className="border-t border-border bg-subtle/35 font-semibold text-text-primary">
              <td className="py-3 pl-5" colSpan={social ? 5 : 4}>
                {jobs.length} paid job{jobs.length === 1 ? '' : 's'}
              </td>
              <td className="py-3 pr-3 text-right font-bold tabular-nums">{aed(sumOf(jobs, (j) => j.revenue))}</td>
              <td className="py-3 pr-3 text-right tabular-nums">{km(sumOf(jobs, (j) => j.cost?.km ?? 0) / jobs.length)} avg</td>
              <td className="py-3 pr-3 text-right tabular-nums">{aed(sumOf(jobs, (j) => j.cost?.fuel ?? 0))}</td>
              <td className="py-3 pr-3 text-right tabular-nums">{aed(sumOf(jobs, (j) => j.cost?.commission ?? 0))}</td>
              <td className="py-3 pr-3 text-right tabular-nums">{aed(sumOf(jobs, (j) => j.cost?.trip ?? 0))}</td>
              <td className="py-3 pr-3 text-right tabular-nums">{aed(sumOf(jobs, (j) => j.cost?.cardFee ?? 0))}</td>
              <td className="py-3 pr-3 text-right tabular-nums">{costed.length ? aed(sumOf(costed, (j) => j.cost?.salik ?? 0)) : '–'}</td>
              <td className="py-3 pr-5 text-right font-bold tabular-nums">{costed.length ? aed(sumOf(costed, (j) => margin(j) ?? 0)) : '–'}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  )

  return (
    <div className="space-y-6">
      <MarketingHeader active={ch.key} inquiriesToday={todays.length} period={period} controls={<PeriodControl period={period} basePath={view === 'mid' || !month ? base : `${base}?view=${view}`} />} />

      <JumpBar
        center
        items={[
          { id: 'ch-figures', label: 'Figures' },
          ...(month ? [{ id: 'ch-daily', label: 'Daily charts' }] : []),
          { id: 'channel-jobs', label: 'Jobs' },
          { id: 'ch-breakdown', label: 'Profit breakdown' },
          ...(period.kind !== 'all' ? [{ id: 'ch-report', label: 'Report' }] : []),
          { id: 'ch-whatif', label: 'What if' },
        ]}
      />

      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-xl font-semibold leading-tight tracking-tight text-text-primary">
            <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', BG[ch.color])} />
            {ch.label} Ads
          </h2>
          <p className="text-[12.5px] text-text-secondary">
            {ch.note} · {range}
            {running && ` · up to ${dayLabel(today)}`}
          </p>
        </div>
        {month && <MonthTabs ym={ym} view={view} today={today} base={`${base}${qs}`} label={`${ch.label} view`} />}
      </div>

      {month && spend && view !== 'end' && (
        <SpendCard
          key={`${ym}-${view}`}
          channel={ch.key}
          label={ch.label}
          ym={ym}
          line={view === 'mid' ? 'ads_1' : 'ads_2'}
          spend={view === 'mid' ? spend.ads_1 : spend.ads_2}
          today={today}
          locked={locked}
        />
      )}
      {month && locked && <FinalizedNote ym={ym} label={monthName} />}
      {month && spend && view === 'end' && (
        <HalvesTable
          ym={ym}
          h1={month.mid.channels[ch.key]}
          h2={month.h2.channels[ch.key]}
          total={m}
          hint={
            missing.ads.length
              ? `Enter the ad spend in the ${missing.ads.map((l) => viewShort(ym, l === 'ads_1' ? 'mid' : 'h2')).join(' and ')} tab to fill the blanks.`
              : missing.alaan.length
                ? 'Enter the Alaan spend on Operating costs to fill the blanks.'
                : null
          }
        />
      )}

      <div id="ch-figures" className="scroll-mt-32 space-y-5">
        <MissingStrip missing={missing} ym={month ? ym : null} who={ch.label} today={today} />
        <StatGroup title="Financial summary" cols={google ? 5 : 4}>
          <Stat label="Revenue" value={aed(m.revenue || null)} note={`${num(m.cars)} paid car${m.cars === 1 ? '' : 's'}`} />
          <Stat label="Ad spend" value={aed(m.adSpend || null)} note={m.otherCosts ? `+ ${aed(m.otherCosts)} other marketing` : undefined} />
          {(google || m.agencyFee > 0) && <Stat label="Agency fee" value={aed(m.agencyFee || null)} />}
          <Stat label="Total inspection cost" value={aed(m.cars ? m.inspectionCost : null)} note="Fuel + commission + card fees + Salik & parking" />
          <Stat
            label="Contribution profit"
            value={aed(m.contribution)}
            tone={profitTone(m.contribution)}
            tip={`Revenue − ad spend − ${google ? 'agency − ' : ''}other marketing − total inspection cost`}
          />
        </StatGroup>
        <StatGroup title="Sales funnel" cols={5}>
          <Stat label="Total inquiries" value={num(m.inquiries)} />
          <Stat label="Lead conversion rate" value={pct(m.conversion)} note="Customers ÷ inquiries" />
          <Stat label="Sales converted" value={num(m.customers)} />
          <Stat label="Cars inspected" value={num(m.cars)} />
          <Stat label="Avg cars per customer" value={m.customers ? (m.cars / m.customers).toFixed(2) : '–'} note="Cars ÷ customers" />
        </StatGroup>
        <StatGroup title="Per-inspection economics" cols={google ? 5 : 4}>
          <Stat label="AOV" value={aed(m.aov)} note="Revenue ÷ cars" />
          <Stat label="Ad spend / car" value={aed(adPerCar)} />
          {google && <Stat label="Agency fee / car" value={aed(m.cars ? m.agencyFee / m.cars : null)} />}
          <Stat label="Avg inspection cost" value={aed(m.jobCostPerCar)} note="Fuel + commission + card fees + Salik & parking" />
          <Stat
            label="Contribution profit / car"
            value={aed(m.contributionPerCar)}
            tone={profitTone(m.contributionPerCar)}
            tip={m.cars ? `Fuel uses each job’s recorded route${m.estimatedCars ? ` (${m.estimatedCars} without one at 90 km)` : ''}; commission comes from Payroll.` : undefined}
          />
        </StatGroup>
        <StatGroup title="Customer lifetime value · all time" cols={2}>
          <Stat label="Revenue LTV" value={aed(ltv?.revenue)} note="AOV × cars per customer" />
          <Stat label="Contribution profit LTV" value={aed(ltv?.contribution)} tone={profitTone(ltv?.contribution)} note="Contribution profit / car × cars per customer" />
        </StatGroup>
        <StatGroup title="Marketing efficiency" cols={google ? 4 : 3}>
          <Stat label="CPL" value={aed(m.cpl)} note="Ad spend ÷ inquiries" />
          <Stat label="CAC" value={aed(m.cac)} note="Ad spend ÷ customers" />
          <Stat label="ROAS" value={times(m.roas)} note="Revenue ÷ ad spend" />
          {google && <Stat label="ROAS incl. agency" value={times(m.roasInclAgency)} note="Revenue ÷ (ads + agency)" />}
        </StatGroup>
        {month && (
          <div id="ch-daily" className="scroll-mt-32">
            <DailyGraphs
              key={view}
              from={days.from}
              to={days.to}
              today={today}
              leads={leads.map((l) => l.date)}
              jobs={jobs.map((j) => ({ date: j.date, revenue: j.revenue, cost: j.cost?.inspection ?? 0 }))}
              overhead={m.adSpend + m.agencyFee + m.otherCosts}
              waiting={waiting}
            />
          </div>
        )}
      </div>

      {month ? (
        <section id="channel-jobs" className="scroll-mt-32 overflow-hidden rounded-card-lg border border-border bg-card">
          {jobsHead}
          {jobsTable}
        </section>
      ) : (
        <details id="channel-jobs" className="group scroll-mt-32 overflow-hidden rounded-card-lg border border-border bg-card">
          <summary className="flex cursor-pointer list-none items-center gap-3 pr-5 [&::-webkit-details-marker]:hidden">
            <div className="min-w-0 flex-1">{jobsHead}</div>
            <span className="shrink-0 text-[13px] font-semibold text-text-secondary group-open:hidden">
              Show {num(jobs.length)} job{jobs.length === 1 ? '' : 's'}
            </span>
            <span className="hidden shrink-0 text-[13px] font-semibold text-text-secondary group-open:inline">Hide</span>
            <ChevronDown size={18} aria-hidden className="shrink-0 text-text-secondary transition-transform group-open:rotate-180" />
          </summary>
          {jobsTable}
        </details>
      )}

      {google && month && <AgencyFeeCard key={ym} ym={ym} label={monthName} fee={month.end.channels.google.agencyFee} locked={locked} />}

      <div id="ch-breakdown" className="scroll-mt-32">
        {noProfit ? (
          <div className="rounded-card-lg border border-border bg-card px-5 py-4 text-[13.5px] text-text-secondary">
            <span className="font-semibold text-text-primary">How {ch.label} contribution profit is calculated.</span> Waiting for {waiting} spend.
          </div>
        ) : (
          <ContributionBreakdown m={m} label={ch.label} google={google} />
        )}
      </div>

      {period.kind !== 'all' && (
        <div id="ch-report" className="scroll-mt-32">
          {(period.kind === 'quarter' || period.kind === 'year') && period.start && (
            <PeriodReportCard
              key={`${period.kind}-${period.start}`}
              who={ch.key}
              kind={period.kind}
              year={Number(period.start.slice(0, 4))}
              quarter={Math.floor((Number(period.start.slice(5, 7)) - 1) / 3) + 1}
              today={today}
            />
          )}
          {month && comments && (
            <MonthReportCard key={`report-${ym}-${view}`} who={ch.key} ym={ym} view={view} today={today} blocked={pdfBlock(missing, ym, ch.label)} leads={leads.length} comments={comments} />
          )}
        </div>
      )}

      <div id="ch-whatif" className="scroll-mt-32">
        <WhatIf
          key={`${period.kind}-${period.anchor}-${view}-${m.calc.adSpend}-${m.calc.inspectionCost}`}
          label={ch.label}
          ready={!noProfit}
          note={m.agencyFee ? 'The agency fee and other marketing costs stay as they were.' : 'Other marketing costs stay as they were.'}
          base={m.calc}
        />
      </div>
    </div>
  )
}
