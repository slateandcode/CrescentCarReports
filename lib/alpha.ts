import { createClient } from '@/lib/supabase/server'
import { assertRead, fetchAll, isMissingSchema } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { groupSameCar } from '@/lib/same-car'
import { ALPHA_CUSTOMER_NAME, MONTH_SHORT, billingPresets, dubaiDay, isDay, type AlphaInvoiceStatus, type BillingCycle } from '@/components/alpha/billing'
import { B2B_ACCOUNTS, B2B_IDS, isB2B, type B2BAccountId } from '@/lib/b2b-accounts'

export * from '@/components/alpha/billing'
export * from '@/lib/b2b-accounts'

/**
 * Business → Alpha server data: B2B invoicing for Alpha Worldwide. Admin-only
 * (RLS on both tables; pages call requireAdmin). Spec: EXPANSION_PLAN.md →
 * "Business → Alpha: designed in Figma"; schema: migration 027.
 *
 * An Alpha job is a COMPLETED inspection_report with report_brand = 'alpha'.
 * Training runs and second inspectors produce several reports for one car, so
 * reports of the same car are grouped (lib/same-car.ts: same VIN, else plate,
 * within 2 days) and only ONE report per group is billable (the most recently
 * completed one, unless a sibling is already on an invoice — then the group
 * counts as invoiced). Reports with neither VIN nor plate are never grouped.
 *
 * Billing cycle: an invoice dated the 1st covers the 15th → end of the previous
 * month; one dated the 15th covers the 1st → 14th of the same month.
 *
 * Customer invoices (migration 039, kind 'customer'): the client's "Manual
 * report / inspection" option — ONE completed, non-Alpha customer report billed
 * to its own customer at its price. They share the invoice table, numbering and
 * the one-invoice-per-report lock (alpha_invoice_items.report_id is UNIQUE), but
 * are left out of the Alpha figures. Before 039 is applied the option is hidden.
 *
 * Every B2B account (lib/b2b-accounts.ts — Alpha, Cash & Cars) runs through
 * this same module: its jobs are its brand's reports and its batches carry its
 * id as the invoice `kind`. The functions take the account and default to
 * Alpha. LIVE: a Cash & Cars batch needs the kind check and
 * create_alpha_invoice widened (BACKEND_CONNECTION_PLAN.md) — until then the
 * create action refuses it; preview mode has it all.
 */

/**
 * Price per Alpha inspection, in AED. ASSUMPTION — the client mockup lists
 * Alpha at AED 399, but its sample invoices range 249–399 (EXPANSION_PLAN open
 * question 4, "Alpha pricing"). Confirm with the client; each invoice stores
 * its own rate, so changing this only affects new invoices and the uninvoiced
 * estimates.
 */
export const ALPHA_DEFAULT_RATE = B2B_ACCOUNTS.alpha.rate
export const ALPHA_CUSTOMER = ALPHA_CUSTOMER_NAME

export const ALPHA_STATUSES: AlphaInvoiceStatus[] = ['draft', 'sent', 'paid']

/** The inspection_reports columns this module reads. */
export interface AlphaReportRow {
  id: string
  report_reference: string
  vin: string | null
  plate_number?: string | null
  inspection_date: string | null
  completed_at: string | null
  vehicle_year: string | null
  vehicle_make: string
  vehicle_model: string
}

/** A B2B account's batch ('alpha', 'cashandcars'), or one customer report ('customer', 039). */
export type InvoiceKind = B2BAccountId | 'customer'

export interface AlphaInvoiceRow {
  id: string
  invoice_number: string
  customer_name: string
  /** Migration 039; absent before it (= 'alpha'). */
  kind?: InvoiceKind | null
  /** Migration 039: the customer's phone on a customer invoice. */
  customer_phone?: string | null
  period_from: string
  period_to: string
  issued_on: string
  status: AlphaInvoiceStatus
  description: string | null
  rate_aed: number
  total_aed: number
  paid_at: string | null
  created_by: string | null
  created_at: string
}

export interface AlphaItemRow {
  id: string
  invoice_id: string
  report_id: string
  amount_aed: number
}

