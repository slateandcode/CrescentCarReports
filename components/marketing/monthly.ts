import type { ChannelMetrics } from '@/lib/marketing'
import { CARD_FEE_RATE, FIELD_EXTRAS_PER_CAR } from '@/lib/marketing-types'
import { DASH, aed, num, pct, times } from './ui'

/**
 * Google monthly performance report (client mockup v456 g45MonthlyMessage):
 * the copyable text for the marketing partner, and the same figures for the
 * printable PDF page. Server- and client-safe.
 */

const minus = (v: number) => `− ${aed(v)}`

export interface MonthlyLine {
  label: string
  value: string
  note?: string
}

export function googleMonthlySummary(m: ChannelMetrics): MonthlyLine[] {
  return [
    { label: 'Total inquiries', value: num(m.inquiries) },
    { label: 'Sales converted', value: num(m.customers) },
    { label: 'Cars inspected', value: num(m.cars) },
    { label: 'Conversion rate', value: m.inquiries ? pct(m.conversion) : DASH, note: 'inquiries → sales' },
    { label: 'Google revenue', value: aed(m.revenue) },
    { label: 'AOV', value: m.cars ? aed(m.aov) : DASH },
    { label: 'Ad spend', value: aed(m.adSpend) },
    { label: 'Cost per lead', value: m.inquiries && m.adSpend ? aed(m.cpl) : DASH, note: 'ad spend ÷ inquiries' },
    { label: 'CAC', value: m.cac === null ? DASH : aed(m.cac), note: 'ad spend ÷ customers acquired' },
    { label: 'Agency fee', value: aed(m.agencyFee) },
    { label: 'ROAS', value: m.roas === null ? DASH : times(m.roas), note: 'revenue ÷ ad spend' },
    { label: 'ROAS incl. agency', value: m.roasInclAgency === null ? DASH : times(m.roasInclAgency), note: 'revenue ÷ ads + agency' },
    { label: 'Average inspection cost', value: m.jobCostPerCar === null ? DASH : aed(m.jobCostPerCar) },
    { label: 'Contribution profit / car', value: m.contributionPerCar === null ? DASH : aed(m.contributionPerCar) },
    { label: 'Contribution profit', value: aed(m.contribution ?? 0) },
  ]
}

/** The contribution calculation, section by section (no section when it has no lines). */
/** `showPay` false (the manager): commission is folded into one "Fuel & inspector pay" line — pay is the CEO's (v456). */
export function googleMonthlyCalculation(m: ChannelMetrics, showPay = true): { title: string | null; lines: MonthlyLine[] }[] {
  return [
    { title: null, lines: [{ label: 'Google revenue', value: aed(m.revenue) }] },
    {
      title: 'Google marketing',
      lines: [
        { label: 'Google Ads bank charges', value: minus(m.adSpend) },
        { label: 'Agency fee', value: minus(m.agencyFee) },
        ...(m.otherCosts ? [{ label: 'Other Google costs', value: minus(m.otherCosts), note: 'creative / content, other marketing' }] : []),
      ],
    },
    {
      title: 'Direct inspection costs',
      lines: [
        ...(showPay
          ? [
              { label: 'Fuel', value: minus(m.fuel), note: `${num(m.km)} km × each car’s AED per km` },
              { label: 'Inspector commission', value: minus(m.commission), note: 'per car, from Payroll' },
            ]
          : [{ label: 'Fuel & inspector pay', value: minus(m.fuel + m.commission), note: `${num(m.km)} km of travel + Payroll’s per-car pay` }]),
        { label: 'Card processing', value: minus(m.cardFees), note: `${(CARD_FEE_RATE * 100).toFixed(1)}% of card / online payments` },
        { label: 'Total inspection costs', value: aed(m.inspectionCost) },
      ],
    },
    { title: 'Other direct costs', lines: [{ label: 'Salik / parking / field extras', value: minus(m.fieldExtras), note: `AED ${FIELD_EXTRAS_PER_CAR} × ${num(m.cars)} cars` }] },
    { title: null, lines: [{ label: 'Contribution profit', value: aed(m.contribution ?? 0) }] },
  ]
}

export const MONTHLY_NOTE =
  'ROAS uses direct Google Ads spend only. ROAS incl. agency adds the agency fee. Contribution profit is before fixed salaries and general company overhead.'

/** "GOOGLE MONTHLY PERFORMANCE — OCTOBER 2026" + summary + calculation, as plain text. */
export function googleMonthlyText(monthLabel: string, m: ChannelMetrics, showPay = true): string {
  const line = (l: MonthlyLine) => `${l.label}: ${l.value}${l.note ? ` (${l.note})` : ''}`
  return [
    `GOOGLE MONTHLY PERFORMANCE — ${monthLabel.toUpperCase()}`,
    '',
    'SUMMARY',
    ...googleMonthlySummary(m).map(line),
    '',
    'CONTRIBUTION PROFIT CALCULATION',
    ...googleMonthlyCalculation(m, showPay).flatMap((s, i) => [...(i ? [''] : []), ...(s.title ? [s.title] : []), ...s.lines.map((l) => `${l.label}: ${l.value}`)]),
    '',
    'NOTE',
    MONTHLY_NOTE,
  ].join('\n')
}
