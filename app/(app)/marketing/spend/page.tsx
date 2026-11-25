import { isCeo, requireAdmin } from '@/lib/auth'
import { loadPeriod } from '@/lib/overview'
import { dubaiToday, getFirstMarketingMonth, getInquiriesForDay, getSpend } from '@/lib/marketing'
import { AD_CHANNELS, SPEND_CHANNELS, SPEND_KINDS, SPEND_KIND_LABEL, type SpendChannel, type SpendKind } from '@/lib/marketing-types'
import { PeriodControl } from '@/components/home/PeriodControl'
import { BG } from '@/components/home/charts'
import { MarketingHeader, aed } from '@/components/marketing/ui'
import { AdChargesCard, chargeAmount } from '@/components/marketing/AdCharges'
import { AddChargeForm, DeleteChargeButton } from '@/components/marketing/SpendForms'
import { ChannelSwitch } from '@/components/marketing/ChannelSwitch'
import { MarketingCloseBar, finalizedMonths } from '@/components/marketing/MonthClose'
import { cn } from '@/lib/utils'

export const metadata = { title: 'Spend · Marketing' }
export const dynamic = 'force-dynamic'

/** The non-ad costs: Google's agency fee and creative / other, and Shared (every channel). */
const OTHER_CHANNELS: SpendChannel[] = ['google', 'shared']

/**
 * Spend (client mockup v591): the three ad channels' bank-charge ledgers — each
 * channel's ad spend is the sum of its lines — then the agency fee and other
 * marketing costs, for Google or Shared (?channel=).
 */