/** One billable B2B inspection (a VIN + date group collapsed to one report). */
export interface AlphaJob {
  /** Whose job: the report brand. */
  account: B2BAccountId
  reportId: string
  reference: string
  /** YYYY-MM-DD — inspection date, else the Dubai day it was completed. */
  date: string
  vehicle: string
  vin: string | null
  /** Invoice this job is billed on, or null when uninvoiced. */
  invoiceId: string | null
  /** Extra (training) reports collapsed into this job. */
  duplicates: number
  /** Every report in the group (billable + duplicates). */
  reportIds: string[]
  /** Report preview link, or null when the report isn't viewable (demo seed). */
  href: string | null
}

export interface AlphaInvoice extends AlphaInvoiceRow {
  jobs: number
}

export interface AlphaInvoiceLine {
  reportId: string
  reference: string
  date: string
  vehicle: string
  amount: number
}

export const isCustomerInvoice = (i: Pick<AlphaInvoiceRow, 'kind'>) => i.kind === 'customer'
/** The account a batch invoice bills (a missing kind predates 039 = Alpha); null for a customer invoice. */
export const accountOfInvoice = (i: Pick<AlphaInvoiceRow, 'kind'>): B2BAccountId | null => (i.kind === 'customer' ? null : isB2B(i.kind) ? i.kind : 'alpha')

/** A completed customer report that can go on a customer invoice. */
export interface CustomerJob {
  reportId: string
  reference: string
  /** YYYY-MM-DD — inspection date, else the Dubai day it was completed. */
  date: string
  vehicle: string
  customerName: string | null
  customerPhone: string | null
  /** AED: what the booking charged / is billed at; null when the report has no booking (enter it). */
  price: number | null
  hasBooking: boolean
}

/** Why a report can (or can't) be invoiced on its own ('alpha' = any B2B account's work). */
export type CustomerJobState = 'ready' | 'invoiced' | 'alpha' | 'unpaid' | 'incomplete' | 'training' | 'missing' | 'unsupported'

export interface CustomerFocus {
  reportId: string
  reference: string | null
  state: CustomerJobState
  /** The invoice it is already on ('invoiced'). */
  invoiceNumber?: string | null
}

export interface CustomerInvoicing {
  /** Migration 039 applied (always true in preview mode). */
  supported: boolean
  /** Uninvoiced, invoiceable customer reports, newest first. */
  jobs: CustomerJob[]
  /** The ?report= the dialog was opened for, and whether it can be billed. */
  focus: CustomerFocus | null
}

// ── Raw reads ──────────────────────────────────────────────────────────────

const REPORT_COLUMNS = 'id, report_reference, vin, plate_number, inspection_date, completed_at, vehicle_year, vehicle_make, vehicle_model'

async function readAlphaReports(account: B2BAccountId = 'alpha'): Promise<{ rows: AlphaReportRow[]; viewable: Set<string> }> {
  if (IS_DEMO) {
    const [{ alphaDemoState }, { demoListReports }] = await Promise.all([import('./alpha-demo'), import('./demo')])
    // Real demo-store reports of the account (openable) plus any seeded extras (not openable).
    const live: AlphaReportRow[] = demoListReports()
      .filter((r) => r.status === 'completed' && r.report_brand === account)
      .map((r) => ({
        id: r.id,
        report_reference: r.report_reference,
        vin: r.vin,
        inspection_date: r.inspection_date,
        completed_at: r.completed_at,
        vehicle_year: r.vehicle_year,
        vehicle_make: r.vehicle_make,
        vehicle_model: r.vehicle_model,
      }))
    return { rows: [...(account === 'alpha' ? alphaDemoState().reports : []), ...live], viewable: new Set(live.map((r) => r.id)) }
  }
  const supabase = await createClient()
  // Paged past PostgREST's 1000-row cap (a capped read would resurface invoiced jobs as uninvoiced).
  const { data: rows, error } = await fetchAll<AlphaReportRow>(
    (from, to) =>
      supabase
        .from('inspection_reports')
        .select(REPORT_COLUMNS)
        .eq('status', 'completed')
        .eq('report_brand', account)
        .order('completed_at', { ascending: false })
        .order('id')
        .range(from, to) as unknown as PromiseLike<{ data: AlphaReportRow[] | null; error: { message: string } | null }>,
  )
  // report_brand missing (022 not applied) = no B2B jobs; any other failure must not read as "no jobs".
  if (error && !isMissingSchema(error)) throw new Error(`${B2B_ACCOUNTS[account].name} reports: ${error.message}`)
  return { rows, viewable: new Set(rows.map((r) => r.id)) }
}

