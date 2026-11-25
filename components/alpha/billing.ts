/**
 * Alpha billing-cycle and date helpers. Pure and client-safe (no server
 * imports) so both lib/alpha.ts and the Generate-invoice dialog can use them.
 *
 * Billing cycle: an invoice dated the 1st covers the 15th → end of the previous
 * month; one dated the 15th covers the 1st → 14th of the same month.
 */

export const ALPHA_CUSTOMER_NAME = 'Alpha Worldwide'

export type AlphaInvoiceStatus = 'draft' | 'sent' | 'paid'

export interface BillingCycle {
  /** The invoice date (YYYY-MM-DD, always a 1st or 15th) — doubles as the key. */
  invoiceDate: string
  from: string
  to: string
  /** "1–14 Oct" */
  coverage: string
  /** "15 Oct cycle · 1–14 Oct" */
  label: string
}

// ── Dates (all YYYY-MM-DD, Asia/Dubai) ─────────────────────────────────────

export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export const dubaiDay = (d: Date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(d)
export const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))

const parts = (day: string) => day.split('-').map(Number) as [number, number, number]
const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
const prevMonth = (y: number, m: number): [number, number] => (m === 1 ? [y - 1, 12] : [y, m - 1])
const nextMonth = (y: number, m: number): [number, number] => (m === 12 ? [y + 1, 1] : [y, m + 1])

/** "15 Oct" */
export function dayMonth(day: string): string {
  const [, m, d] = parts(day)
  return `${d} ${MONTH_SHORT[m - 1]}`
}
/** "Wed 15 Oct" */
export function weekdayDayMonth(day: string): string {
  const [y, m, d] = parts(day)
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MONTH_SHORT[m - 1]}`
}
/** "06 Oct 2026" */
export function longDate(day: string): string {
  const [y, m, d] = parts(day)
  return `${String(d).padStart(2, '0')} ${MONTH_SHORT[m - 1]} ${y}`
}
/** "1–14 Oct", or "28 Sep – 3 Oct" across months. */
export function rangeLabel(from: string, to: string): string {
  const [fy, fm, fd] = parts(from)
  const [ty, tm, td] = parts(to)
  if (fy === ty && fm === tm) return fd === td ? `${fd} ${MONTH_SHORT[fm - 1]}` : `${fd}–${td} ${MONTH_SHORT[fm - 1]}`
  return `${dayMonth(from)}${fy === ty ? '' : ` ${fy}`} – ${dayMonth(to)}${fy === ty ? '' : ` ${ty}`}`
}
/** "1 to 14 October" — the default invoice description. */
export function describeRange(from: string, to: string): string {
  const [fy, fm, fd] = parts(from)
  const [ty, tm, td] = parts(to)
  if (fy === ty && fm === tm) return `${fd} to ${td} ${MONTHS_LONG[fm - 1]}`
  return `${fd} ${MONTHS_LONG[fm - 1]} to ${td} ${MONTHS_LONG[tm - 1]}`
}

/** The period an invoice dated `invoiceDate` (a 1st or a 15th) covers. */
export function cycleFor(invoiceDate: string): BillingCycle {
  const [y, m, d] = parts(invoiceDate)
  let from: string
  let to: string
  if (d === 15) {
    from = ymd(y, m, 1)
    to = ymd(y, m, 14)
  } else {
    const [py, pm] = prevMonth(y, m)
    from = ymd(py, pm, 15)
    to = ymd(py, pm, lastDay(py, pm))
  }
  const coverage = rangeLabel(from, to)
  return { invoiceDate, from, to, coverage, label: `${dayMonth(invoiceDate)} cycle · ${coverage}` }
}

/** The next invoice date on or after `today` (the 1st or the 15th). */
export function nextInvoiceDate(today: string): string {
  const [y, m, d] = parts(today)
  if (d === 1 || d === 15) return today
  if (d < 15) return ymd(y, m, 15)
  const [ny, nm] = nextMonth(y, m)
  return ymd(ny, nm, 1)
}

export function previousInvoiceDate(invoiceDate: string): string {
  const [y, m, d] = parts(invoiceDate)
  if (d === 15) return ymd(y, m, 1)
  const [py, pm] = prevMonth(y, m)
  return ymd(py, pm, 15)
}

/** The cycle the next invoice will cover, then the `count - 1` before it. */
export function billingPresets(today: string, count = 6): BillingCycle[] {
  const out: BillingCycle[] = []
  let inv = nextInvoiceDate(today)
  for (let i = 0; i < count; i++) {
    out.push(cycleFor(inv))
    inv = previousInvoiceDate(inv)
  }
  return out
}

