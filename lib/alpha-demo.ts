import type { AlphaInvoiceRow, AlphaItemRow, AlphaReportRow } from './alpha'
import { cycleFor, dubaiDay, nextInvoiceDate, previousInvoiceDate, rangeLabel } from '@/components/alpha/billing'
import { historyJobs, historyStore } from './history-demo'
import { B2B_ACCOUNTS, B2B_IDS, type B2BAccountId } from './b2b-accounts'

/**
 * Preview-mode (IS_DEMO) B2B data — Alpha and Cash & Cars, each billed on its
 * own. The jobs themselves are the history's B2B-brand reports (lib/history-demo.ts → lib/demo.ts — openable, and
 * counted as cars on Home); this store holds the invoices: every billing cycle
 * since the first job is invoiced and paid, except the cycle before the most
 * recently closed one (sent, awaiting payment) and the most recently closed one
 * (not invoiced yet — the page's current batch). Held on globalThis so the
 * server actions can mutate it during a dev session; resets on server restart.
 */

interface AlphaDemoState {
  /** Extra Alpha reports outside the demo report store (none: the history's are in it). */
  reports: AlphaReportRow[]
  invoices: AlphaInvoiceRow[]
  items: AlphaItemRow[]
}

function addDays(day: string, n: number) {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

function seed(): AlphaDemoState {
  const today = dubaiDay()
  const b2b = historyJobs().filter((j) => j.alpha)
  const invoices: AlphaInvoiceRow[] = []
  const items: AlphaItemRow[] = []
  if (!b2b.length) return { reports: [], invoices, items }

  // Per account: the most recently closed cycle stays uninvoiced; the one before it is sent; older ones are paid.
  const closed = previousInvoiceDate(nextInvoiceDate(today))
  const sent = previousInvoiceDate(closed)
  const batches: { account: B2BAccountId; cycle: ReturnType<typeof cycleFor>; billable: typeof b2b }[] = []
  for (const account of B2B_IDS) {
    const jobs = b2b.filter((j) => j.account === account)
    const first = jobs[0]?.date
    if (!first) continue
    for (let d = sent; ; d = previousInvoiceDate(d)) {
      const cycle = cycleFor(d)
      if (cycle.to < first) break
      const billable = jobs.filter((j) => j.date >= cycle.from && j.date <= cycle.to)
      if (billable.length) batches.push({ account, cycle, billable })
    }
  }
  // One invoice-number sequence across the accounts, in issue order (Alpha first on a shared day).
  batches.sort((a, b) => a.cycle.invoiceDate.localeCompare(b.cycle.invoiceDate) || B2B_IDS.indexOf(a.account) - B2B_IDS.indexOf(b.account))
  const perYear = new Map<string, number>()
  for (const { account, cycle, billable } of batches) {
    const { name, customerName, rate } = B2B_ACCOUNTS[account]
    const status = cycle.invoiceDate === sent ? 'sent' : 'paid'
    const id = `demo-${account === 'alpha' ? 'ai' : 'cc'}-${cycle.invoiceDate}`
    const issued = cycle.invoiceDate
    const n = (perYear.get(issued.slice(0, 4)) ?? 0) + 1
    perYear.set(issued.slice(0, 4), n)
    invoices.push({
      id,
      invoice_number: `INV-${issued.slice(0, 4)}-${String(n).padStart(3, '0')}`,
      customer_name: customerName,
      kind: account,
      period_from: cycle.from,
      period_to: cycle.to,
      issued_on: issued,
      status,
      description: `${name} inspections — ${rangeLabel(cycle.from, cycle.to)}`,
      rate_aed: rate,
      total_aed: rate * billable.length,
      paid_at: status === 'paid' ? `${addDays(issued, 7 + (n % 5))}T11:00:00+04:00` : null,
      created_by: 'demo-inspector',
      created_at: `${issued}T09:00:00+04:00`,
    })
    for (const j of billable) items.push({ id: `${id}-${j.reportId}`, invoice_id: id, report_id: j.reportId, amount_aed: rate })
  }
  invoices.sort((a, b) => b.issued_on.localeCompare(a.issued_on) || b.invoice_number.localeCompare(a.invoice_number))
  return { reports: [], invoices, items }
}

export function alphaDemoState(): AlphaDemoState {
  return historyStore('__crescentAlphaDemoV515', seed)
}