const toInvoiceRow = (r: AlphaInvoiceRow): AlphaInvoiceRow => ({ ...r, rate_aed: Number(r.rate_aed), total_aed: Number(r.total_aed) })

async function readInvoices(): Promise<AlphaInvoiceRow[]> {
  if (IS_DEMO) {
    const { alphaDemoState } = await import('./alpha-demo')
    return alphaDemoState().invoices.map(toInvoiceRow)
  }
  const supabase = await createClient()
  // Missing table (migration 027 not applied yet) → empty, so the page still renders; a real failure throws.
  const { data, error } = await supabase.from('alpha_invoices').select('*').order('issued_on', { ascending: false }).order('created_at', { ascending: false })
  if (error && !isMissingSchema(error)) throw new Error(`Alpha invoices: ${error.message}`)
  return ((data as AlphaInvoiceRow[]) ?? []).map(toInvoiceRow)
}

async function readItems(invoiceId?: string): Promise<AlphaItemRow[]> {
  if (IS_DEMO) {
    const { alphaDemoState } = await import('./alpha-demo')
    return alphaDemoState().items.filter((i) => !invoiceId || i.invoice_id === invoiceId)
  }
  const supabase = await createClient()
  const { data, error } = await fetchAll<AlphaItemRow>((from, to) => {
    let q = supabase.from('alpha_invoice_items').select('id, invoice_id, report_id, amount_aed').order('id')
    if (invoiceId) q = q.eq('invoice_id', invoiceId)
    return q.range(from, to) as unknown as PromiseLike<{ data: AlphaItemRow[] | null; error: { message: string } | null }>
  })
  // A partial read would resurface invoiced jobs as uninvoiced — fail instead (missing table = none yet).
  if (error && !isMissingSchema(error)) throw new Error(`Alpha invoice lines: ${error.message}`)
  return data.map((i) => ({ ...i, amount_aed: Number(i.amount_aed) }))
}

// ── Jobs ───────────────────────────────────────────────────────────────────

export const vehicleOf = (r: Pick<AlphaReportRow, 'vehicle_year' | 'vehicle_make' | 'vehicle_model'>) =>
  [r.vehicle_year, r.vehicle_make, r.vehicle_model].map((s) => (s ?? '').trim()).filter(Boolean).join(' ') || '–'

const jobDate = (r: AlphaReportRow) => (r.inspection_date && isDay(r.inspection_date) ? r.inspection_date : dubaiDay(new Date(r.completed_at ?? Date.now())))

/** Collapse duplicate reports of the same car (lib/same-car.ts) to one billable job each. */
function toJobs(account: B2BAccountId, rows: AlphaReportRow[], items: AlphaItemRow[], viewable: Set<string>): AlphaJob[] {
  const invoiceOf = new Map(items.map((i) => [i.report_id, i.invoice_id]))
  const groups = groupSameCar(rows, (r) => ({ vin: r.vin, plate: r.plate_number, date: jobDate(r) }))
  const jobs: AlphaJob[] = []
  for (const group of groups) {
    group.sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''))
    const billable = group.find((r) => invoiceOf.has(r.id)) ?? group[0]
    jobs.push({
      account,
      reportId: billable.id,
      reference: billable.report_reference,
      date: jobDate(billable),
      vehicle: vehicleOf(billable),
      vin: billable.vin,
      invoiceId: invoiceOf.get(billable.id) ?? null,
      duplicates: group.length - 1,
      reportIds: group.map((r) => r.id),
      href: viewable.has(billable.id) ? `/reports/${billable.id}/preview` : null,
    })
  }
  return jobs.sort((a, b) => b.date.localeCompare(a.date) || b.reference.localeCompare(a.reference))
}

/** Every billable job of one B2B account (Alpha by default), newest first. */
export async function getAlphaJobs(account: B2BAccountId = 'alpha'): Promise<AlphaJob[]> {
  const [{ rows, viewable }, items] = await Promise.all([readAlphaReports(account), readItems()])
  return toJobs(account, rows, items, viewable)
}

