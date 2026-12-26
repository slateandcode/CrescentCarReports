import { createClient } from '@/lib/supabase/server'
import { assertRead, fetchAll } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { chartBuckets, getHomeOverview, parsePeriod, type HomeOverview, type Period } from '@/lib/overview'
import { cardPaidOf, getMarketingOverview, getSpend } from '@/lib/marketing'
import { cardFeeOf, type AdChannel } from '@/lib/marketing-types'
import { dubaiToday, getFixedCostLines, getOperatingCostTotals, getOperatingCostsByMonth, type FixedCostLine, type OperatingCostTotals } from '@/lib/operating-costs'
import { B2B_IDS, getB2BInvoices, getB2BJobs, getCustomerInvoiceLines, isB2B } from '@/lib/alpha'
import { getCashData, sumAmount } from '@/lib/cash'
import { getPayrollForecastBasis, getPayrollPartsByMonth, payrollPartsIn, type ForecastPerson, type PayParts } from '@/lib/payroll'
import { JOB_SOURCES, jobSourceOf, type JobRow, type JobSource } from '@/lib/jobs-types'
import { getBookedJobs, getJobs } from '@/lib/jobs'
import { getAlaanHalves } from '@/lib/alaan'
import { halfKey } from '@/lib/alaan-types'
import { lineOfDay } from '@/lib/marketing-halves'
import { B2B_ACCOUNTS } from '@/lib/b2b-accounts'
import type { HomeBar, HomeDetail, HomeJob, HomePayment, JobCosts } from '@/lib/home-types'
import { CATEGORIES, type CostCategory } from '@/components/operating-costs/categories'

/**
 * Business → Profit & Loss server data (route /pnl, admin only). Spec:
 * EXPANSION_PLAN.md → "P&L v2: a more visual direction" and "Business → P&L:
 * designed in Figma". Every source handles preview mode (IS_DEMO) itself.
 *
 * Revenue (by inspection date, Asia/Dubai, never later than today):
 *  - Bookings that aren't cancelled (or a pending payment hold) and whose money
 *    is in: payment_status 'paid' or 'manual', or payment_method 'invoice'
 *    (migration 024). Amount = total_price in AED — amount_paid is in FILS and
 *    is never summed here. Cash jobs still waiting to be collected are left
 *    out; they show as "Cash still to collect" instead. Alpha-sourced invoice
 *    bookings, and bookings whose report is an Alpha job, are skipped because
 *    the Alpha job below already counts them.
 *  - B2B jobs (lib/alpha.ts getB2BJobs — Alpha and Cash & Cars): one per
 *    billable inspection, at its invoice line's price when invoiced, else the
 *    price on the B2B page (migration 056); each account is its own revenue line.
 *  - Single customer invoices (migration 039) on a report WITHOUT a booking, at
 *    the invoiced amount — the invoice is that job's price. A report with a
 *    booking is already counted through the booking above.
 *  Other reports without a booking carry no price yet, so they add no revenue.
 *
 * Revenue is also grouped by where the customer came from (v329): Google,
 * TikTok, Meta, Referral, Other (direct, other, not recorded) and each B2B
 * account.
 *
 * Payment gateway fees (Dec 2026): 2.9% + AED 1 on the part of a job paid by
 * card (lib/marketing.ts cardPaidOf). A line of its own, never inside the cost
 * of an inspection. B2B pays by bank transfer: no fee.
 *
 * Costs: marketing (ad spend + agency / content fees, lib/marketing.ts) +
 * operating costs (lib/operating-costs.ts; its fuel line is the route-based
 * fuel allowance, lib/fuel.ts — counted once: the mockup's extra per-job km on
 * top of the legs is not copied) + payroll (lib/payroll.ts: gross pay of
 * everyone on payroll). A period with no payroll
 * data at all — before the first pay settings were entered, or migration 029
 * not applied — has payroll null ("–"): total costs are then the KNOWN lines
 * only ("excl. payroll") and net profit is "before payroll".
 *
 * A month whose operating costs or marketing is finalized (lib/month-close.ts)
 * is frozen at its month-end figures: getOperatingCostTotals / ByMonth and
 * getSpend hand back the close's snapshot for it, so the statement, Monthly
 * history and Home agree and stop moving — a quarter or year adds the frozen
 * months to the live rest. Reopening the month makes it live again.
 */

/** 'alpha' and 'cashandcars' are the B2B accounts (lib/b2b-accounts.ts), each its own line. */
export type MixKey = 'premium' | 'supercar' | 'standard' | 'alpha' | 'cashandcars' | 'other'

export const MIX_LABELS: Record<MixKey, string> = {
  premium: 'Premium',
  supercar: 'Supercar',
  standard: 'Standard',
  alpha: 'Alpha / B2B',
  cashandcars: 'Cash & Cars / B2B',
  other: 'Other',
}

/** Revenue by where the customer came from; Alpha and Cash & Cars are B2B. */
export type SourceKey = JobSource

export const SOURCE_LABELS: Record<SourceKey, string> = {
  google: 'Google',
  tiktok: 'TikTok',
  meta: 'Meta',
  referral: 'Referral',
  other: 'Other',
  alpha: 'Alpha',
  cashandcars: 'Cash & Cars',
}

/** Marketing by channel and cost type (client v329 statement). */
export type MarketingPart = 'googleAds' | 'googleAgency' | 'tiktokAds' | 'tiktokAgency' | 'metaAds' | 'metaAgency' | 'other'

export const MARKETING_PARTS: { key: MarketingPart; label: string }[] = [
  { key: 'googleAds', label: 'Google · ad spend' },
  { key: 'googleAgency', label: 'Google · agency fee' },
  { key: 'tiktokAds', label: 'TikTok · ad spend' },
  { key: 'tiktokAgency', label: 'TikTok · agency / content' },
  { key: 'metaAds', label: 'Meta · ad spend' },
  { key: 'metaAgency', label: 'Meta · agency / content' },
  { key: 'other', label: 'Other marketing' },
]

/** One line of the operating-costs group: company fuel, then each cost category. */
export interface OperatingPart {
  key: 'fuel' | CostCategory | 'vehicleTools' | 'overhead'
  label: string
  /** null = fuel not tracked yet. */
  amount: number | null
}

export interface PnlLines {
  revenue: number
  marketing: number
  /** Marketing split: ad spend vs agency / content fees. */
  marketingAds: number
  marketingAgency: number
  /** Marketing by channel × ad spend / agency fee; sums to `marketing`. */
  marketingParts: Record<MarketingPart, number>
  /** null when the period has no payroll data. Gross pay. */
  payroll: number | null
  /** The payroll line, part by part (base, commission, bonus / deductions). */
  payrollParts: PayParts | null
  /** What the payment gateway kept of the card payments. */
  paymentFees: number
  /** null until route km are recorded. */
  fuel: number | null
  vehicleTools: number
  /** Software, phone, insurance, admin and other operating costs. */
  overhead: number
  /** Operating costs we know: vehicle + tools + overhead (+ fuel once known). */
  operating: number
  /** Known cost lines only — excludes payroll while it is null. */
  totalCosts: number
  /** revenue − totalCosts (before payroll while payroll is null). */
  netProfit: number
  /** netProfit ÷ revenue; null without revenue. */
  margin: number | null
}

