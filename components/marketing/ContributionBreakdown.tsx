import type { ChannelMetrics } from '@/lib/marketing'
import { CARD_FEE_FIXED, CARD_FEE_RATE } from '@/lib/marketing-types'
import { cn } from '@/lib/utils'
import { Card, CardTitle, aed, num } from './ui'

/**
 * "How {channel} contribution profit is calculated" (client mockup v456,
 * renderPaidChannelPerformance / g45MonthlyHtml): revenue, minus the channel's
 * marketing, minus direct inspection costs (fuel, commission, card processing and
 * Salik & parking from the Alaan statement). Fixed salaries and overhead stay in P&L.
 */
export function ContributionBreakdown({ m: metrics, label, google, showPay = true }: { m: ChannelMetrics; label: string; google: boolean; showPay?: boolean }) {
  // A quarter or year leaves out the months whose spend is missing: every line here is from the months that count.
  const m = metrics.calc
  const per = (v: number) => (m.cars ? `${aed(v / m.cars)} average per car` : undefined)
  const sections: { title: string; rows: { label: string; sub?: string; value: number }[]; total?: { label: string; value: number } }[] = [
    {
      title: google ? 'Google marketing' : 'Marketing',
      rows: [
        { label: google ? 'Google ad spend' : 'Ad spend', value: m.adSpend },
        ...(google || m.agencyFee > 0 ? [{ label: 'Agency fee', value: m.agencyFee }] : []),
        ...(m.otherCosts ? [{ label: `Other ${label} costs`, sub: 'Creative / content, other marketing', value: m.otherCosts }] : []),
      ],
    },
    {
      title: 'Direct inspection costs',
      rows: [
        {
          label: showPay ? 'Fuel' : 'Fuel & inspector pay',
          sub: m.cars
            ? `${num(m.km)} km${m.estimatedCars ? ` · ${m.estimatedCars} car${m.estimatedCars === 1 ? '' : 's'} without a known route at 90 km` : ' from job routes'} · ${per(m.fuel)}`
            : 'Report routes × each car’s AED per km',
          value: showPay ? m.fuel : m.fuel + m.commission,
        },
        // Commission is pay — only the CEO sees it on its own line (v456); the manager sees it inside "Inspector pay & fuel".
        ...(showPay ? [{ label: 'Inspector commission', sub: per(m.commission) ?? 'Per car, from Payroll (trainees earn none)', value: m.commission }] : []),
        { label: 'Card processing', sub: `${(CARD_FEE_RATE * 100).toFixed(1)}% + AED ${CARD_FEE_FIXED} per card payment`, value: m.cardFees },
        { label: 'Salik & parking', sub: 'From the Alaan statement', value: m.salik },
      ],
      total: { label: 'Total inspection costs', value: m.inspectionCost },
    },
  ]
  const result = metrics.contribution ?? 0
  return (
    <Card>
      <CardTitle title={`How ${label} contribution profit is calculated`} sub="Paid jobs from new customers this period, after marketing and direct job costs" />
      <dl className="text-[13px]">
        <div className="flex items-baseline justify-between gap-3 border-b border-border pb-2.5">
          <dt className="font-semibold text-text-primary">{label} revenue</dt>
          <dd className="font-semibold text-text-primary tabular-nums">{aed(m.revenue)}</dd>
        </div>
        {sections.map((s) => (
          <div key={s.title} className="border-b border-border py-2.5">
            <p className="pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">{s.title}</p>
            {s.rows.map((r) => (
              <div key={r.label} className="flex items-baseline justify-between gap-3 py-1">
                <dt className="min-w-0">
                  <span className="font-medium text-text-secondary">{r.label}</span>
                  {r.sub && <span className="block text-[11.5px] text-text-secondary">{r.sub}</span>}
                </dt>
                <dd className="shrink-0 font-medium text-text-primary tabular-nums">− {aed(r.value)}</dd>
              </div>
            ))}
            {s.total && (
              <div className="mt-1.5 flex items-baseline justify-between gap-3 border-t border-border pt-2">
                <dt className="font-semibold text-text-primary">{s.total.label}</dt>
                <dd className="font-semibold text-text-primary tabular-nums">{aed(s.total.value)}</dd>
              </div>
            )}
          </div>
        ))}
        {/* The bottom line: no box, just the biggest figure on the card, green for profit, red for a loss. */}
        <div className="flex items-baseline justify-between gap-3 pt-3.5">
          <dt className="text-[14px] font-semibold text-text-primary">{label} contribution profit</dt>
          <dd className={cn('whitespace-nowrap text-[24px] font-semibold leading-tight tracking-tight tabular-nums', result < 0 ? 'text-fail' : 'text-chart-positive')}>{aed(result)}</dd>
        </div>
      </dl>
      <p className="mt-3 text-[11.5px] leading-snug text-text-secondary">
        CPL is ad spend ÷ inquiries, CAC ad spend ÷ paid-ad customers and ROAS paid-ad revenue ÷ ad spend{google ? ' (ROAS incl. agency adds the agency fee)' : ''}. Contribution profit
        also deducts the direct inspection costs above. Fixed salaries and general company overhead stay in Business → P&amp;L.
      </p>
    </Card>
  )
}
