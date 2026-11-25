import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download } from 'lucide-react'
import { requireAdmin } from '@/lib/auth'
import { loadPeriod } from '@/lib/overview'
import { addDays, dubaiToday, getFirstMarketingMonth, getGoogleWeekLedger, getInquiriesForDay, getMarketingOverview, getSpend, getWeeklyAgencyStats, isValidDay, type ChannelJob } from '@/lib/marketing'
import { AD_CHANNELS, ATTRIBUTION_LABEL, FIELD_EXTRAS_PER_CAR, formatPhone, type AdChannel } from '@/lib/marketing-types'
import { PeriodControl } from '@/components/home/PeriodControl'
import { BG } from '@/components/home/charts'
import { Card, MarketingHeader, Stat, StatGroup, aed, num, pct, profitTone, times } from '@/components/marketing/ui'
import { CopyMessage } from '@/components/marketing/CopyMessage'
import { AdChargesCard } from '@/components/marketing/AdCharges'
import { finalizedMonths } from '@/components/marketing/MonthClose'
import { DayJump } from '@/components/marketing/DayJump'
import { ContributionBreakdown } from '@/components/marketing/ContributionBreakdown'
import { googleMonthlyText } from '@/components/marketing/monthly'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params
  const c = AD_CHANNELS.find((x) => x.key === channel)
  return { title: `${c?.label ?? 'Channel'} · Marketing` }
}