/** A source without ad spend (Referral, Other, B2B) in the base month. */
export interface SourceSeed {
  key: 'b2b' | 'referral' | 'other'
  label: string
  cars: number
  /** Average price; null without a car. */
  aov: number | null
  /** Fuel + commission per car. */
  costPerCar: number
}

/** An ad channel's base month, as Marketing counts it: new customers only. Gateway fees are left out of the cost. */
export interface ChannelBase {
  adSpend: number
  agencyFee: number
  otherCosts: number
  inquiries: number
  customers: number
  cars: number
  revenue: number
  inspectionCost: number
}

/** Everything the "What if" forecast starts from: the base month's real figures. */
export interface ForecastBase {
  /** null when Marketing's figures couldn't be read. */
  channels: Record<AdChannel, ChannelBase> | null
  sources: SourceSeed[]
  b2bClients: { key: string; label: string; cars: number; aov: number }[]
  /** Fuel, commission, Salik and parking. */
  inspectionCost: number
  /** Base salaries, bonuses and deductions. */
  salaries: number
  jobs: number
  /** Jobs and revenue that can be paid by card (everything but B2B). */
  cardable: { jobs: number; revenue: number }
  people: ForecastPerson[]
  avgCommission: number
  fixedLines: FixedCostLine[]
}

export interface Pnl {
  period: Period
  today: string
  lines: PnlLines
  /** The comparison period's lines; null for all time. */
  previous: PnlLines | null
  /** Net-profit change vs the previous period as a fraction; null when not comparable. */
  vsPrevious: number | null
  /** Cars inspected (deduped, same rule as Home). */
  cars: number
  /** Bookings + Alpha jobs that carry revenue. */
  pricedJobs: number
  perCar: {
    price: number | null
    cost: number | null
    kept: number | null
    marketing: number | null
    payroll: number | null
    fuel: number | null
    vehicleTools: number | null
    overhead: number | null
  }
  mix: { key: MixKey; label: string; jobs: number; revenue: number }[]
  /** Revenue by customer source (v329). */
  sources: { key: SourceKey; label: string; jobs: number; revenue: number }[]
  /** No paid booking and no Alpha job in the period. */
  revenueMissing: boolean
  /**
   * The period's operating costs line by line: company fuel, then each cost
   * category (lib/operating-costs.ts CATEGORIES). Falls back to the grouped
   * Vehicle / tools and Overhead lines when the categories can't be read.
   * Sums to `lines.operating`.
   */
  operatingParts: OperatingPart[]
  /** Cash jobs not collected yet (all of them, not just this period). */
  cashToCollect: number | null
  /** Ad spend ÷ paid-ad customers (Marketing's blended CAC). */
  blendedCac: number | null
  /** The month the What-if forecast is seeded from. */
  base: {
    label: string
    short: string
    isCurrentMonth: boolean
    lines: PnlLines
    forecast: ForecastBase
  }
}

export interface PnlMonth {
  /** YYYY-MM */
  month: string
  label: string
  short: string
  future: boolean
  hasData: boolean
  /** null for future months. */
  cars: number | null
  lines: PnlLines | null
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const round2 = (n: number) => Math.round(n * 100) / 100
const inRange = (d: string, start: string | null, end: string) => (start === null || d >= start) && d < end
const nextMonthStart = (ym: string) => {
  const y = Number(ym.slice(0, 4))
  const m = Number(ym.slice(5, 7))
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
}
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
const addYm = (ym: string, n: number) => {
  const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}

async function safe<T>(p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p
  } catch {
    return fallback
  }
}

/** Earliest of the starts (null = all time wins). */
const earliest = (starts: (string | null)[]) => (starts.includes(null) ? null : (starts as string[]).sort()[0])

// ── Revenue ──────────────────────────────────────────────────────────────────

interface RevenueJob {
  date: string
  amount: number
  pkg: MixKey
  source: SourceKey
  /** The gateway's fee on its card payment. */
  fee: number
  /** What it is: its booking, else the report it priced (a B2B car: every report on it). */
  bookingId: string | null
  reportIds: string[]
}

interface BookingRow {
  id: string
  inspection_date: string
  package_id: string | null
  total_price: number | string | null
  payment_status: string
  booking_status: string
  report_id: string | null
  /** FILS (1 AED = 100 fils) — what an online payment actually charged, after any promo. */
  amount_paid?: number | null
  payment_method?: string | null
  customer_source?: string | null
  cash_collected_at?: string | null
  /** Migration 033: a deposit job's deposit (AED) and when its balance was paid. */
  deposit_aed?: number | null
  balance_paid_at?: string | null
  balance_method?: string | null
  /** When the payment (a deposit job: its deposit) came in. */
  paid_at?: string | null
}

async function readBookings(): Promise<BookingRow[]> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    return demoBookingsState().bookings.map((b) => ({
      id: b.id,
      inspection_date: b.inspection_date,
      package_id: b.package_id,
      total_price: b.total_price,
      payment_status: b.payment_status,
      booking_status: b.booking_status,
      report_id: b.report_id,
      amount_paid: b.amount_paid ?? null,
      payment_method: b.payment_method ?? null,
      customer_source: b.customer_source ?? null,
      cash_collected_at: b.cash_collected_at ?? null,
      deposit_aed: b.deposit_aed ?? null,
      balance_paid_at: b.balance_paid_at ?? null,
      balance_method: b.balance_method ?? null,
      paid_at: b.paid_at ?? null,
    }))
  }
  const supabase = await createClient()
  const base = 'id, inspection_date, package_id, total_price, amount_paid, payment_status, booking_status, report_id, paid_at'
  const read = (cols: string) =>
    fetchAll<BookingRow>(
      (from, to) =>
        supabase.from('bookings').select(cols).neq('booking_status', 'cancelled').order('id').range(from, to) as unknown as PromiseLike<{
          data: BookingRow[] | null
          error: { message: string } | null
        }>,
    )
  const withDeposits = await read(`${base}, payment_method, customer_source, cash_collected_at, deposit_aed, balance_paid_at, balance_method`)
  if (!withDeposits.error) return withDeposits.data
  // Migration 033 not applied yet: no deposit columns.
  assertRead('Bookings', withDeposits.error)
  const full = await read(`${base}, payment_method, customer_source, cash_collected_at`)
  if (!full.error) return full.data
  // Migration 024 not applied yet: no payment_method / cash columns. Any other
  // failure throws — revenue must never silently read as AED 0.
  assertRead('Bookings', full.error)
  const plain = await read(base)
  assertRead('Bookings', plain.error)
  return plain.data
}

