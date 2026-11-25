import type { Period } from '@/lib/overview'
import { monthHref, periodHref } from '@/lib/period-href'

/**
 * Drill-down links from the P&L that keep the selected period: Spend and
 * Operating costs take the same `?period=&m=`; Payroll is month-only, so it
 * gets the month only when a single month is selected (else plain /payroll).
 */
export function pnlLinks(period: Period) {
  return {
    spend: periodHref(period.kind, period.anchor, '/marketing/spend'),
    operating: periodHref(period.kind, period.anchor, '/operating-costs'),
    payroll: period.kind === 'month' ? monthHref(period.anchor, '/payroll') : '/payroll',
  }
}