/** Every billable job of every B2B account, newest first — for Home, P&L and the revenue lines. */
export async function getB2BJobs(): Promise<AlphaJob[]> {
  const [items, ...reads] = await Promise.all([readItems(), ...B2B_IDS.map((a) => readAlphaReports(a))])
  return B2B_IDS.flatMap((a, k) => toJobs(a, reads[k].rows, items, reads[k].viewable)).sort(
    (a, b) => b.date.localeCompare(a.date) || b.reference.localeCompare(a.reference),
  )
}

/** What each invoiced report was billed at, AED, by report id (batch and customer invoices). */
export async function getInvoicedAmounts(): Promise<Map<string, number>> {
  return new Map((await readItems()).map((i) => [i.report_id, i.amount_aed]))
}

/** Next free INV-YYYY-NNN for the year of `today`. */
export function nextInvoiceNumber(invoices: Pick<AlphaInvoiceRow, 'invoice_number'>[], today: string): string {
  const year = today.slice(0, 4)
  let max = 0
  for (const i of invoices) {
    const m = /^INV-(\d{4})-(\d+)$/.exec(i.invoice_number.trim())
    if (m && m[1] === year) max = Math.max(max, Number(m[2]))
  }
  return `INV-${year}-${String(max + 1).padStart(3, '0')}`
}

export async function invoiceNumberTaken(invoiceNumber: string): Promise<boolean> {
  const n = invoiceNumber.trim().toLowerCase()
  return (await readInvoices()).some((i) => i.invoice_number.trim().toLowerCase() === n)
}

// ── Page views ─────────────────────────────────────────────────────────────

/** One B2B account's page. The `alpha…` names below mean "this account's" — they predate Cash & Cars. */
export interface AlphaOverview {
  account: B2BAccountId
  today: string
  nextCycle: BillingCycle
  /** The latest CLOSED cycle (its last day is before today) — what to invoice now; null before the first one. */
  readyCycle: BillingCycle | null
  /** Uninvoiced jobs up to the end of readyCycle (incl. any missed earlier cycles). */
  readyBatch: AlphaJob[]
  presets: BillingCycle[]
  monthLabel: string
  monthJobs: number
  /** Uninvoiced jobs inside the cycle the next invoice covers. */
  currentBatch: AlphaJob[]
  /** All uninvoiced jobs, newest first (current batch + overdue). */
  uninvoiced: AlphaJob[]
  /** Uninvoiced jobs dated before the current cycle — a missed invoice. */
  overdue: number
  /** This account's batches plus the customer invoices (made from this page too), newest first (the history). */
  invoices: AlphaInvoice[]
  /** This account's batches issued (customer invoices excluded). */
  alphaIssued: number
  /** This account's latest batch. */
  recentAlpha: AlphaInvoice | null
  /** Customer invoices issued (migration 039). */
  customerInvoices: number
  jobsAllTime: number
  billableAllTime: number
  /** Alpha batches only (as the client's tiles). */
  outstanding: number
  paid: number
  nextNumber: string
  rate: number
  /** Every unpaid invoice by age (receivables aging) — customer invoices included. */
  aging: AgingBucket[]
}

export interface AgingBucket {
  key: 'draft' | '0-30' | '31-60' | '61-90' | '90+'
  label: string
  count: number
  total: number
}

/**
 * Receivables aging: SENT, unpaid invoices bucketed by days since issued_on
 * (the invoices carry no due date or payment terms yet), plus drafts — owed
 * but not billed to the customer — as their own bucket.
 */
export function agingOf(invoices: Pick<AlphaInvoiceRow, 'status' | 'issued_on' | 'total_aed'>[], today: string): AgingBucket[] {
  const buckets: AgingBucket[] = [
    { key: 'draft', label: 'Not sent yet', count: 0, total: 0 },
    { key: '0-30', label: '0–30 days', count: 0, total: 0 },
    { key: '31-60', label: '31–60 days', count: 0, total: 0 },
    { key: '61-90', label: '61–90 days', count: 0, total: 0 },
    { key: '90+', label: 'Over 90 days', count: 0, total: 0 },
  ]
  const dayNum = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000
  for (const i of invoices) {
    if (i.status === 'paid') continue
    const age = Math.max(0, Math.round(dayNum(today) - dayNum(i.issued_on)))
    const b = i.status === 'draft' ? buckets[0] : age <= 30 ? buckets[1] : age <= 60 ? buckets[2] : age <= 90 ? buckets[3] : buckets[4]
    b.count += 1
    b.total = Math.round((b.total + i.total_aed) * 100) / 100
  }
  return buckets
}