function bookingCounts(b: BookingRow, today: string, alphaReports: Set<string>): boolean {
  if (b.booking_status === 'cancelled' || b.booking_status === 'pending_payment') return false
  if (!b.inspection_date || b.inspection_date > today) return false
  const paid = b.payment_status === 'paid' || b.payment_status === 'manual' || b.payment_method === 'invoice'
  if (!paid) return false
  // Uncollected cash is "Cash still to collect", not revenue yet.
  if (b.payment_method === 'cash' && !b.cash_collected_at) return false
  // Alpha work is counted once, through its Alpha job (every Alpha inspection
  // has an Alpha-brand report): skip bookings tied to any Alpha report, and any
  // Alpha-sourced booking however it was paid.
  if (b.report_id && alphaReports.has(b.report_id)) return false
  if (isB2B(b.customer_source)) return false
  return true
}

/**
 * What the booking brought in, AED. An online payment's amount_paid (FILS) is
 * the real charge after a promo code; a deposit job (033) brings in its deposit
 * until the balance is paid, then its full price; otherwise the price on the
 * booking.
 */
function bookingAmount(b: BookingRow): number {
  if (b.payment_method === 'deposit') {
    if (b.balance_paid_at) return Number(b.total_price ?? 0)
    if (b.amount_paid != null && Number(b.amount_paid) > 0) return Number(b.amount_paid) / 100
    return Number(b.deposit_aed ?? b.total_price ?? 0)
  }
  if (b.payment_status === 'paid' && b.amount_paid != null && Number(b.amount_paid) > 0) return Number(b.amount_paid) / 100
  return Number(b.total_price ?? 0)
}

// B2B bookings never reach these two (bookingCounts skips them — their B2B job counts). An invoice-billed
// customer booking is the customer's: by its own source and package, not "Alpha" as before Cash & Cars
// and single customer invoices.
const bookingSource = (b: BookingRow): SourceKey => jobSourceOf(b.customer_source)

function bookingPackage(b: BookingRow): MixKey {
  if (isB2B(b.customer_source)) return b.customer_source
  if (b.package_id === 'premium' || b.package_id === 'comprehensive') return 'premium'
  if (b.package_id === 'supercar') return 'supercar'
  if (b.package_id === 'standard') return 'standard'
  return 'other'
}

/** Money received: what came in, on the Dubai day it came in. */
interface Receipt {
  date: string
  amount: number
  /** What was paid: a booking (a deposit job's two payments apart), a report's own invoice, or a B2B invoice whole. */
  of: { bookingId: string; part?: 'deposit' | 'balance' } | { reportId: string } | { invoiceId: string }
}

const DUBAI_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' })

/**
 * When a booking's money came in (Home's Revenue chart "by payment date";
 * Ronit, 2026-12-15: an inspection on the 15th paid on the 14th should show on
 * the 14th, as Stripe does). Same amounts as the revenue above, placed on:
 *  - card / bank transfer: the day it was paid (a job staff marked paid: the day they did);
 *  - cash: the day it was collected;
 *  - deposit: the deposit on its day, the balance on its own;
 *  - invoice: the day the invoice was marked paid — not counted until then.
 * A job paid before its inspection counts at once. Bookings from before paid_at
 * was recorded fall back to the inspection day.
 */
function bookingReceipts(b: BookingRow, alphaReports: Set<string>, invoicePaidAt: Map<string, string | null>): Receipt[] {
  if (b.booking_status === 'cancelled' || b.booking_status === 'pending_payment') return []
  if ((b.report_id && alphaReports.has(b.report_id)) || isB2B(b.customer_source)) return []
  const on = (at: string | null | undefined, amount: number, part?: 'deposit' | 'balance'): Receipt[] =>
    at && amount > 0 ? [{ date: DUBAI_DAY.format(new Date(at)), amount, of: { bookingId: b.id, ...(part ? { part } : {}) } }] : []
  if (b.payment_method === 'invoice') return on((b.report_id && invoicePaidAt.get(b.report_id)) || null, bookingAmount(b))
  if (b.payment_status !== 'paid' && b.payment_status !== 'manual') return []
  if (b.payment_method === 'cash') return on(b.cash_collected_at, bookingAmount(b))
  const amount = bookingAmount(b)
  const first = b.paid_at ?? (b.inspection_date ? `${b.inspection_date}T12:00:00+04:00` : null)
  if (b.payment_method === 'deposit' && b.balance_paid_at) {
    const deposit = Math.min(amount, Number(b.deposit_aed ?? 0))
    return [...on(first, deposit, 'deposit'), ...on(b.balance_paid_at, round2(amount - deposit), 'balance')]
  }
  return on(first, amount, b.payment_method === 'deposit' ? 'deposit' : undefined)
}

async function readRevenueJobs(today: string): Promise<RevenueJob[]> {
  return (await readRevenue(today)).jobs
}

/** The revenue jobs (by inspection date) and the money received (by payment date), from one read. */
async function readRevenue(today: string): Promise<{ jobs: RevenueJob[]; receipts: Receipt[] }> {
  // Core money reads: a failure throws to the error boundary (missing tables are handled inside).
  const [bookings, alphaJobs, batches, invoiced] = await Promise.all([
    readBookings(),
    getB2BJobs(),
    getB2BInvoices(),
    getCustomerInvoiceLines(),
  ])
  const alphaReports = new Set(alphaJobs.flatMap((j) => j.reportIds ?? [j.reportId]))
  const jobs: RevenueJob[] = []
  for (const b of bookings) {
    if (!bookingCounts(b, today, alphaReports)) continue
    const amount = bookingAmount(b)
    jobs.push({ date: b.inspection_date, amount, pkg: bookingPackage(b), source: bookingSource(b), fee: round2(cardFeeOf(cardPaidOf(b as Parameters<typeof cardPaidOf>[0], amount))), bookingId: b.id, reportIds: b.report_id ? [b.report_id] : [] })
  }
  for (const j of alphaJobs) {
    if (j.date > today) continue
    jobs.push({ date: j.date, amount: j.amount, pkg: j.account, source: j.account, fee: 0, bookingId: null, reportIds: j.reportIds ?? [j.reportId] })
  }
  // A customer invoice prices a report that has no booking; one with a booking is counted above.
  const booked = new Set(bookings.filter((b) => b.report_id && b.booking_status !== 'cancelled').map((b) => b.report_id!))
  for (const l of invoiced) {
    if (booked.has(l.reportId) || alphaReports.has(l.reportId) || !l.date || l.date > today) continue
    const pkg: MixKey = l.packageType === 'premium' || l.packageType === 'comprehensive' ? 'premium' : l.packageType === 'supercar' ? 'supercar' : l.packageType === 'standard' ? 'standard' : 'other'
    jobs.push({ date: l.date, amount: l.amount, pkg, source: 'other', fee: 0, bookingId: null, reportIds: [l.reportId] })
  }

  const invoicePaidAt = new Map(invoiced.map((l) => [l.reportId, l.paidAt]))
  const receipts = bookings.flatMap((b) => bookingReceipts(b, alphaReports, invoicePaidAt))
  // B2B batches, whole, on the day they were marked paid.
  for (const i of batches) {
    if (i.status === 'paid' && i.paid_at) receipts.push({ date: DUBAI_DAY.format(new Date(i.paid_at)), amount: Number(i.total_aed), of: { invoiceId: i.id } })
  }
  for (const l of invoiced) {
    if (l.paidAt && !booked.has(l.reportId) && !alphaReports.has(l.reportId)) receipts.push({ date: DUBAI_DAY.format(new Date(l.paidAt)), amount: l.amount, of: { reportId: l.reportId } })
  }
  return { jobs, receipts }
}

