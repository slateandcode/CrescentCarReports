import { createClient } from '@/lib/supabase/server'
import { assertRead, fetchAll, isMissingSchema } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { groupSameCar } from '@/lib/same-car'
import { dubaiDay, isDay, periodLabel, type AlphaInvoiceStatus } from '@/components/alpha/billing'
import type { InvoiceDoc } from '@/components/alpha/InvoiceDocument'
import { B2B_LOCATIONS, isCarType, listPrice, locationOf, type CarType, type PriceBook } from '@/lib/b2b-prices'
import { LEGAL_TEXT_FROM } from '@/lib/report-legal'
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
  inspection_location?: string | null
  package_type?: string | null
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
  /** Migration 056: the line's own copy. Null on older lines, which read the report. */
  vehicle?: string | null
  location?: string | null
  car_type?: string | null
}

/** What the B2B page holds for one inspection until it is invoiced (migration 056). */
interface InspectionDetails {
  report_id: string
  vehicle: string | null
  location: string | null
  car_type: string | null
  price_aed: number | null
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
  /** One of B2B_LOCATIONS; null when the report names none (pick it on the page). */
  location: string | null
  carType: CarType
  /** A price typed for this inspection alone. */
  ownPrice: number | null
  /** Its invoice line's price, else its own, else the client's list; null when none is set. */
  price: number | null
  /** What it counts as in revenue: `price`, or the account's default until one is set. */
  amount: number
}

export interface AlphaInvoice extends AlphaInvoiceRow {
  jobs: number
}

export interface AlphaInvoiceLine {
  reportId: string
  reference: string
  date: string
  vehicle: string
  location: string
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

const REPORT_COLUMNS = 'id, report_reference, vin, plate_number, inspection_date, completed_at, vehicle_year, vehicle_make, vehicle_model, inspection_location, package_type'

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
        inspection_location: r.inspection_location,
        package_type: r.package_type,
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
  const run = (cols: string) =>
    fetchAll<AlphaItemRow>((from, to) => {
      let q = supabase.from('alpha_invoice_items').select(cols).order('id')
      if (invoiceId) q = q.eq('invoice_id', invoiceId)
      return q.range(from, to) as unknown as PromiseLike<{ data: AlphaItemRow[] | null; error: { message: string } | null }>
    })
  const base = 'id, invoice_id, report_id, amount_aed'
  let { data, error } = await run(`${base}, vehicle, location, car_type`)
  // The line's own car, location and type arrive with migration 056.
  if (error && isMissingSchema(error)) ({ data, error } = await run(base))
  // A partial read would resurface invoiced jobs as uninvoiced — fail instead (missing table = none yet).
  if (error && !isMissingSchema(error)) throw new Error(`Alpha invoice lines: ${error.message}`)
  return data.map((i) => ({ ...i, amount_aed: Number(i.amount_aed) }))
}

/** Each account's price list. A regular car starts at the account's rate; a supercar's price has to be typed. */
async function readPriceBooks(): Promise<Record<B2BAccountId, PriceBook>> {
  const books = Object.fromEntries(
    B2B_IDS.map((a) => [a, Object.fromEntries(B2B_LOCATIONS.map((l) => [l, { regular: B2B_ACCOUNTS[a].rate, super: null }]))]),
  ) as Record<B2BAccountId, PriceBook>
  if (IS_DEMO) return books
  const supabase = await createClient()
  const { data, error } = await supabase.from('b2b_prices').select('account, location, car_type, price_aed')
  // Before migration 056 there are no lists: every inspection is at the account's rate.
  if (error && !isMissingSchema(error)) throw new Error(`B2B prices: ${error.message}`)
  for (const r of (data as { account: string; location: string; car_type: string; price_aed: number | string }[] | null) ?? []) {
    if (isB2B(r.account) && isCarType(r.car_type) && books[r.account][r.location]) books[r.account][r.location][r.car_type] = Number(r.price_aed)
  }
  return books
}