export async function getAlphaOverview(account: B2BAccountId = 'alpha'): Promise<AlphaOverview> {
  const [{ rows, viewable }, items, allInvoiceRows] = await Promise.all([readAlphaReports(account), readItems(), readInvoices()])
  const jobs = toJobs(account, rows, items, viewable)
  const rate = B2B_ACCOUNTS[account].rate
  // The other accounts' batches stay on their own page; invoice numbers are one sequence across all of them.
  const invoiceRows = allInvoiceRows.filter((i) => isCustomerInvoice(i) || accountOfInvoice(i) === account)
  const today = dubaiDay()
  const presets = billingPresets(today, 8)
  const nextCycle = presets[0]
  // Bill a cycle only once it has ended; the one still running is "in progress".
  const readyCycle = presets.find((p) => p.to < today) ?? null
  const month = today.slice(0, 7)

  const uninvoiced = jobs.filter((j) => !j.invoiceId)
  const currentBatch = uninvoiced.filter((j) => j.date >= nextCycle.from && j.date <= nextCycle.to)
  const readyBatch = readyCycle ? uninvoiced.filter((j) => j.date <= readyCycle.to) : []
  const jobsPer = new Map<string, number>()
  for (const i of items) jobsPer.set(i.invoice_id, (jobsPer.get(i.invoice_id) ?? 0) + 1)
  const invoices = invoiceRows.map((i) => ({ ...i, jobs: jobsPer.get(i.id) ?? 0 }))
  // The tiles and account summary are the account's own: customer invoices stay out (client: customer === 'Alpha Worldwide').
  const alphaInvoices = invoices.filter((i) => !isCustomerInvoice(i))
  const alphaIds = new Set(alphaInvoices.map((i) => i.id))
  const sumWhere = (f: (i: AlphaInvoice) => boolean) => alphaInvoices.filter(f).reduce((a, i) => a + i.total_aed, 0)

  return {
    account,
    today,
    nextCycle,
    readyCycle,
    readyBatch,
    presets,
    monthLabel: MONTH_SHORT[Number(month.slice(5, 7)) - 1],
    monthJobs: jobs.filter((j) => j.date.startsWith(month)).length,
    currentBatch,
    uninvoiced,
    // Missed: older than the cycle that is ready to bill now.
    overdue: readyCycle ? uninvoiced.filter((j) => j.date < readyCycle.from).length : 0,
    invoices,
    alphaIssued: alphaInvoices.length,
    recentAlpha: alphaInvoices[0] ?? null,
    customerInvoices: invoices.length - alphaInvoices.length,
    jobsAllTime: jobs.length,
    billableAllTime: items.filter((i) => alphaIds.has(i.invoice_id)).reduce((a, i) => a + i.amount_aed, 0) + uninvoiced.length * rate,
    outstanding: sumWhere((i) => i.status !== 'paid'),
    paid: sumWhere((i) => i.status === 'paid'),
    nextNumber: nextInvoiceNumber(allInvoiceRows, today),
    rate,
    aging: agingOf(invoiceRows, today),
  }
}

export async function getAlphaInvoice(id: string): Promise<{ invoice: AlphaInvoice; lines: AlphaInvoiceLine[] } | null> {
  let invoice: AlphaInvoiceRow | null
  if (IS_DEMO) {
    const { alphaDemoState } = await import('./alpha-demo')
    const row = alphaDemoState().invoices.find((i) => i.id === id)
    invoice = row ? toInvoiceRow(row) : null
  } else {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null
    const supabase = await createClient()
    const { data } = await supabase.from('alpha_invoices').select('*').eq('id', id).maybeSingle()
    invoice = data ? toInvoiceRow(data as AlphaInvoiceRow) : null
  }
  if (!invoice) return null

  const items = await readItems(id)
  const reports = await readReportsByIds(items.map((i) => i.report_id))
  const byId = new Map(reports.map((r) => [r.id, r]))
  const lines = items
    .map((i) => {
      const r = byId.get(i.report_id)
      return {
        reportId: i.report_id,
        reference: r?.report_reference ?? '–',
        date: r ? jobDate(r) : '',
        vehicle: r ? vehicleOf(r) : '–',
        amount: i.amount_aed,
      }
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference))
  return { invoice: { ...invoice, jobs: items.length }, lines }
}

