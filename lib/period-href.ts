import type { PeriodKind } from './overview'

/**
 * URL for a period on a page (Home, Marketing…). Shared by the server stepper and the client picker.
 * `base` may carry its own query (e.g. Spend's `?channel=tiktok`), which is kept.
 */
export const periodHref = (kind: PeriodKind, m: string, base = '/dashboard') => {
  const sep = base.includes('?') ? '&' : '?'
  return kind === 'all' ? `${base}${sep}period=all` : `${base}${sep}period=${kind}&m=${m}`
}

/** URL for a month on a month-only page (Payroll): just `?m=YYYY-MM`, keeping `base`'s own query. */
export const monthHref = (m: string, base: string) => `${base}${base.includes('?') ? '&' : '?'}m=${m}`