export default async function SpendPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams
  const today = dubaiToday()
  // Admin check, period floor and page data all load in one parallel round.
  const [session, [period, charges], todays] = await Promise.all([
    requireAdmin(),
    loadPeriod(sp, getFirstMarketingMonth(), (p) => getSpend(p.start, p.end)),
    getInquiriesForDay(today),
  ])
  const channel = SPEND_CHANNELS.find((c) => c.key === sp.channel && OTHER_CHANNELS.includes(c.key)) ?? SPEND_CHANNELS[0]
  const sum = (list: typeof charges) => list.reduce((a, c) => a + c.amount_aed, 0)
  const kinds = SPEND_KINDS[channel.key].filter((k) => k !== 'ads')
  const shown = charges.filter((c) => c.channel === channel.key && c.kind !== 'ads')
  // A kind recorded before the channel's options changed still shows up in the totals.
  const totals = [...new Set<SpendKind>([...kinds, ...shown.map((c) => c.kind)])].map((k) => ({ kind: k, total: sum(shown.filter((c) => c.kind === k)) }))
  const total = sum(shown)
  const fmtDate = (d: string) => new Date(`${d}T12:00:00+04:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
  const hrefFor = (key: SpendChannel) => {
    const p = new URLSearchParams()
    if (sp.period) p.set('period', sp.period)
    if (sp.m) p.set('m', sp.m)
    if (key !== 'google') p.set('channel', key)
    return `/marketing/spend${p.size ? `?${p}` : ''}`
  }
  const hrefs = Object.fromEntries(SPEND_CHANNELS.map((c) => [c.key, hrefFor(c.key)])) as Record<SpendChannel, string>
  // Back-filling a period that has already ended starts the date on its first day (as Operating costs).
  const defaultDate = period.start && period.end <= today ? period.start : today
  const thisMonth = period.kind === 'month' && period.start?.slice(0, 7) === today.slice(0, 7)
  // Finalize month (v591): a finalized month's spend is locked — no add row, no deletes.
  const locked = await finalizedMonths(period)
  const addLocked = period.kind === 'month' && locked.length > 0
  const adOf = (ch: string) => sum(charges.filter((c) => c.channel === ch && c.kind === 'ads'))

  return (
    <div className="space-y-5 sm:space-y-6">
      <MarketingHeader active="spend" inquiriesToday={todays.length} period={period} controls={<PeriodControl period={period} basePath={channel.key === 'google' ? '/marketing/spend' : `/marketing/spend?channel=${channel.key}`} />} />

      <MarketingCloseBar period={period} ceo={isCeo(session)} summary={{ google: adOf('google'), tiktok: adOf('tiktok'), meta: adOf('meta'), other: sum(charges.filter((c) => c.kind !== 'ads')) }} />

      {AD_CHANNELS.map((c) => (
        <AdChargesCard
          key={c.key}
          channel={c.key}
          label={c.label}
          color={c.color}
          charges={charges.filter((x) => x.channel === c.key && x.kind === 'ads')}
          totalLabel={thisMonth ? 'Ad spend this month' : `Ad spend · ${period.label}`}
          today={today}
          defaultDate={defaultDate}
          lockedMonths={locked}
          addLocked={addLocked}
        />
      ))}

      {/* Everything that isn't an ad debit: the agency's retainer, content, tools. */}
      <section className="overflow-hidden rounded-card-lg border border-border bg-card">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 px-5 py-5 sm:px-[22px]">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-secondary">Agency fee & other marketing</p>
            <h2 className="mt-0.5 flex items-center gap-2 text-base font-semibold text-text-primary">
              <span className={cn('h-2 w-2 rounded-full', BG[channel.color])} />
              {channel.key === 'shared' ? 'Shared marketing costs' : 'Google · agency fee and other costs'}
            </h2>
            <p className="mt-0.5 text-[12.5px] text-text-secondary">
              {shown.length} charge{shown.length === 1 ? '' : 's'} · {period.label}
              {channel.key === 'shared' ? ' · counted in the blended contribution only' : ''}
            </p>
          </div>
          <ChannelSwitch value={channel.key} hrefs={hrefs} channels={OTHER_CHANNELS} />
        </div>
        <div className="flex flex-wrap items-end gap-x-8 gap-y-3 border-t border-border px-5 py-4 sm:px-[22px]">
          <div>
            <p className="text-[12px] font-medium text-text-secondary">Total</p>
            <p className="text-[24px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">{aed(total || null)}</p>
          </div>
          {totals.length > 1 &&
            totals.map((t) => (
              <div key={t.kind}>
                <p className="text-[12px] font-medium text-text-secondary">{SPEND_KIND_LABEL[t.kind]}</p>
                <p className="text-[16px] font-semibold tabular-nums text-text-primary">{aed(t.total || null)}</p>
              </div>
            ))}
        </div>

        <div className="border-t border-border px-5 py-5 sm:px-[22px]">
          {/* Keyed by channel and default date so the form resets when either changes. */}
          {addLocked ? (
            <p className="text-[12.5px] text-text-secondary">This month is finalized — the CEO reopens it to add or delete costs.</p>
          ) : (
            <AddChargeForm key={`${channel.key}:${defaultDate}`} today={today} defaultDate={defaultDate} channel={channel.key} kinds={kinds} />
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-[13px]">
            <thead>
              <tr className="border-t border-border bg-subtle/50 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
                <th className="py-2.5 pl-5 pr-3 sm:pl-[22px]">Date</th>
                <th className="py-2.5 pr-3">Type</th>
                <th className="py-2.5 pr-3">Campaign / supplier · notes</th>
                <th className="py-2.5 pr-3 text-right">Amount</th>
                <th className="w-14" />
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && (
                <tr className="border-t border-border">
                  <td colSpan={5} className="px-5 py-10 text-center text-[13px] text-text-secondary">
                    {channel.key === 'shared' ? `No shared marketing costs in ${period.label}.` : `No agency fee or other Google costs in ${period.label}.`}
                  </td>
                </tr>
              )}
              {shown.map((c) => (
                <tr key={c.id} className="border-t border-border">
                  <td className="whitespace-nowrap py-3 pl-5 pr-3 font-medium text-text-secondary tabular-nums sm:pl-[22px]">{fmtDate(c.charge_date)}</td>
                  <td className="py-3 pr-3 font-medium text-chart-1">{SPEND_KIND_LABEL[c.kind] ?? c.kind}</td>
                  <td className="py-3 pr-3 text-text-primary">{c.reference ?? '–'}</td>
                  <td className="whitespace-nowrap py-3 pr-3 text-right font-semibold text-text-primary tabular-nums">{chargeAmount(c.amount_aed)}</td>
                  <td className="py-3 pr-4 text-right">
                    {!locked.includes(c.charge_date.slice(0, 7)) && <DeleteChargeButton id={c.id} label={`${chargeAmount(c.amount_aed)} · ${fmtDate(c.charge_date)}`} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