type ReportWithPackage = AlphaReportRow & { package_type?: string | null }

/** Reports by id, any brand (an invoice's lines). */
async function readReportsByIds(ids: string[]): Promise<ReportWithPackage[]> {
  if (!ids.length) return []
  if (IS_DEMO) {
    const [{ rows }, live] = await Promise.all([readAlphaReports(), demoCustomerReports()])
    const want = new Set(ids)
    const out = new Map<string, ReportWithPackage>()
    for (const r of [...rows, ...live]) if (want.has(r.id) && !out.has(r.id)) out.set(r.id, r)
    return [...out.values()]
  }
  const supabase = await createClient()
  const out: ReportWithPackage[] = []
  // In chunks: one .in() with hundreds of ids makes a URL too long for the gateway.
  for (let k = 0; k < ids.length; k += 150) {
    const { data, error } = await supabase.from('inspection_reports').select(`${REPORT_COLUMNS}, package_type`).in('id', ids.slice(k, k + 150))
    assertRead('Invoice reports', error)
    out.push(...((data as ReportWithPackage[]) ?? []))
  }
  return out
}

// ── Customer invoices (migration 039) ──────────────────────────────────────

interface CustomerReportRow extends AlphaReportRow {
  customer_name: string | null
  customer_phone: string | null
  report_brand: string | null
  status: string
  package_type: string | null
  /** Migration 037; absent before it. */
  report_role?: string | null
}

interface ReportBookingRow {
  id: string
  report_id: string | null
  customer_name: string | null
  customer_phone: string | null
  total_price: number | string | null
  /** FILS — what an online payment charged after any promo. */
  amount_paid?: number | null
  payment_status: string
  payment_method?: string | null
  booking_status: string
  cash_collected_at?: string | null
  customer_source?: string | null
}

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

const CUSTOMER_COLUMNS = `${REPORT_COLUMNS}, customer_name, customer_phone, report_brand, status, package_type`
/** The dialog lists customer reports completed in the last this-many days (a ?report= link reaches older ones). */
const CUSTOMER_WINDOW_DAYS = 180
const UUID = /^[0-9a-f-]{36}$/i

const daysBefore = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString().slice(0, 10)
}

async function demoCustomerReports(): Promise<CustomerReportRow[]> {
  const { demoListReports } = await import('./demo')
  return demoListReports().map((r) => ({
    id: r.id,
    report_reference: r.report_reference,
    vin: r.vin,
    plate_number: r.plate_number,
    inspection_date: r.inspection_date,
    completed_at: r.completed_at,
    vehicle_year: r.vehicle_year,
    vehicle_make: r.vehicle_make,
    vehicle_model: r.vehicle_model,
    customer_name: r.customer_name,
    customer_phone: r.customer_phone,
    report_brand: r.report_brand,
    status: r.status,
    package_type: r.package_type,
    report_role: r.report_role ?? null,
  }))
}

/** Completed non-B2B reports completed since `since`, or the one report `id` (any state). */
async function readCustomerReports(opts: { id?: string; since?: string }): Promise<CustomerReportRow[]> {
  if (IS_DEMO) {
    const rows = await demoCustomerReports()
    if (opts.id) return rows.filter((r) => r.id === opts.id)
    return rows.filter((r) => r.status === 'completed' && !isB2B(r.report_brand) && (!opts.since || (r.completed_at ?? '') >= opts.since))
  }
  if (opts.id !== undefined && !UUID.test(opts.id)) return []
  const supabase = await createClient()
  const run = (cols: string) =>
    fetchAll<CustomerReportRow>((from, to) => {
      let q = supabase.from('inspection_reports').select(cols)
      if (opts.id) q = q.eq('id', opts.id)
      else {
        q = q.eq('status', 'completed').not('report_brand', 'in', `(${B2B_IDS.join(',')})`)
        if (opts.since) q = q.gte('completed_at', opts.since)
      }
      return q.order('id').range(from, to) as unknown as Page<CustomerReportRow>
    })
  // report_role (trainee shadow reports) arrives with migration 037.
  const withRole = await run(`${CUSTOMER_COLUMNS}, report_role`)
  if (!withRole.error) return withRole.data
  if (!isMissingSchema(withRole.error)) throw new Error(`Customer reports: ${withRole.error.message}`)
  const plain = await run(CUSTOMER_COLUMNS)
  if (plain.error) throw new Error(`Customer reports: ${plain.error.message}`)
  return plain.data
}