// ── Lines ────────────────────────────────────────────────────────────────────

function toLines({ revenue, fees }: { revenue: number; fees: number }, spend: SpendSplit, op: OperatingCostTotals, pay: PayParts | null): PnlLines {
  const vehicleTools = round2(op.vehicle + op.tools)
  const operating = round2(op.total)
  const marketing = round2(spend.ads + spend.agency)
  const payroll = pay ? pay.total : null
  const totalCosts = round2(marketing + operating + fees + (payroll ?? 0))
  const netProfit = round2(revenue - totalCosts)
  const marketingParts = Object.fromEntries(MARKETING_PARTS.map(({ key }) => [key, round2(spend.parts[key])])) as Record<MarketingPart, number>
  return {
    revenue: round2(revenue),
    marketing,
    marketingAds: round2(spend.ads),
    marketingAgency: round2(spend.agency),
    marketingParts,
    payroll,
    payrollParts: pay,
    paymentFees: fees,
    fuel: op.fuel,
    vehicleTools,
    overhead: round2(op.other),
    operating,
    totalCosts,
    netProfit,
    margin: revenue > 0 ? netProfit / revenue : null,
  }
}

const sumJobs = (jobs: RevenueJob[], start: string | null, end: string) => {
  const own = jobs.filter((j) => inRange(j.date, start, end))
  return { revenue: own.reduce((a, j) => a + j.amount, 0), fees: round2(own.reduce((a, j) => a + j.fee, 0)) }
}
interface SpendSplit {
  ads: number
  agency: number
  parts: Record<MarketingPart, number>
}
/**
 * Which statement line a charge lands on (client v329ProfitBreakdown): Google
 * ad spend and agency fee; TikTok / Meta ad spend, anything else of theirs as
 * agency / content; every other charge (Google creative, shared tools, …) is
 * "Other marketing".
 */
const partOf = (s: { channel?: string; kind: string }): MarketingPart => {
  const ad = s.kind === 'ads'
  if (s.channel === 'google') return ad ? 'googleAds' : s.kind === 'agency_fee' ? 'googleAgency' : 'other'
  if (s.channel === 'tiktok') return ad ? 'tiktokAds' : 'tiktokAgency'
  if (s.channel === 'meta') return ad ? 'metaAds' : 'metaAgency'
  return 'other'
}
/** Marketing in [start, end): ad spend vs agency / content fees, and by channel. */
const sumSpend = (spend: { charge_date: string; amount_aed: number; kind: string; channel?: string }[], start: string | null, end: string): SpendSplit => {
  const out: SpendSplit = { ads: 0, agency: 0, parts: { googleAds: 0, googleAgency: 0, tiktokAds: 0, tiktokAgency: 0, metaAds: 0, metaAgency: 0, other: 0 } }
  for (const s of spend) {
    if (!inRange(s.charge_date, start, end)) continue
    out[s.kind === 'ads' ? 'ads' : 'agency'] += s.amount_aed
    out.parts[partOf(s)] += s.amount_aed
  }
  return out
}

const EMPTY_OP: OperatingCostTotals = { fuel: null, vehicle: 0, tools: 0, other: 0, total: 0 }

// ── Operating costs by category ──────────────────────────────────────────────

/**
 * Each cost category's total, from the same totals the statement adds up
 * (getOperatingCostTotals' byCategory — a finalized month's frozen figures
 * included, lib/month-close.ts). Unknown categories fold into Other.
 */
function categoryTotals(op: OperatingCostTotals): Record<CostCategory, number> | null {
  if (!op.byCategory) return null
  const out = Object.fromEntries(CATEGORIES.map((c) => [c.key, 0])) as Record<CostCategory, number>
  for (const [k, v] of Object.entries(op.byCategory) as [CostCategory, number][]) out[k in out ? k : 'other'] += v
  for (const k of Object.keys(out) as CostCategory[]) out[k] = round2(out[k])
  return out
}

/** Company fuel + each category; the grouped lines when the categories don't add up to the totals. */
function operatingPartsOf(lines: PnlLines, op: OperatingCostTotals, cats: Record<CostCategory, number> | null): OperatingPart[] {
  const fuel: OperatingPart = { key: 'fuel', label: 'Company fuel (route allowance)', amount: lines.fuel }
  if (cats) {
    const sum = Object.values(cats).reduce((a, v) => a + v, 0)
    // Read separately from the totals: only trust it when it reconciles to the cent.
    if (Math.abs(sum - (op.vehicle + op.tools + op.other)) < 0.015) {
      return [fuel, ...CATEGORIES.map((c) => ({ key: c.key, label: c.key === 'other' ? 'Other costs' : c.label, amount: cats[c.key] }))]
    }
  }
  return [fuel, { key: 'vehicleTools', label: 'Vehicle / tools', amount: lines.vehicleTools }, { key: 'overhead', label: 'Overhead', amount: lines.overhead }]
}