const km = (v: number) => `${v.toLocaleString('en-AE', { maximumFractionDigits: 1 })} km`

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
  const today = dubaiToday()
  const weekOf = isValidDay(sp.week) && sp.week <= today ? sp.week : today
  // Admin check, period floor and page data all load in one parallel round.
  const google = ch.key === 'google'
  const [session, [period, [data, charges]], week, todays, ledger] = await Promise.all([
    requireAdmin(),
    loadPeriod(sp, getFirstMarketingMonth(), (p) =>
      Promise.all([getMarketingOverview({ start: p.start, end: p.end, previous: p.previous, year: Number(p.anchor.slice(0, 4)) }, { jobs: true }), getSpend(p.start, p.end)]),
    ),
    getWeeklyAgencyStats(weekOf, ch.key as AdChannel),
    getInquiriesForDay(today),
    // v285: the week's Google Ads inspections, for the agency update.
    google ? getGoogleWeekLedger(weekOf) : Promise.resolve(null),
  ])
  // Per-job commission is pay — the CEO's to see (v456); trip cost still includes it.
  const ceo = session.access === 'ceo'
  // v591: the channel's ad spend is its bank-charge ledger (the same lines every figure here sums).
  const adCharges = charges.filter((c) => c.channel === ch.key && c.kind === 'ads')
  const chargeDefault = period.start && period.end <= today ? period.start : today
  const thisMonth = period.kind === 'month' && period.start?.slice(0, 7) === today.slice(0, 7)
  // Finalize month (v591): a finalized month's charges are locked.
  const locked = await finalizedMonths(period)
  const m = data.channels[ch.key]
  const jobs = data.jobs.filter((j) => j.channel === ch.key)
  const paidJobs = jobs.filter((j) => j.counted)
  // The table opens on the 10 latest jobs already done (newest first); "Show all" lists the period.
  const allJobs = sp.jobs === 'all'
  const newestFirst = [...jobs].sort((a, b) => b.date.localeCompare(a.date))
  const doneJobs = newestFirst.filter((j) => j.date <= today)
  const shownJobs = allJobs ? newestFirst : doneJobs.slice(0, 10)
  const qs = period.kind === 'all' ? '?period=all' : `?period=${period.kind}&m=${period.anchor}`
  const perCar = (v: number) => (m.cars ? v / m.cars : null)
  const adPerCar = perCar(m.adSpend)
  const fmtD = (d: string) => new Date(`${d}T12:00:00+04:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  const fmtDay = (d: string) => new Date(`${d}T12:00:00+04:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  // Two different counts, labelled as such: the leads that came in this week (and what
  // they became), and the Google Ads inspections done this week (v285).
  const weekText = [
    `${ch.label.toUpperCase()} ADS — WEEKLY UPDATE`,
    `${fmtD(week.weekStart)} – ${fmtD(week.weekEnd)} ${week.weekEnd.slice(0, 4)}`,
    '',
    'FROM THIS WEEK’S LEADS',
    `Leads received: ${week.leads}  (WhatsApp ${week.whatsapp}, phone ${week.phone})`,
    `Customers acquired: ${week.customers}`,
    `Lead conversion: ${pct(week.conversion)}`,
    `AOV: ${aed(week.aov)}`,
    `Revenue generated: ${aed(week.revenue)}`,
    ...(ledger
      ? [
          '',
          `CARS INSPECTED THIS WEEK FROM GOOGLE ADS: ${ledger.cars.length} · ${aed(ledger.total)}`,
          ...(ledger.cars.length
            ? ledger.cars.map((c, i) => `${i + 1}. ${fmtD(c.date)} — ${c.car} — ${c.pkg} — ${aed(c.revenue)}`)
            : ['No completed Google Ads inspections this week.']),
        ]
      : []),
  ].join('\n')
  const prevWeek = addDays(week.weekStart, -7)
  const nextWeek = addDays(week.weekStart, 7)
  // Performance (default) or the weekly update (v515's sub-tabs); the week keeps the view.
  const weekly = sp.view === 'weekly'
  const base = `/marketing/channel/${ch.key}`
  const weekLink = (d: string) => `${base}${qs}&view=weekly&week=${d}`
  // v456: Google's monthly performance report, in Month view.
  const monthly = google && period.kind === 'month' ? googleMonthlyText(period.label, m, ceo) : null
  const social = ch.key !== 'google'
  const sumOf = (list: ChannelJob[], f: (j: ChannelJob) => number) => list.reduce((a, j) => a + f(j), 0)
  /** A job's margin before marketing: paid − fuel − commission − card fee − field extras. */
  const margin = (j: ChannelJob) => (j.cost ? j.revenue - j.cost.inspection - j.cost.fieldExtras : null)

  const tabs = [
    { key: 'performance', label: `${ch.label} performance`, href: `${base}${qs}`, on: !weekly },
    { key: 'weekly', label: google ? 'Weekly agency update' : 'Weekly update', href: `${base}${qs}&view=weekly${sp.week ? `&week=${weekOf}` : ''}`, on: weekly },
  ]

  return (
    <div className="space-y-6">
      <MarketingHeader
        active={ch.key}
        inquiriesToday={todays.length}
        period={period}
        spendChannel={ch.key}
        controls={<PeriodControl period={period} basePath={weekly ? `${base}?view=weekly` : base} />}
      />

      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-xl font-semibold leading-tight tracking-tight text-text-primary">
            <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', BG[ch.color])} />
            {ch.label} Ads
          </h2>
          <p className="text-[12.5px] text-text-secondary">
            {ch.note} · {weekly ? `week of ${fmtD(week.weekStart)} – ${fmtD(week.weekEnd)}` : period.label}
          </p>
        </div>
        {/* v515's sub-tabs: the period's performance, or the week's update for the agency / partner. */}
        <nav aria-label={`${ch.label} view`} className="flex max-w-full gap-0.5 overflow-x-auto rounded-[10px] bg-subtle p-[3px] scrollbar-hide">
          {tabs.map((t) => (
            <Link
              key={t.key}
              href={t.href}
              aria-current={t.on ? 'page' : undefined}
              className={cn(
                'flex min-h-[36px] shrink-0 items-center whitespace-nowrap rounded-lg px-3 text-[13px]',
                t.on ? 'bg-card font-semibold text-text-primary shadow-sm' : 'font-medium text-text-secondary hover:text-text-primary',
              )}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      </div>

      {weekly ? (
        <div className={cn('grid gap-4 lg:gap-5', ledger && 'lg:grid-cols-[380px_minmax(0,1fr)] lg:items-start')}>
          <Card className="space-y-4">
            <div>
              <h2 className="text-base font-semibold text-text-primary">Weekly {google ? 'agency ' : ''}update</h2>
              <p className="mt-1 text-[12.5px] text-text-secondary">
                Week of {fmtD(week.weekStart)} – {fmtD(week.weekEnd)}
              </p>
            </div>
            {/* Week starting: step a week, or pick any day to jump to its Mon–Sun week (v456). */}
            <div>
              <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">Week starting</p>
              <div className="flex items-center gap-1">
                <Link href={weekLink(prevWeek)} aria-label="Previous week" className="flex h-[42px] w-10 items-center justify-center rounded-[10px] text-text-secondary hover:bg-subtle">
                  <ChevronLeft size={16} />
                </Link>
                <DayJump value={week.weekStart} max={today} href={`${base}${qs}&view=weekly`} param="week" label="Week starting" className="w-[176px]" />
                {nextWeek <= today ? (
                  <Link href={weekLink(nextWeek)} aria-label="Next week" className="flex h-[42px] w-10 items-center justify-center rounded-[10px] text-text-secondary hover:bg-subtle">
                    <ChevronRight size={16} />
                  </Link>
                ) : (
                  <span className="flex h-[42px] w-10 items-center justify-center text-text-muted opacity-40">
                    <ChevronRight size={16} />
                  </span>
                )}
              </div>
            </div>
            <div>
              <p className="mb-2.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">From this week’s leads</p>
              <dl className="grid grid-cols-2 gap-x-5 gap-y-3">
                {(
                  [
                    ['Leads', num(week.leads)],
                    ['WhatsApp · phone', `${num(week.whatsapp)} · ${num(week.phone)}`],
                    ['Customers', num(week.customers)],
                    ['Conversion', pct(week.conversion)],
                    ['Revenue', aed(week.revenue || null)],
                    ['AOV', aed(week.aov)],
                  ] as const
                ).map(([l, v]) => (
                  <div key={l} className="min-w-0">
                    <dt className="text-[12px] font-medium text-text-secondary">{l}</dt>
                    <dd className="truncate text-[17px] font-semibold leading-tight text-text-primary tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
            {ledger && (
              <div className="flex items-baseline justify-between gap-3 border-t border-border pt-3.5">
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-medium text-text-primary">Cars inspected this week</span>
                  <span className="block text-[11.5px] text-text-secondary">Whenever the lead came in</span>
                </span>
                <span className="shrink-0 text-[15px] font-semibold text-text-primary tabular-nums">
                  {num(ledger.cars.length)} · {aed(ledger.total || null)}
                </span>
              </div>
            )}
            <CopyMessage text={weekText} />
          </Card>
        {ledger && (
          <section className="overflow-hidden rounded-card-lg border border-border bg-card">
            <div className="flex flex-wrap items-start justify-between gap-3 px-5 pb-4 pt-5 sm:px-[22px]">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-text-primary">Cars inspected from Google</h2>
                <p
                  className="mt-1 max-w-2xl text-[12.5px] leading-snug text-text-secondary"
                  title="Completed, paid Google Ads inspections of new customers. This counts the work done this week — the lead figures above follow the leads received this week instead."
                >
                  Week of {fmtD(ledger.weekStart)} – {fmtD(ledger.weekEnd)} · by inspection date
                </p>
              </div>
              <span className="text-right">
                <span className="block text-[12px] text-text-secondary">
                  {ledger.cars.length} car{ledger.cars.length === 1 ? '' : 's'}
                </span>
                <span className="block text-[17px] font-semibold text-text-primary tabular-nums">{aed(ledger.total)}</span>
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-[13px] lg:min-w-0">
                <thead>
                  <tr className="bg-subtle/50 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
                    <th className="w-10 py-2.5 pl-5 text-right sm:pl-[22px]">#</th>
                    <th className="py-2.5 pl-4">Date</th>
                    <th className="py-2.5">Car / report</th>
                    <th className="py-2.5">Customer</th>
                    <th className="py-2.5">Package</th>
                    <th className="py-2.5">Inspector</th>
                    <th className="py-2.5 pr-5 text-right sm:pr-[22px]">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.cars.length === 0 && (
                    <tr className="border-t border-border">
                      <td colSpan={7} className="px-5 py-10 text-center text-[13px] text-text-secondary">
                        No completed Google Ads inspections this week.
                      </td>
                    </tr>
                  )}
                  {ledger.cars.map((c, i) => (
                    <tr key={c.bookingId} className="border-t border-border">
                      <td className="py-3 pl-5 text-right text-text-secondary tabular-nums sm:pl-[22px]">{i + 1}</td>
                      <td className="whitespace-nowrap py-3 pl-4 font-medium text-text-secondary">{fmtDay(c.date)}</td>
                      <td className="py-3 pr-3">
                        <span className="block font-semibold text-text-primary">{c.car}</span>
                        <Link href={`/bookings/${c.bookingId}`} className="-my-2.5 inline-flex min-h-9 items-center text-[11.5px] text-chart-1 hover:underline">
                          {c.report ?? c.bookingId}
                        </Link>
                      </td>
                      <td className="py-3 pr-3 text-text-primary">{c.customer}</td>
                      <td className="py-3 pr-3 text-text-secondary">{c.pkg}</td>
                      <td className="py-3 pr-3 text-text-secondary">{c.inspector ?? '–'}</td>
                      <td className="py-3 pr-5 text-right font-semibold text-text-primary tabular-nums sm:pr-[22px]">{aed(c.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
                {ledger.cars.length > 0 && (
                  <tfoot>
                    <tr className="border-t border-border bg-subtle/35">
                      <td colSpan={6} className="py-3 pl-5 font-semibold text-text-primary sm:pl-[22px]">
                        Weekly total
                      </td>
                      <td className="py-3 pr-5 text-right font-bold text-text-primary tabular-nums sm:pr-[22px]">{aed(ledger.total)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </section>
        )}
        </div>
      ) : (
        <>
          <div className="space-y-5">
            <StatGroup title="Financial summary" cols={google ? 5 : 4}>
              <Stat label="Revenue" value={aed(m.revenue || null)} note={`${num(m.cars)} paid car${m.cars === 1 ? '' : 's'}`} />
              <Stat label="Ad spend" value={aed(m.adSpend || null)} note={m.otherCosts ? `+ ${aed(m.otherCosts)} other marketing` : undefined} />
              {google && <Stat label="Agency fee" value={aed(m.agencyFee || null)} />}
              <Stat label="Total inspection cost" value={aed(m.cars ? m.inspectionCost : null)} note="Fuel + commission + card fees" />
              <Stat
                label="Contribution profit"
                value={aed(m.contribution)}
                tone={profitTone(m.contribution)}
                tip={`Revenue − ad spend − ${google ? 'agency − ' : ''}other marketing − inspection costs − AED ${FIELD_EXTRAS_PER_CAR} field extras per car`}
              />
            </StatGroup>
            <StatGroup title="Sales funnel" cols={4}>
              <Stat label="Total inquiries" value={num(m.inquiries)} />
              <Stat label="Sales converted" value={num(m.customers)} />
              <Stat label="Cars inspected" value={num(m.cars)} />
              <Stat label="Lead conversion rate" value={pct(m.conversion)} note="Customers ÷ inquiries" />
            </StatGroup>
            <StatGroup title="Marketing efficiency" cols={google ? 4 : 3}>
              <Stat label="CPL" value={aed(m.cpl)} note="Ad spend ÷ inquiries" />
              <Stat label="CAC" value={aed(m.cac)} note="Ad spend ÷ customers" />
              <Stat label="ROAS" value={times(m.roas)} note="Revenue ÷ ad spend" />
              {google && <Stat label="ROAS incl. agency" value={times(m.roasInclAgency)} note="Revenue ÷ (ads + agency)" />}
            </StatGroup>
            <StatGroup title="Per-inspection economics" cols={4}>
              <Stat label="AOV" value={aed(m.aov)} note="Revenue ÷ cars" />
              <Stat label="Ad spend / car" value={aed(adPerCar)} />
              <Stat label="Avg inspection cost" value={aed(m.jobCostPerCar)} note="Fuel + commission + card fees" />
              <Stat
                label="Contribution profit / car"
                value={aed(m.contributionPerCar)}
                tone={profitTone(m.contributionPerCar)}
                tip={m.cars ? `Fuel uses each job’s recorded route${m.estimatedCars ? ` (${m.estimatedCars} without one at 90 km)` : ''}; commission comes from Payroll.` : undefined}
              />
            </StatGroup>
          </div>

          <section id="channel-jobs" className="scroll-mt-24 overflow-hidden rounded-card-lg border border-border bg-card">
            <div className="flex flex-wrap items-center gap-3 px-5 pb-4 pt-5">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-text-primary">
                  {ch.label} jobs · {period.label}
                  {!allJobs && jobs.length > shownJobs.length && <span className="ml-2 text-[12.5px] font-medium text-text-secondary">latest {shownJobs.length} of {jobs.length}</span>}
                </h2>
                <p
                  className="mt-1 max-w-3xl text-[12.5px] leading-snug text-text-secondary"
                  title={`The booking’s source, or the ${ch.label} inquiry it came from when no source was recorded. Trip cost = fuel + commission; contribution = amount paid − trip cost − card fee − AED ${FIELD_EXTRAS_PER_CAR} field extras, before marketing.`}
                >
                  New {ch.label} customers, by inspection date · contribution is before marketing
                </p>
              </div>
              {/* The channel's bank charges are further down this page — jump straight to them (Fahad). */}
              <a href={`#charges-${ch.key}`} className="-my-2 ml-auto inline-flex min-h-9 items-center text-[13px] font-semibold text-chart-1 hover:underline">
                View {ch.label} charges ↓
              </a>
            </div>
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
                    {ceo && <th className="py-2.5 pr-3 text-right">Fuel</th>}
                    {ceo && <th className="py-2.5 pr-3 text-right">Commission</th>}
                    <th className="py-2.5 pr-3 text-right">Trip cost</th>
                    <th className="py-2.5 pr-5 text-right">Contribution</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.length === 0 && (
                    <tr className="border-t border-border">
                      <td colSpan={(social ? 11 : 10) - (ceo ? 0 : 2)} className="px-5 py-10 text-center text-[13px] text-text-secondary">
                        No {ch.label} jobs from new customers in {period.label} yet.
                      </td>
                    </tr>
                  )}
                  {shownJobs.map((j) => {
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
                            {j.report ?? j.id}
                          </Link>
                          <span className="block text-[11.5px] text-text-secondary">
                            {j.inspector ?? 'Unassigned'}
                            {c?.trainee ? ' · trainee' : ''}
                          </span>
                        </td>
                        <td className="py-3 pr-3 text-text-secondary">{j.pkg}</td>
                        <td className="py-3 pr-3 text-text-primary tabular-nums">{j.phone ? formatPhone(j.phone) : j.customer}</td>
                        {social && <td className="py-3 pr-3 text-text-secondary">{j.attribution ? ATTRIBUTION_LABEL[j.attribution] : j.paid ? ATTRIBUTION_LABEL.paid : '–'}</td>}
                        <td className="py-3 pr-3 text-right tabular-nums">
                          <span className={j.counted ? 'font-semibold text-text-primary' : 'text-text-muted'}>{aed(j.revenue)}</span>
                          {!j.counted && <span className="block text-[11px] text-text-secondary">{j.date > today ? 'upcoming' : 'not paid yet'}</span>}
                        </td>
                        <td className="whitespace-nowrap py-3 pr-3 text-right tabular-nums text-text-secondary">
                          {c ? km(c.km) : '–'}
                          {c?.kmEstimated && <span className="block text-[11px] text-text-secondary">estimated</span>}
                        </td>
                        {ceo && <td className="py-3 pr-3 text-right tabular-nums text-text-secondary">{c ? aed(c.fuel) : '–'}</td>}
                        {ceo && <td className="py-3 pr-3 text-right tabular-nums text-text-secondary">{c ? aed(c.commission) : '–'}</td>}
                        <td className="py-3 pr-3 text-right font-medium tabular-nums text-text-primary">{c ? aed(c.trip) : '–'}</td>
                        <td className={cn('py-3 pr-5 text-right font-semibold tabular-nums', mg === null ? 'text-text-muted' : mg < 0 ? 'text-fail' : j.counted ? 'text-chart-positive' : 'text-text-muted')}>
                          {mg === null ? '–' : aed(mg)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                {paidJobs.length > 0 && (
                  <tfoot>
                    <tr className="border-t border-border bg-subtle/35 font-semibold text-text-primary">
                      <td className="py-3 pl-5" colSpan={social ? 5 : 4}>
                        {paidJobs.length} paid job{paidJobs.length === 1 ? '' : 's'}
                        {!allJobs && shownJobs.length < jobs.length && <span className="block text-[11px] font-medium text-text-secondary">totals cover every job in {period.label}</span>}
                        {jobs.length > paidJobs.length && <span className="block text-[11px] font-medium text-text-secondary">totals leave out jobs not paid yet</span>}
                      </td>
                      <td className="py-3 pr-3 text-right font-bold tabular-nums">{aed(sumOf(paidJobs, (j) => j.revenue))}</td>
                      <td className="py-3 pr-3 text-right tabular-nums">{km(sumOf(paidJobs, (j) => j.cost?.km ?? 0) / paidJobs.length)} avg</td>
                      {ceo && <td className="py-3 pr-3 text-right tabular-nums">{aed(sumOf(paidJobs, (j) => j.cost?.fuel ?? 0))}</td>}
                      {ceo && <td className="py-3 pr-3 text-right tabular-nums">{aed(sumOf(paidJobs, (j) => j.cost?.commission ?? 0))}</td>}
                      <td className="py-3 pr-3 text-right tabular-nums">{aed(sumOf(paidJobs, (j) => j.cost?.trip ?? 0))}</td>
                      <td className="py-3 pr-5 text-right font-bold tabular-nums">{aed(sumOf(paidJobs, (j) => margin(j) ?? 0))}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {(allJobs ? jobs.length > 10 : jobs.length > shownJobs.length) && (
              <Link
                href={`${base}${qs}${allJobs ? '' : '&jobs=all'}#channel-jobs`}
                scroll={false}
                className="flex min-h-[44px] items-center justify-center gap-1.5 border-t border-border text-[13px] font-semibold text-chart-1 hover:bg-subtle/50"
              >
                {allJobs ? (
                  <>
                    Show the latest 10 <ChevronUp size={16} />
                  </>
                ) : (
                  <>
                    Show all {jobs.length} {ch.label} jobs <ChevronDown size={16} />
                  </>
                )}
              </Link>
            )}
          </section>
          <AdChargesCard
            channel={ch.key}
            label={ch.label}
            color={ch.color}
            charges={adCharges}
            totalLabel={thisMonth ? 'Ad spend this month' : `Ad spend · ${period.label}`}
            today={today}
            defaultDate={chargeDefault}
            lockedMonths={locked}
            addLocked={period.kind === 'month' && locked.length > 0}
          />

          <div className={cn('grid gap-4 lg:gap-5', monthly && 'lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start')}>
            <ContributionBreakdown m={m} label={ch.label} google={google} showPay={ceo} />
            {monthly && (
              <Card className="space-y-3">
                <div className="flex items-start gap-3">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-text-primary">Monthly performance</h2>
                    <p className="mt-1 text-[12.5px] text-text-secondary">{period.label} · the formal summary for the marketing partner</p>
                  </div>
                  <Link
                    href={`/marketing/channel/google/monthly?m=${period.anchor}&print=1`}
                    target="_blank"
                    className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-[10px] border border-border px-3 py-2 text-[12.5px] font-semibold text-text-primary hover:bg-subtle"
                  >
                    <Download size={14} /> Download PDF
                  </Link>
                </div>
                <CopyMessage text={monthly} />
              </Card>
            )}
            {/* Quarter / Year / All time: say where the monthly report went instead of dropping it silently. */}
            {google && period.kind !== 'month' && (
              <p className="px-1 text-[12.5px] leading-snug text-text-secondary">The monthly agency report is per month — pick a month to see it.</p>
            )}
          </div>
        </>
      )}
    </div>
  )
}