/** Bookings linked to a report (all of them, or one report's). */
async function readReportBookings(reportId?: string): Promise<ReportBookingRow[]> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    return demoBookingsState()
      .bookings.filter((b) => b.report_id && (!reportId || b.report_id === reportId))
      .map((b) => ({
        id: b.id,
        report_id: b.report_id,
        customer_name: b.customer_name,
        customer_phone: b.customer_phone,
        total_price: b.total_price,
        amount_paid: b.amount_paid ?? null,
        payment_status: b.payment_status,
        payment_method: b.payment_method ?? null,
        booking_status: b.booking_status,
        cash_collected_at: b.cash_collected_at ?? null,
        customer_source: b.customer_source ?? null,
      }))
  }
  if (reportId !== undefined && !UUID.test(reportId)) return []
  const supabase = await createClient()
  const base = 'id, report_id, customer_name, customer_phone, total_price, amount_paid, payment_status, booking_status'
  const run = (cols: string) =>
    fetchAll<ReportBookingRow>((from, to) => {
      const q = supabase.from('bookings').select(cols)
      return (reportId ? q.eq('report_id', reportId) : q.not('report_id', 'is', null)).order('id').range(from, to) as unknown as Page<ReportBookingRow>
    })
  // customer_source arrives with 033; payment_method / cash_collected_at with 024.
  for (const cols of [`${base}, payment_method, cash_collected_at, customer_source`, `${base}, payment_method, cash_collected_at`, base]) {
    const r = await run(cols)
    if (!r.error) return r.data
    if (!isMissingSchema(r.error)) throw new Error(`Bookings: ${r.error.message}`)
  }
  return []
}

/** Migration 039 applied: the invoice table has its kind / customer_phone columns (and the RPC with them). */
async function customerInvoicesSupported(): Promise<boolean> {
  if (IS_DEMO) return true
  const supabase = await createClient()
  const { error } = await supabase.from('alpha_invoices').select('kind, customer_phone').limit(1)
  return !error
}

/** The money is in, or the job is billed by invoice — the client's "Paid" (populateInvoiceSingles). */
function billableBooking(b: ReportBookingRow): boolean {
  if (b.booking_status === 'cancelled' || b.booking_status === 'pending_payment') return false
  if (b.payment_method === 'invoice') return true
  if (b.payment_method === 'cash') return !!b.cash_collected_at
  return b.payment_status === 'paid' || b.payment_status === 'manual'
}

/** What the booking charged (an online payment's amount after any promo), else its price. */
function bookingPrice(b: ReportBookingRow): number | null {
  const paid = Number(b.amount_paid ?? 0)
  const v = b.payment_method !== 'deposit' && b.payment_status === 'paid' && paid > 0 ? paid / 100 : Number(b.total_price ?? 0)
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null
}

/**
 * Can this report go on a customer invoice? Completed, a customer's (not Alpha,
 * not a trainee's shadow report), not on any invoice yet, and — when it has a
 * booking — that booking paid or billed by invoice. A report without a booking
 * qualifies too; its amount is entered on the invoice.
 */
function evaluate(r: CustomerReportRow | undefined, bookings: ReportBookingRow[], invoicedOn: string | null): { state: CustomerJobState; job: CustomerJob | null } {
  if (!r) return { state: 'missing', job: null }
  if (invoicedOn !== null) return { state: 'invoiced', job: null }
  if (isB2B(r.report_brand)) return { state: 'alpha', job: null }
  if (r.status !== 'completed') return { state: 'incomplete', job: null }
  if (r.report_role === 'training') return { state: 'training', job: null }
  const live = bookings.filter((b) => b.booking_status !== 'cancelled')
  // B2B-sourced work (Alpha, Cash & Cars) is billed in its account's batch.
  if (live.some((b) => isB2B(b.customer_source))) return { state: 'alpha', job: null }
  const booking = live.find(billableBooking) ?? null
  if (bookings.length > 0 && !booking) return { state: 'unpaid', job: null }
  return {
    state: 'ready',
    job: {
      reportId: r.id,
      reference: r.report_reference,
      date: jobDate(r),
      vehicle: vehicleOf(r),
      customerName: booking?.customer_name?.trim() || r.customer_name?.trim() || null,
      customerPhone: booking?.customer_phone?.trim() || r.customer_phone?.trim() || null,
      price: booking ? bookingPrice(booking) : null,
      hasBooking: booking !== null,
    },
  }
}