/** `jobs`: the base month's. */
function forecastFrom(
  lines: PnlLines,
  op: OperatingCostTotals,
  jobs: RevenueJob[],
  channels: Awaited<ReturnType<typeof getMarketingOverview>>['channels'] | null,
  pay: Awaited<ReturnType<typeof getPayrollForecastBasis>>,
  fixedLines: FixedCostLine[],
): ForecastBase {
  const avgCommission = pay?.avgCommission ?? 0
  const costPerCar = round2((lines.fuel !== null && jobs.length ? lines.fuel / jobs.length : 0) + avgCommission)
  const totals = (own: RevenueJob[]) => ({ cars: own.length, aov: own.length ? round2(own.reduce((a, j) => a + j.amount, 0) / own.length) : null })
  const seed = (key: SourceSeed['key'], label: string, keys: SourceKey[]): SourceSeed => ({ key, label, ...totals(jobs.filter((j) => keys.includes(j.source))), costPerCar })
  const cardable = jobs.filter((j) => !isB2B(j.source))
  return {
    channels:
      channels &&
      (Object.fromEntries(
        Object.entries(channels).map(([k, m]): [string, ChannelBase] => [
          k,
          {
            adSpend: m.adSpend,
            agencyFee: m.agencyFee,
            otherCosts: m.otherCosts,
            inquiries: m.inquiries,
            customers: m.customers,
            cars: m.cars,
            revenue: m.revenue,
            inspectionCost: m.fuel + m.commission + m.salik,
          },
        ]),
      ) as Record<AdChannel, ChannelBase>),
    sources: [seed('b2b', 'B2B', B2B_IDS), seed('referral', 'Referral', ['referral']), seed('other', 'Other', ['other'])],
    b2bClients: B2B_IDS.flatMap((key) => {
      const t = totals(jobs.filter((j) => j.source === key))
      return t.cars ? [{ key, label: SOURCE_LABELS[key], cars: t.cars, aov: t.aov ?? 0 }] : []
    }),
    inspectionCost: round2((lines.fuel ?? 0) + (lines.payrollParts?.commission ?? 0) + (op.byCategory?.salik ?? 0) + (op.byCategory?.parking ?? 0)),
    salaries: round2((lines.payrollParts?.base ?? 0) + (lines.payrollParts?.adjustments ?? 0)),
    jobs: jobs.length,
    cardable: { jobs: cardable.length, revenue: round2(cardable.reduce((a, j) => a + j.amount, 0)) },
    people: pay?.people ?? [],
    avgCommission,
    fixedLines,
  }
}

// ── Public reads ─────────────────────────────────────────────────────────────

export async function getPnl(period: Period): Promise<Pnl> {
  const today = dubaiToday()
  const curMonth = today.slice(0, 7)
  // The what-if starts from a COMPLETE month: the month being viewed if it has
  // ended, otherwise last month (a week of October would seed a tiny forecast).
  const lastFull = addYm(curMonth, -1)
  const baseYmPick = period.kind === 'month' && period.start && period.start.slice(0, 7) < curMonth ? period.start.slice(0, 7) : lastFull
  const baseStart = `${baseYmPick}-01`
  const baseEnd = nextMonthStart(baseYmPick)
  const baseIsPeriod = period.kind === 'month' && period.start === baseStart
  const year = Number(period.anchor.slice(0, 4))

  const spendFrom = earliest([period.start, period.previous?.start ?? period.start, baseStart])
  const spendTo = [period.end, baseEnd].sort().reverse()[0]

  const cost = (d: { start: string | null; end: string }) => safe(getMarketingOverview({ ...d, previous: null, year }), null)
  const [jobs, spend, op, opPrev, opBase, home, cash, mkt, mktBase, pay, payBasis, fixedLines] = await Promise.all([
    readRevenueJobs(today),
    getSpend(spendFrom, spendTo),
    getOperatingCostTotals(period.start, period.end),
    period.previous ? getOperatingCostTotals(period.previous.start, period.previous.end) : Promise.resolve(null),
    baseIsPeriod ? Promise.resolve(null) : getOperatingCostTotals(baseStart, baseEnd),
    getHomeOverview(period),
    // Side figures only: if they fail, the P&L still renders with "–" for them.
    safe(getCashData().then((d) => sumAmount(d.toCollect)), null),
    cost(period),
    baseIsPeriod ? Promise.resolve(null) : cost({ start: baseStart, end: baseEnd }),
    getPayrollPartsByMonth(spendFrom?.slice(0, 7) ?? null, addYm(spendTo.slice(0, 7), -1)),
    // The forecast looks ahead, so it uses today's pay settings.
    safe(getPayrollForecastBasis(curMonth), null),
    safe(getFixedCostLines(baseStart, baseEnd), []),
  ])

  const periodJobs = jobs.filter((j) => inRange(j.date, period.start, period.end))
  const lines = toLines(sumJobs(jobs, period.start, period.end), sumSpend(spend, period.start, period.end), op, payrollPartsIn(pay, period.start, period.end))
  const previous =
    period.previous && opPrev
      ? toLines(
          sumJobs(jobs, period.previous.start, period.previous.end),
          sumSpend(spend, period.previous.start, period.previous.end),
          opPrev,
          payrollPartsIn(pay, period.previous.start, period.previous.end),
        )
      : null
  const prevNet = previous?.netProfit ?? null
  const vsPrevious = prevNet === null || prevNet === 0 ? null : (lines.netProfit - prevNet) / Math.abs(prevNet)

  const cars = home.carsInspected.value ?? 0
  // Per PAID job (the client's AOV basis), so price − cost = kept. Reports with no
  // booking carry no price and would drag the average down.
  const priced = periodJobs.length
  const per = (v: number | null) => (v === null || priced === 0 ? null : round2(v / priced))

  const mix = (Object.keys(MIX_LABELS) as MixKey[]).map((key) => {
    const js = periodJobs.filter((j) => j.pkg === key)
    return { key, label: MIX_LABELS[key], jobs: js.length, revenue: round2(js.reduce((a, j) => a + j.amount, 0)) }
    // Supercar is listed once there is one: the others are the everyday mix.
  }).filter((m) => m.key !== 'supercar' || m.jobs > 0)
  const sources = (Object.keys(SOURCE_LABELS) as SourceKey[]).map((key) => {
    const js = periodJobs.filter((j) => j.source === key)
    return { key, label: SOURCE_LABELS[key], jobs: js.length, revenue: round2(js.reduce((a, j) => a + j.amount, 0)) }
  })

  const baseLines = baseIsPeriod
    ? lines
    : toLines(sumJobs(jobs, baseStart, baseEnd), sumSpend(spend, baseStart, baseEnd), opBase ?? EMPTY_OP, payrollPartsIn(pay, baseStart, baseEnd))
  const baseYm = baseStart.slice(0, 7)

  return {
    period,
    today,
    lines,
    previous,
    vsPrevious,
    cars,
    pricedJobs: periodJobs.length,
    perCar: {
      price: per(lines.revenue),
      cost: per(lines.totalCosts),
      kept: per(lines.netProfit),
      marketing: per(lines.marketing),
      payroll: per(lines.payroll),
      fuel: per(lines.fuel),
      vehicleTools: per(lines.vehicleTools),
      overhead: per(lines.overhead),
    },
    mix,
    sources,
    revenueMissing: periodJobs.length === 0,
    operatingParts: operatingPartsOf(lines, op, categoryTotals(op)),
    cashToCollect: cash,
    blendedCac: mkt?.all.cac ?? null,
    base: {
      label: monthLabel(baseYm),
      short: MONTHS[Number(baseYm.slice(5, 7)) - 1],
      isCurrentMonth: baseYm === curMonth,
      lines: baseLines,
      forecast: forecastFrom(
        baseLines,
        baseIsPeriod ? op : (opBase ?? EMPTY_OP),
        jobs.filter((j) => inRange(j.date, baseStart, baseEnd)),
        (baseIsPeriod ? mkt : mktBase)?.channels ?? null,
        payBasis,
        fixedLines,
      ),
    },
  }
}