async function readDetails(): Promise<Map<string, InspectionDetails>> {
  if (IS_DEMO) return new Map()
  const supabase = await createClient()
  const { data, error } = await fetchAll<InspectionDetails>(
    (from, to) =>
      supabase.from('b2b_inspections').select('report_id, vehicle, location, car_type, price_aed').order('report_id').range(from, to) as unknown as PromiseLike<{
        data: InspectionDetails[] | null
        error: { message: string } | null
      }>,
  )
  if (error && !isMissingSchema(error)) throw new Error(`B2B inspections: ${error.message}`)
  return new Map(data.map((d) => [d.report_id, d]))
}

// ── Jobs ───────────────────────────────────────────────────────────────────

/** "Lexus LX570 2022", as on the client's invoice. */
export const vehicleOf = (r: Pick<AlphaReportRow, 'vehicle_year' | 'vehicle_make' | 'vehicle_model'>) =>
  [r.vehicle_make, r.vehicle_model, r.vehicle_year].map((s) => (s ?? '').trim()).filter(Boolean).join(' ') || '–'

const jobDate = (r: AlphaReportRow) => (r.inspection_date && isDay(r.inspection_date) ? r.inspection_date : dubaiDay(new Date(r.completed_at ?? Date.now())))

interface JobContext {
  items: AlphaItemRow[]
  books: Record<B2BAccountId, PriceBook>
  details: Map<string, InspectionDetails>
}

const readContext = async (): Promise<JobContext> => {
  const [items, books, details] = await Promise.all([readItems(), readPriceBooks(), readDetails()])
  return { items, books, details }
}

/** Collapse duplicate reports of the same car (lib/same-car.ts) to one billable job each. */
function toJobs(account: B2BAccountId, rows: AlphaReportRow[], { items, books, details }: JobContext, viewable: Set<string>): AlphaJob[] {
  const lineOf = new Map(items.map((i) => [i.report_id, i]))
  const groups = groupSameCar(rows, (r) => ({ vin: r.vin, plate: r.plate_number, date: jobDate(r) }))
  const jobs: AlphaJob[] = []
  for (const group of groups) {
    group.sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''))
    const billable = group.find((r) => lineOf.has(r.id)) ?? group[0]
    const line = lineOf.get(billable.id)
    // Typed before a second report of the same car came in: still this job's.
    const d = details.get(billable.id) ?? group.map((r) => details.get(r.id)).find((x) => x !== undefined)
    const own = line ? { ...line, price_aed: null } : d
    const type = own?.car_type ?? null
    const location = own?.location ?? locationOf(billable.inspection_location)
    const carType: CarType = isCarType(type) ? type : billable.package_type === 'supercar' ? 'super' : 'regular'
    const ownPrice = own?.price_aed == null ? null : Number(own.price_aed)
    const price = line ? line.amount_aed : (ownPrice ?? listPrice(books[account], location, carType))
    jobs.push({
      account,
      reportId: billable.id,
      reference: billable.report_reference,
      date: jobDate(billable),
      vehicle: own?.vehicle || vehicleOf(billable),
      vin: billable.vin,
      invoiceId: line?.invoice_id ?? null,
      duplicates: group.length - 1,
      reportIds: group.map((r) => r.id),
      href: viewable.has(billable.id) ? `/reports/${billable.id}/preview` : null,
      location,
      carType,
      ownPrice,
      price,
      amount: price ?? B2B_ACCOUNTS[account].rate,
    })
  }
  return jobs.sort((a, b) => b.date.localeCompare(a.date) || b.reference.localeCompare(a.reference))
}

/** Every billable job of one B2B account (Alpha by default), newest first. */
export async function getAlphaJobs(account: B2BAccountId = 'alpha'): Promise<AlphaJob[]> {
  const [{ rows, viewable }, ctx] = await Promise.all([readAlphaReports(account), readContext()])
  return toJobs(account, rows, ctx, viewable)
}