/** report id → the number of the invoice it's on ('' if that invoice can't be read). */
function invoicedMap(items: AlphaItemRow[], invoices: AlphaInvoiceRow[]): Map<string, string> {
  const numberOf = new Map(invoices.map((i) => [i.id, i.invoice_number]))
  return new Map(items.map((i) => [i.report_id, numberOf.get(i.invoice_id) ?? '']))
}

/**
 * The Generate dialog's "Individual / other customer" list: every customer
 * report from the last CUSTOMER_WINDOW_DAYS that can be invoiced on its own,
 * plus `focusId` (a report card's Invoice action) and whether it can be.
 */
export async function getCustomerInvoicing(focusId?: string | null): Promise<CustomerInvoicing> {
  if (!(await customerInvoicesSupported())) {
    return { supported: false, jobs: [], focus: focusId ? { reportId: focusId, reference: null, state: 'unsupported' } : null }
  }
  const [reports, bookings, items, invoices, focusRows] = await Promise.all([
    readCustomerReports({ since: daysBefore(dubaiDay(), CUSTOMER_WINDOW_DAYS) }),
    readReportBookings(),
    readItems(),
    readInvoices(),
    focusId ? readCustomerReports({ id: focusId }) : Promise.resolve([]),
  ])
  const invoicedOn = invoicedMap(items, invoices)
  const bookingsOf = new Map<string, ReportBookingRow[]>()
  for (const b of bookings) if (b.report_id) bookingsOf.set(b.report_id, [...(bookingsOf.get(b.report_id) ?? []), b])
  const jobs: CustomerJob[] = []
  for (const r of reports) {
    const { job } = evaluate(r, bookingsOf.get(r.id) ?? [], invoicedOn.get(r.id) ?? null)
    if (job) jobs.push(job)
  }
  let focus: CustomerFocus | null = null
  if (focusId) {
    const r = focusRows[0]
    const e = evaluate(r, bookingsOf.get(focusId) ?? [], invoicedOn.get(focusId) ?? null)
    if (e.job && !jobs.some((j) => j.reportId === focusId)) jobs.push(e.job)
    focus = { reportId: focusId, reference: r?.report_reference ?? null, state: e.state, invoiceNumber: invoicedOn.get(focusId) || null }
  }
  jobs.sort((a, b) => b.date.localeCompare(a.date) || b.reference.localeCompare(a.reference))
  return { supported: true, jobs, focus }
}

/** One report, checked live (the create action's re-check). */
export async function getCustomerJob(reportId: string): Promise<{ state: CustomerJobState; job: CustomerJob | null }> {
  if (!(await customerInvoicesSupported())) return { state: 'unsupported', job: null }
  const [rows, bookings, items, invoices] = await Promise.all([readCustomerReports({ id: reportId }), readReportBookings(reportId), readItems(), readInvoices()])
  return evaluate(rows[0], bookings, invoicedMap(items, invoices).get(reportId) ?? null)
}

/**
 * Every line of every customer invoice, dated by its report's inspection —
 * for the P&L, which counts the ones whose report has no booking as revenue.
 * Nothing extra is read until a customer invoice exists.
 */
export async function getCustomerInvoiceLines(): Promise<{ reportId: string; date: string; amount: number; packageType: string | null; paidAt: string | null }[]> {
  const invoices = (await readInvoices()).filter(isCustomerInvoice)
  if (!invoices.length) return []
  const invoiceOf = new Map(invoices.map((i) => [i.id, i]))
  const items = (await readItems()).filter((i) => invoiceOf.has(i.invoice_id))
  const byId = new Map((await readReportsByIds(items.map((i) => i.report_id))).map((r) => [r.id, r]))
  return items.map((i) => {
    const r = byId.get(i.report_id)
    return { reportId: i.report_id, date: r ? jobDate(r) : '', amount: i.amount_aed, packageType: r?.package_type ?? null, paidAt: invoiceOf.get(i.invoice_id)?.paid_at ?? null }
  })
}