/** Jan–Dec of `year`. Future months come back with null lines (not actuals yet). */
export async function getPnlMonthly(year: number): Promise<PnlMonth[]> {
  const today = dubaiToday()
  const curMonth = today.slice(0, 7)
  const yearStart = `${year}-01-01`
  const yearEnd = `${year + 1}-01-01`
  const [jobs, spend, opByMonth, home, pay] = await Promise.all([
    readRevenueJobs(today),
    getSpend(yearStart, yearEnd),
    getOperatingCostsByMonth(year),
    // A year period's 12-month series is exactly Jan–Dec of that year: one report load.
    getHomeOverview(parsePeriod({ period: 'year', m: `${year}-12` }, `${year}-01`)),
    getPayrollPartsByMonth(`${year}-01`, `${year}-12`),
  ])
  const opOf = new Map(opByMonth.map((o) => [o.month, o.totals]))
  const carsOf = new Map(home.months.map((m) => [m.key, m.customerCars + m.alphaCars]))

  return Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`
    const short = MONTHS[i].slice(0, 3)
    const future = month > curMonth
    if (future) return { month, label: monthLabel(month), short, future, hasData: false, cars: null, lines: null }
    const start = `${month}-01`
    const end = nextMonthStart(month)
    const lines = toLines(sumJobs(jobs, start, end), sumSpend(spend, start, end), opOf.get(month) ?? EMPTY_OP, pay.get(month) ?? null)
    const cars = carsOf.get(month) ?? 0
    const hasData = cars > 0 || lines.revenue > 0 || lines.totalCosts > 0
    return { month, label: monthLabel(month), short, future, hasData, cars, lines }
  })
}

/** Picker floor: the first month with an inspection (falls back to now). */
export { getFirstActivityMonth as getFirstPnlMonth } from '@/lib/overview'

// ── Home (owner dashboard) money ─────────────────────────────────────────────

/**
 * Revenue / net profit for Home, on exactly the P&L rules above: the period and
 * its comparison period, plus the 12 months ending with the period (the trend
 * chart). A month with neither revenue nor costs — or one still in the future —
 * is null, so the chart shows a gap instead of a fake zero. Merge into the
 * overview with `withHomeMoney`. Lives here (not in lib/overview.ts) because
 * this module already imports the overview.
 */
export const getHomeMoney = async (period: Period) => (await homeWorld(period)).money

async function homeWorld(period: Period) {
  const today = dubaiToday()
  const curMonth = today.slice(0, 7)
  const last = addYm(period.end.slice(0, 7), -1)
  const months = Array.from({ length: 12 }, (_, i) => addYm(last, i - 11))
  // The charts follow the period (days / its months / years) — chartBuckets in lib/overview.ts.
  const buckets = chartBuckets(period, today)
  const years = [...new Set([...months, ...buckets.map((b) => b.start.slice(0, 7))].map((m) => Number(m.slice(0, 4))))]
  const windowStart = `${months[0]}-01`

  const payFrom = earliest([windowStart, period.start, period.previous?.start ?? windowStart])
  // A month's bars carry each day's own job costs, so they need its jobs.
  const byDay = buckets.length > 0 && buckets[0].key.length === 10
  const [{ jobs, receipts }, spend, op, opPrev, opYears, pay, monthJobs] = await Promise.all([
    readRevenue(today),
    getSpend(earliest([windowStart, period.start, period.previous?.start ?? windowStart]), [period.end, nextMonthStart(last)].sort().reverse()[0]),
    getOperatingCostTotals(period.start, period.end),
    period.previous ? getOperatingCostTotals(period.previous.start, period.previous.end) : Promise.resolve(null),
    Promise.all(years.map((y) => getOperatingCostsByMonth(y))),
    getPayrollPartsByMonth(payFrom?.slice(0, 7) ?? null, [addYm(period.end.slice(0, 7), -1), last].sort().reverse()[0]),
    byDay ? costedJobs(buckets[0].start, period.end) : [],
  ])
  const opOf = new Map(opYears.flat().map((o) => [o.month, o.totals]))
  const linesFor = (start: string | null, end: string, o: OperatingCostTotals) =>
    toLines(sumJobs(jobs, start, end), sumSpend(spend, start, end), o, payrollPartsIn(pay, start, end))
  const hasMoney = (l: PnlLines) => l.revenue !== 0 || l.totalCosts !== 0

  const current = linesFor(period.start, period.end, op)
  const previous = period.previous && opPrev ? linesFor(period.previous.start, period.previous.end, opPrev) : null

  // Operating costs over [start, end) built from the monthly totals.
  const opBetween = (start: string, end: string): OperatingCostTotals => {
    const acc: OperatingCostTotals = { fuel: 0, vehicle: 0, tools: 0, other: 0, total: 0 }
    for (const [m, t] of opOf) {
      if (`${m}-01` < start || `${m}-01` >= end) continue
      acc.fuel = (acc.fuel ?? 0) + (t.fuel ?? 0)
      acc.vehicle += t.vehicle
      acc.tools += t.tools
      acc.other += t.other
      acc.total += t.total
    }
    return acc
  }
  // Month view: revenue on its inspection day, less what that day's jobs cost
  // (fuel, commission, card fee, Salik & parking) and an even share of every
  // other cost of the month (salaries, marketing, running costs) over its days
  // so far. The daily bars add up to the month's net profit, and a day without
  // jobs shows its share.
  const past = buckets.filter((b) => !b.future)
  const elapsed = byDay ? Math.max(1, past.length) : 1
  /** What a bar's jobs cost by themselves. */
  const directIn = (list: CostedJob[], b: { start: string; end: string }): JobCosts => ({ ...sumCosts(list.filter((j) => inRange(j.date, b.start, b.end))), cardFee: sumJobs(jobs, b.start, b.end).fees })
  const monthDirect = byDay ? totalCost(directIn(monthJobs, { start: buckets[0].start, end: past.at(-1)?.end ?? buckets[0].start })) : 0
  /** `list`: the period's jobs. */
  const barOf = (b: (typeof buckets)[number], list: CostedJob[]): HomeBar | null => {
    if (b.future) return null
    const l = byDay ? current : linesFor(b.start, b.end, opBetween(b.start, b.end))
    if (!hasMoney(l)) return null
    const direct = directIn(list, b)
    const over = byDay ? elapsed : 1
    const own = byDay ? monthDirect : totalCost(direct)
    const salaries = l.payrollParts ? l.payrollParts.base + l.payrollParts.adjustments : 0
    const revenue = round2(sumJobs(jobs, b.start, b.end).revenue)
    return {
      revenue,
      netProfit: round2(revenue - totalCost(direct) - (l.totalCosts - own) / over),
      cars: list.filter((j) => j.reported && inRange(j.date, b.start, b.end)).length,
      direct,
      // Running costs are whatever is left, so the lines always add up to the net profit.
      shared: { marketing: l.marketing / over, salaries: salaries / over, running: (l.totalCosts - own - l.marketing - salaries) / over },
    }
  }
  const receivedIn = (start: string | null, end: string) => round2(receipts.filter((r) => inRange(r.date, start, end)).reduce((a, r) => a + r.amount, 0))
  const chart = buckets.map((b) => {
    if (byDay || b.future) {
      const bar = barOf(b, monthJobs)
      return { key: b.key, revenue: bar?.revenue ?? null, netProfit: bar?.netProfit ?? null }
    }
    const l = linesFor(b.start, b.end, opBetween(b.start, b.end))
    return hasMoney(l) ? { key: b.key, revenue: l.revenue, netProfit: l.netProfit } : { key: b.key, revenue: null, netProfit: null }
  })

  const money = {
    chart,
    /** Money received in the period, by payment date — the Revenue chart's other view. */
    received: { total: receivedIn(period.start, period.end), byBucket: new Map(buckets.map((b) => [b.key, b.future ? null : receivedIn(b.start, b.end)])) },
    pricedJobs: jobs.filter((j) => inRange(j.date, period.start, period.end)).length,
    current: hasMoney(current) ? current : null,
    previous: previous && hasMoney(previous) ? previous : null,
    months: months.map((m) => {
      if (m > curMonth) return { key: m, lines: null }
      const l = linesFor(`${m}-01`, nextMonthStart(m), opOf.get(m) ?? EMPTY_OP)
      return { key: m, lines: hasMoney(l) ? l : null }
    }),
  }
  return { money, jobs, receipts, buckets, byDay, monthJobs, barOf }
}

type CostedJob = JobRow & { extras: number }
/** The jobs of [start, end) that cost something (done) or were paid for, with their share of Salik & parking. */
async function costedJobs(start: string, end: string): Promise<CostedJob[]> {
  const [rows, halves] = await Promise.all([getJobs({ start, end }), getAlaanHalves(start.slice(0, 7), addYm(end.slice(0, 7), end.endsWith('-01') ? -1 : 0))])
  const perCar = new Map(halves.map((h) => [halfKey(h.ym, h.line), h.extrasPerCar]))
  return rows
    .filter((j) => j.status !== 'cancelled')
    .map((j) => ({
      ...j,
      // Not driven yet: its estimated fuel and commission aren't costs so far.
      ...(j.status === 'done' ? {} : { km: 0, fuel: 0, commission: 0 }),
      extras: j.reported ? (perCar.get(halfKey(j.date.slice(0, 7), lineOfDay(j.date))) ?? 0) : 0,
    }))
}
const sumCosts = (list: CostedJob[]) => ({
  fuel: list.reduce((a, j) => a + j.fuel, 0),
  commission: list.reduce((a, j) => a + (j.commission ?? 0), 0),
  extras: list.reduce((a, j) => a + j.extras, 0),
})
const totalCost = (c: JobCosts) => c.fuel + c.commission + c.cardFee + c.extras

const METHODS: Record<string, string> = {
  'Paid by card': 'Card link',
  'Cash collected': 'Cash',
  'Cash on the day': 'Cash',
  'Deposit and balance paid': 'Deposit and balance',
  'Deposit paid, balance due': 'Deposit',
  'No price recorded': 'No price',
  'Not paid yet': 'Not paid yet',
}
const methodOf = (pay: string) => METHODS[pay] ?? pay
const sourceLabel = (s: SourceKey) => JOB_SOURCES.find((x) => x.key === s)?.label ?? 'Other'

/**
 * Everything behind Home's two charts for a period: every job on its inspection
 * day with its own costs, every payment on the day it came in, and each bar's
 * profit and loss. Same reads and rules as getHomeMoney, so a pop-up always adds
 * up to the bar that opened it. CEO only (it holds commission).
 */
export async function getHomeDetail(period: Period): Promise<HomeDetail> {
  const w = await homeWorld(period)
  const start = w.buckets[0].start
  const end = w.buckets.at(-1)!.end
  const costed = w.byDay ? w.monthJobs : await costedJobs(start, end)
  const revenue = w.jobs.filter((j) => inRange(j.date, start, end))
  const receipts = w.receipts.filter((r) => inRange(r.date, start, end))
  const [others, batches, refs] = await Promise.all([
    getBookedJobs([
      ...new Set(
        [...receipts.flatMap((r) => ('bookingId' in r.of ? [r.of.bookingId] : [])), ...revenue.flatMap((j) => (j.bookingId ? [j.bookingId] : []))].filter((id) => !costed.some((c) => c.bookingId === id)),
      ),
    ]),
    getB2BInvoices(),
    reportRefs(costed.flatMap((j) => j.reportIds.slice(0, 1))),
  ])
  const byBooking = new Map(costed.flatMap((j) => (j.bookingId ? [[j.bookingId, j] as const] : [])))
  const byReport = new Map(costed.flatMap((j) => j.reportIds.map((id) => [id, j] as const)))
  const otherOf = new Map(others.map((o) => [o.id, o]))
  const paidBooking = new Map<string, string>()
  const paidReport = new Map<string, string>()
  for (const r of w.receipts) {
    if ('bookingId' in r.of && !paidBooking.has(r.of.bookingId)) paidBooking.set(r.of.bookingId, r.date)
    else if ('reportId' in r.of) paidReport.set(r.of.reportId, r.date)
  }
  const paidOn = (bookingId: string | null, reportIds: string[]) => (bookingId && paidBooking.get(bookingId)) || reportIds.map((id) => paidReport.get(id)).find(Boolean) || null
  const refOf = (j: CostedJob) => refs.get(j.reportIds[0]) ?? j.bookingId ?? '–'
  const line = (j: CostedJob) => ({
    ref: refOf(j),
    customer: j.customer,
    car: j.car,
    pkg: j.pkg,
    area: j.area,
    source: sourceLabel(j.source),
    inspector: j.inspector,
    method: methodOf(j.pay),
    b2b: isB2B(j.source),
    date: j.date,
    paidOn: paidOn(j.bookingId, j.reportIds),
  })

  // Each revenue line on its job; a job that brought nothing in still shows what it cost.
  const got = new Map<string, { amount: number; fee: number }>()
  const jobs: HomeJob[] = []
  for (const r of revenue) {
    const j = (r.bookingId && byBooking.get(r.bookingId)) || r.reportIds.map((id) => byReport.get(id)).find(Boolean)
    if (j) {
      const g = got.get(j.id)
      got.set(j.id, { amount: (g?.amount ?? 0) + r.amount, fee: (g?.fee ?? 0) + r.fee })
      continue
    }
    const o = r.bookingId ? otherOf.get(r.bookingId) : undefined
    jobs.push({
      id: `${r.bookingId ?? r.reportIds[0]}`,
      ref: r.bookingId ?? '–',
      customer: o?.customer ?? 'Customer',
      car: o?.car ?? 'Vehicle not entered',
      pkg: o?.pkg ?? MIX_LABELS[r.pkg],
      area: o?.area ?? '–',
      source: sourceLabel(r.source),
      inspector: o?.inspector ?? 'Unassigned',
      method: o ? methodOf(o.pay) : 'Invoice',
      b2b: isB2B(r.source),
      date: r.date,
      paidOn: paidOn(r.bookingId, r.reportIds),
      amount: r.amount,
      cardFee: r.fee,
      fuel: 0,
      commission: 0,
      extras: 0,
      km: 0,
      inspected: false,
    })
  }
  for (const j of costed) {
    const g = got.get(j.id)
    if (!g && j.status !== 'done') continue
    jobs.push({ id: j.id, ...line(j), amount: g?.amount ?? 0, cardFee: g?.fee ?? 0, fuel: j.fuel, commission: j.commission ?? 0, extras: j.extras, km: j.km, inspected: j.reported })
  }

  const payments: HomePayment[] = receipts.map((r, i) => {
    const base = { id: `${i}`, paidOn: r.date, amount: r.amount }
    if ('invoiceId' in r.of) {
      const id = r.of.invoiceId
      const inv = batches.find((x) => x.id === id)
      const account = isB2B(inv?.kind) ? inv.kind : 'alpha'
      const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
      return {
        ...base,
        ref: inv?.invoice_number ?? '–',
        customer: inv?.customer_name ?? B2B_ACCOUNTS[account].customerName,
        car: inv ? `Inspections ${day(inv.period_from)} – ${day(inv.period_to)}` : 'Inspections',
        pkg: inv?.invoice_number ?? 'Invoice',
        area: '–',
        source: sourceLabel(account),
        inspector: 'Business invoices',
        method: 'Invoice',
        b2b: true,
        date: null,
      }
    }
    const j = 'bookingId' in r.of ? byBooking.get(r.of.bookingId) : byReport.get(r.of.reportId)
    const part = 'bookingId' in r.of ? r.of.part : undefined
    const method = part === 'deposit' ? 'Deposit' : part === 'balance' ? 'Balance' : null
    if (j) return { ...base, ...line(j), paidOn: r.date, method: method ?? methodOf(j.pay) }
    const o = 'bookingId' in r.of ? otherOf.get(r.of.bookingId) : undefined
    return {
      ...base,
      ref: o?.id ?? '–',
      customer: o?.customer ?? 'Customer invoice',
      car: o?.car ?? 'Vehicle not entered',
      pkg: o?.pkg ?? 'Inspection',
      area: o?.area ?? '–',
      source: sourceLabel(o?.source ?? 'other'),
      inspector: o?.inspector ?? 'Unassigned',
      method: method ?? (o ? methodOf(o.pay) : 'Invoice'),
      b2b: false,
      date: o?.date ?? null,
    }
  })
  return { jobs, payments, bars: Object.fromEntries(w.buckets.flatMap((b) => { const bar = w.barOf(b, costed); return bar ? [[b.key, bar]] : [] })) }
}

/** Report references (CCR-…) by report id. */
async function reportRefs(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length || IS_DEMO) return new Map()
  const supabase = await createClient()
  const chunks = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, i * 100 + 100))
  const rows = await Promise.all(chunks.map((c) => supabase.from('inspection_reports').select('id, report_reference').in('id', c)))
  return new Map(rows.flatMap((r) => ((r.data as { id: string; report_reference: string }[] | null) ?? []).map((x) => [x.id, x.report_reference])))
}

/** Home overview + its money (getHomeMoney) → the numbers OwnerHome renders. */
export function withHomeMoney(home: HomeOverview, money: Awaited<ReturnType<typeof getHomeMoney>>): HomeOverview {
  const byMonth = new Map(money.months.map((m) => [m.key, m.lines]))
  const byBucket = new Map(money.chart.map((c) => [c.key, c]))
  const merged = home.chart.map((p) => ({ ...p, revenue: byBucket.get(p.key)?.revenue ?? null, netProfit: byBucket.get(p.key)?.netProfit ?? null, received: money.received.byBucket.get(p.key) ?? null }))
  // All time: start the bars at the first year with anything in it.
  const firstUsed = merged.findIndex((p) => p.customerCars + p.alphaCars > 0 || p.revenue !== null || p.netProfit !== null)
  const chart = home.chartUnit === 'year' && firstUsed > 0 ? merged.slice(firstUsed) : merged
  const months = home.months.map((m) => {
    const l = byMonth.get(m.key) ?? null
    return { ...m, revenue: l ? l.revenue : null, netProfit: l ? l.netProfit : null }
  })
  const spark = (f: (l: PnlLines) => number | null) => months.slice(-8).map((m) => {
    const l = byMonth.get(m.key)
    return l ? f(l) : null
  })
  const cur = money.current
  const prev = money.previous
  const marginPct = (l: PnlLines | null) => (l?.margin == null ? null : round2(l.margin * 100))
  // Per paid job, same basis as P&L (price − costs = profit per job).
  const priced = money.pricedJobs
  const per = (v: number | null | undefined) => (v == null || priced === 0 ? null : round2(v / priced))
  return {
    ...home,
    months,
    chart,
    received: money.received.total,
    revenue: { value: cur?.revenue ?? null, previous: prev?.revenue ?? null, spark: spark((l) => l.revenue) },
    netProfit: { value: cur?.netProfit ?? null, previous: prev?.netProfit ?? null, spark: spark((l) => l.netProfit) },
    margin: { value: marginPct(cur), previous: marginPct(prev), spark: spark((l) => (l.margin === null ? null : l.margin * 100)) },
    perCar: {
      averagePrice: per(cur?.revenue),
      marketing: per(cur?.marketing),
      payroll: per(cur?.payroll),
      // Payment gateway fees are a running cost here.
      running: per(cur && cur.operating + cur.paymentFees),
      profit: per(cur?.netProfit),
    },
  }
}