/** Every billable job of every B2B account, newest first — for Home, P&L and the revenue lines. */
export async function getB2BJobs(): Promise<AlphaJob[]> {
  const [ctx, ...reads] = await Promise.all([readContext(), ...B2B_IDS.map((a) => readAlphaReports(a))])
  return B2B_IDS.flatMap((a, k) => toJobs(a, reads[k].rows, ctx, reads[k].viewable)).sort(
    (a, b) => b.date.localeCompare(a.date) || b.reference.localeCompare(a.reference),
  )
}

/** The B2B price of every report, by report id, and each account's price list (for the Jobs page). */
export async function getB2BPrices(): Promise<{ byReport: Map<string, number>; bookingPrice: (account: B2BAccountId, address: string | null) => number }> {
  const [jobs, books] = await Promise.all([getB2BJobs(), readPriceBooks()])
  return {
    byReport: new Map(jobs.flatMap((j) => j.reportIds.map((id) => [id, j.amount] as const))),
    bookingPrice: (account, address) => listPrice(books[account], locationOf(address), 'regular') ?? B2B_ACCOUNTS[account].rate,
  }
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

/** Every B2B batch invoice, all accounts (customer invoices left out), newest first. */
export async function getB2BInvoices(): Promise<AlphaInvoiceRow[]> {
  return (await readInvoices()).filter((i) => !isCustomerInvoice(i))
}

export interface B2BAccountPage {
  book: PriceBook
  /** Every billable inspection of the account, newest first. */
  jobs: AlphaJob[]
  /** The account's batches, newest first. */
  invoices: AlphaInvoiceRow[]
  /** Single reports billed to their own customer (migration 039): the default tab only. */
  customerInvoices: AlphaInvoiceRow[]
  numberOf: Record<string, string>
}

export async function getB2BAccountPage(account: B2BAccountId): Promise<B2BAccountPage> {
  const [{ rows, viewable }, ctx, invoices] = await Promise.all([readAlphaReports(account), readContext(), readInvoices()])
  return {
    book: ctx.books[account],
    jobs: toJobs(account, rows, ctx, viewable),
    invoices: invoices.filter((i) => accountOfInvoice(i) === account),
    customerInvoices: account === 'alpha' ? invoices.filter(isCustomerInvoice) : [],
    numberOf: Object.fromEntries(invoices.map((i) => [i.id, i.invoice_number])),
  }
}

/** The number the next invoice takes. */
export const getNextInvoiceNumber = async () => nextInvoiceNumber(await readInvoices(), dubaiDay())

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
        vehicle: i.vehicle || (r ? vehicleOf(r) : '–'),
        location: i.location || (r ? (locationOf(r.inspection_location) ?? r.inspection_location?.trim()) : '') || '–',
        amount: i.amount_aed,
      }
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference))
  return { invoice: { ...invoice, jobs: items.length }, lines }
}

/** The printed sheet of one invoice. Batches issued from the new terms on end with the summary page; older ones stay as they were. */
export async function getInvoiceDoc(id: string): Promise<{ invoice: AlphaInvoice; doc: InvoiceDoc } | null> {
  const d = await getAlphaInvoice(id)
  if (!d) return null
  const { invoice: i, lines } = d
  return {
    invoice: i,
    doc: {
      number: i.invoice_number,
      issued: i.issued_on,
      customer: i.customer_name,
      contact: i.customer_phone ? [i.customer_phone] : undefined,
      description: i.description ?? undefined,
      periodLabel: periodLabel(i.period_from, i.period_to),
      lines: lines.map((l) => ({ date: l.date || null, ref: l.reference, car: l.vehicle, loc: l.location, price: l.amount })),
      terms: !isCustomerInvoice(i) && Date.parse(i.created_at) >= Date.parse(LEGAL_TEXT_FROM),
    },
  }
}

type ReportWithPackage = AlphaReportRow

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
    const { data, error } = await supabase.from('inspection_reports').select(REPORT_COLUMNS).in('id', ids.slice(k, k + 150))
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

const CUSTOMER_COLUMNS = `${REPORT_COLUMNS}, customer_name, customer_phone, report_brand, status`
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
    inspection_location: r.inspection_location,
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
