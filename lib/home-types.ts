/** What Home's pop-ups show (client + server safe). The server parts: lib/pnl.ts getHomeDetail, lib/owed.ts. */

/** A job's own costs, AED. */
export interface JobCosts {
  fuel: number
  commission: number
  cardFee: number
  /** Salik & parking: the half month's, shared by its cars. */
  extras: number
}
/** Costs that belong to no single job: the bar's share of them, AED. */
export interface SharedCosts {
  marketing: number
  /** Base pay and adjustments only: commission is a job cost. */
  salaries: number
  running: number
}

interface HomeLine {
  id: string
  ref: string
  customer: string
  car: string
  pkg: string
  area: string
  source: string
  inspector: string
  /** "Card link", "Cash", "Invoice"… */
  method: string
  b2b: boolean
  /** The inspection's day (YYYY-MM-DD); null on a B2B invoice paid whole. */
  date: string | null
  /** The day it was paid; null when it isn't yet. */
  paidOn: string | null
  amount: number
}
/** A job, on its inspection day: what it brought in and its own costs. */
export interface HomeJob extends HomeLine, JobCosts {
  date: string
  km: number
  /** Inspected (it has a completed report): what the shared costs are split over. */
  inspected: boolean
}
/** Money received, on the day it came in. */
export type HomePayment = HomeLine & { paidOn: string }

export interface HomeBar {
  revenue: number
  netProfit: number
  /** Cars inspected. */
  cars: number
  direct: JobCosts
  shared: SharedCosts
}
export interface HomeDetail {
  jobs: HomeJob[]
  payments: HomePayment[]
  /** By chart bar (its key); a bar with no money yet is missing. */
  bars: Record<string, HomeBar>
}

/** A cash job still with someone in the team. */
export interface TeamCash {
  id: string
  holder: string
  /** Who inspected it. */
  inspector: string
  customer: string
  car: string
  amount: number
  inspectedOn: string
  collectedOn: string
}

/** An unpaid (or recently paid) invoice to a business. */
export interface OwedInvoice {
  id: string
  account: 'alpha' | 'cashandcars'
  client: string
  number: string
  from: string
  to: string
  issued: string
  /** 14 days after it was issued. */
  due: string
  amount: number
  paidOn: string | null
  /** Days it was chased, oldest first. */
  chased: string[]
  /** When to follow up. */
  nextOn: string | null
}

/** One half month whose spend is missing: what the cost figures wait for. */
export interface MissingSpend {
  ym: string
  line: 'ads_1' | 'ads_2'
  ads: boolean
  alaan: boolean
}

// ── Owed by businesses ───────────────────────────────────────────────────────

const noon = (day: string) => Date.parse(`${day}T12:00:00Z`)
const between = (a: string, b: string) => Math.round((noon(b) - noon(a)) / 86_400_000)
/** "16 Dec" */
export const plainDay = (day: string) => new Date(noon(day)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const whole = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })
/** "AED 1,200" / "− AED 300". Halves round away from zero, as the charts do: −617.50 is −618 on the bar and here. */
export const money = (v: number) => {
  const n = Math.round(Math.abs(v))
  return (v < 0 && n > 0 ? '− AED ' : 'AED ') + whole.format(n)
}

/** A client's unpaid invoices whose 14 days are up. */
export const owedNow = (invoices: OwedInvoice[], account: string, today: string) => invoices.filter((i) => i.account === account && !i.paidOn && i.due <= today)
/** The payment just in: nothing else is due, and the last invoice that fell due (this half month) is paid. */
export function paidNow(invoices: OwedInvoice[], account: string, today: string): OwedInvoice | null {
  if (owedNow(invoices, account, today).length) return null
  return (
    invoices
      .filter((i) => i.account === account && i.paidOn && i.due <= today && between(i.due, today) <= 20)
      .sort((a, b) => b.issued.localeCompare(a.issued))[0] ?? null
  )
}
/** What the "payment received" step says. */
export function owedLines(invoices: OwedInvoice[], account: string, today: string): string[] {
  const due = owedNow(invoices, account, today)
  if (due.length) {
    const chase = due.filter((i) => i.nextOn && i.nextOn <= today).length
    const first = (xs: string[]) => [...xs].sort()[0]
    return [
      `${money(due.reduce((a, i) => a + i.amount, 0))} owed · for inspections ${plainDay(first(due.map((i) => i.from)))} to ${plainDay([...due.map((i) => i.to)].sort().at(-1)!)} · due ${plainDay(first(due.map((i) => i.due)))}`,
      ...(chase ? [`Follow up due — ${chase} ${chase === 1 ? 'invoice' : 'invoices'} not paid after you chased`] : []),
    ]
  }
  const paid = paidNow(invoices, account, today)
  return [paid ? `${money(paid.amount)} received · for inspections ${plainDay(paid.from)} to ${plainDay(paid.to)}` : 'Nothing due to chase']
}
export const daysOverdue = (i: OwedInvoice, today: string) => Math.max(0, between(i.due, today))
export const ageOf = (i: OwedInvoice, today: string) => between(i.issued, today)
