import { cache } from 'react'
import { createClient } from '@/lib/supabase/server'
import { assertRead, fetchAll, isMissingSchema } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { getJobCosts, type JobCost } from '@/lib/marketing-costs'
import { getAlaanHalves } from '@/lib/alaan'
import { ALAAN_FROM } from '@/lib/alaan-types'
import { getCloseSnapshots, isFinalized } from '@/lib/month-close'
import {
  MONTH_VIEWS,
  NO_COMMENTS,
  SPEND_FROM,
  dueDay,
  lineOfDay,
  nextMonth,
  viewDays,
  type HalfLine,
  type HalfSpend,
  type MonthView,
  type ReportComments,
  type ReportWho,
  type SpendHalf,
  type SpendLine,
} from './marketing-halves'
import {
  AD_CHANNELS,
  DUPLICATE_WINDOW_DAYS,
  SOCIAL,
  normalizePhone,
  type AdAttribution,
  type AdChannel,
  type FollowUp,
  type Inquiry,
  type InquiryEvent,
  type InquiryView,
  type LeadQuality,
  type Source,
  type SpendCharge,
} from './marketing-types'

/**
 * Business → Marketing server data. Admin-only (RLS on every table; pages call
 * requireAdmin). Spec: EXPANSION_PLAN.md → "Business · Marketing" and "Daily
 * inquiries — workflow spec".
 *
 * Two attributions, both computed here, not stored:
 *  - An INQUIRY is *booked* when an admin marked it so, or when a booking with
 *    the same phone was created after it arrived (last touch: one booking
 *    credits one inquiry). A stored 'lost' always wins. This drives the inquiry
 *    log and the weekly "from this week's leads" figures.
 *  - A JOB (booking) belongs to a channel by its own source (customer_source,
 *    with paid / organic in source_attribution) — the mockup's and the plan's
 *    rule: customers, revenue, cars and job costs are counted from completed,
 *    paid jobs. A booking with no source falls back to the channel of the
 *    inquiry it was matched to; each booking counts once.
 *
 * Contribution profit (mockup v456 paidChannelDetailStats) = revenue − ad spend
 * − agency fee − other marketing − inspection costs (fuel + commission + card
 * fees, lib/marketing-costs.ts) − field extras. Fixed salaries and overhead stay
 * in P&L.
 */

// ── Time helpers (Asia/Dubai, UTC+4, no DST) ──────────────────────────────────

export function dubaiToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
}
export const dayStartISO = (day: string) => new Date(`${day}T00:00:00+04:00`).toISOString()
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00+04:00`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
export const isValidDay = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))
// One formatter for the module: building an Intl.DateTimeFormat per call was most of P&L/Marketing's server time.
const DUBAI_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' })
const dubaiDayOf = (iso: string) => DUBAI_DAY.format(new Date(iso))

// ── Jobs (bookings) ──────────────────────────────────────────────────────────

/** A booking as read from the database (later migrations' columns optional). */
interface BookingRow {
  id: string
  customer_phone: string | null
  customer_name: string | null
  /** From Stripe, once the customer has paid online. */
  customer_email?: string | null
  total_price: number | string | null
  /** FILS — the real online charge after a promo code. */
  amount_paid?: number | null
  created_at: string
  inspection_date: string | null
  payment_status: string | null
  booking_status?: string | null
  package_name: string | null
  car_year: string | number | null
  car_make: string | null
  car_model: string | null
  report_id: string | null
  assigned_inspector: string | null
  inspector?: { full_name: string } | null
  // 024
  payment_method?: string | null
  cash_collected_at?: string | null
  customer_source?: string | null
  // 033
  source_attribution?: string | null
  deposit_aed?: number | null
  balance_paid_at?: string | null
  balance_method?: string | null
}

/** One non-cancelled booking, as Marketing counts it. */
export interface MarketingJob {
  id: string
  /** Normalised; '' when the booking has no usable phone. */
  phone: string
  createdAt: string
  /** Inspection day, YYYY-MM-DD. */
  date: string | null
  /** The job's source (customer_source); null when the booking didn't record one. */
  source: string | null
  attribution: AdAttribution | null
  /** AED brought in (P&L's rule: promo-aware amount_paid, deposits). */
  revenue: number
  /** Money is in by P&L's revenue rule (see moneyIn). */
  counted: boolean
  /** AED of `revenue` paid by card / online — what card processing applies to. */
  cardPaid: number
  inspectorId: string | null
  inspector: string | null
  pkg: string
  customer: string
  car: string
  /** The email typed on Stripe when paying; null when there is none. */
  email: string | null
  reportId: string | null
  /** The report reference (CCR-…) when known. */
  report: string | null
}

type MoneyFields = Pick<BookingRow, 'inspection_date' | 'payment_status' | 'payment_method' | 'cash_collected_at'>

/**
 * Same rule as P&L revenue (lib/pnl.ts bookingCounts): paid / manual, or an
 * invoice job; uncollected cash isn't money in yet; never a future inspection.
 */
function moneyIn(b: MoneyFields, today: string): boolean {
  if (!b.inspection_date || b.inspection_date > today) return false
  const paid = b.payment_status === 'paid' || b.payment_status === 'manual' || b.payment_method === 'invoice'
  if (!paid) return false
  return !(b.payment_method === 'cash' && !b.cash_collected_at)
}

type RevenueFields = Pick<BookingRow, 'total_price' | 'amount_paid' | 'payment_status' | 'payment_method' | 'deposit_aed' | 'balance_paid_at'>

/**
 * What one job brought in, AED (P&L's rule): an online payment's amount_paid
 * (fils, after a promo code); a deposit job its deposit until the balance is
 * paid; otherwise the booking's price.
 */
function jobRevenue(b: RevenueFields): number {
  const price = Number(b.total_price ?? 0)
  if (b.payment_method === 'deposit') {
    if (b.balance_paid_at) return price
    return b.amount_paid != null && Number(b.amount_paid) > 0 ? Number(b.amount_paid) / 100 : Number(b.deposit_aed ?? price)
  }
  if (b.payment_status === 'paid' && b.amount_paid != null && Number(b.amount_paid) > 0) return Number(b.amount_paid) / 100
  return price
}

/**
 * The part of a job's revenue paid by card (the mockup charges 2.9 % processing
 * on card / online payments only): an online job all of it; a deposit job its
 * deposit (paid on the link) plus the balance when that was paid online too;
 * before migration 024 a 'paid' booking was a website (Stripe) checkout.
 */
export function cardPaidOf(
  b: Pick<BookingRow, 'payment_method' | 'payment_status' | 'balance_paid_at' | 'balance_method' | 'amount_paid' | 'deposit_aed'>,
  revenue: number,
): number {
  const m = b.payment_method ?? null
  // 'manual' = paid outside Stripe: bookings from before 024 default to 'online' but were cash / transfer.
  if (m === 'online') return b.payment_status === 'manual' ? 0 : revenue
  if (m === 'deposit') {
    if (b.balance_paid_at && b.balance_method === 'cash') {
      const deposit = b.amount_paid != null && Number(b.amount_paid) > 0 ? Number(b.amount_paid) / 100 : Number(b.deposit_aed ?? 0)
      return Math.min(revenue, deposit)
    }
    return revenue
  }
  if (!m && b.payment_status === 'paid') return revenue
  return 0
}

const ATTRIBUTIONS: AdAttribution[] = ['paid', 'organic', 'unsure']
const carName = (b: Pick<BookingRow, 'car_year' | 'car_make' | 'car_model'>) => [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' ') || 'Vehicle not entered'

function toJob(b: BookingRow, today: string, report: string | null = null): MarketingJob {
  const revenue = jobRevenue(b)
  return {
    id: b.id,
    phone: normalizePhone(b.customer_phone ?? ''),
    createdAt: b.created_at,
    date: b.inspection_date,
    source: b.customer_source ?? null,
    attribution: ATTRIBUTIONS.includes(b.source_attribution as AdAttribution) ? (b.source_attribution as AdAttribution) : null,
    revenue,
    counted: moneyIn(b, today),
    cardPaid: cardPaidOf(b, revenue),
    inspectorId: b.assigned_inspector,
    inspector: b.inspector?.full_name ?? null,
    pkg: b.package_name || 'Inspection',
    customer: b.customer_name || 'Customer',
    car: carName(b),
    email: b.customer_email?.trim() || null,
    reportId: b.report_id,
    report,
  }
}

/** Preview: the marketing demo's jobs plus the Bookings demo board (same ids as /bookings). */
async function demoJobs(today: string): Promise<MarketingJob[]> {
  const [{ demoState }, { demoBookingsState }] = await Promise.all([import('./marketing-demo'), import('./bookings-demo')])
  const s = demoBookingsState()
  const names = new Map(s.inspectors.map((i) => [i.id, i.full_name]))
  const marketing = demoState().bookings.map((j) => {
    const [year, make, ...model] = j.car.split(' ')
    return toJob(
      {
        id: j.id,
        customer_phone: j.phone,
        customer_name: j.customer_name,
        total_price: j.total,
        amount_paid: null,
        created_at: j.created_at,
        inspection_date: j.inspection_date,
        payment_status: j.payment_status,
        package_name: j.package_name,
        car_year: year,
        car_make: make,
        car_model: model.join(' '),
        report_id: null,
        assigned_inspector: j.assigned_inspector,
        inspector: { full_name: j.inspector_name },
        payment_method: j.payment_method,
        cash_collected_at: j.cash_collected_at,
        customer_source: j.customer_source,
        source_attribution: j.source_attribution,
      },
      today,
      j.report_ref,
    )
  })
  const board = s.bookings
    .filter((b) => b.booking_status !== 'cancelled' && b.booking_status !== 'pending_payment')
    .map((b) => toJob({ ...b, inspector: b.assigned_inspector ? { full_name: names.get(b.assigned_inspector) ?? 'Someone' } : null }, today))
  return [...marketing, ...board]
}

/**
 * Every non-cancelled, non-held booking created since `fromISO` (all of them
 * when null — the P&L reads bookings the same way). One read per request.
 */
const readJobs = cache(async (fromISO: string | null): Promise<MarketingJob[]> => {
  const today = dubaiToday()
  if (IS_DEMO) return (await demoJobs(today)).filter((j) => fromISO === null || j.createdAt >= fromISO)
  const supabase = await createClient()
  const read = (cols: string) =>
    fetchAll<BookingRow>((from, to) => {
      let q = supabase.from('bookings').select(cols).not('booking_status', 'in', '(cancelled,pending_payment)').order('id')
      if (fromISO) q = q.gte('created_at', fromISO)
      return q.range(from, to) as unknown as PromiseLike<{ data: BookingRow[] | null; error: { message: string } | null }>
    })
  const base =
    'id, customer_phone, customer_name, customer_email, total_price, amount_paid, created_at, inspection_date, payment_status, package_name, car_year, car_make, car_model, report_id, assigned_inspector, inspector:inspector_profiles!assigned_inspector(full_name)'
  const v024 = `${base}, payment_method, cash_collected_at, customer_source`
  // 033 adds attribution and deposits, 024 the payment method and source: read what exists.
  let res = await read(`${v024}, source_attribution, deposit_aed, balance_paid_at, balance_method`)
  if (res.error && isMissingSchema(res.error)) res = await read(v024)
  if (res.error && isMissingSchema(res.error)) res = await read(base)
  assertRead('Bookings', res.error)
  return res.data.map((b) => toJob(b, today))
})

/** Report references (CCR-…) for jobs linked to a report. */
async function withReportRefs(jobs: ChannelJob[]): Promise<ChannelJob[]> {
  const ids = [...new Set(jobs.filter((j) => !j.report && j.reportId).map((j) => j.reportId as string))]
  if (IS_DEMO || !ids.length) return jobs
  const supabase = await createClient()
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100))
  const reads = await Promise.all(chunks.map((c) => supabase.from('inspection_reports').select('id, report_reference').in('id', c)))
  // The reference is a label only — a failed lookup shows the booking id instead.
  const refs = new Map(reads.flatMap((r) => (r.data as { id: string; report_reference: string }[] | null) ?? []).map((r) => [r.id, r.report_reference]))
  return jobs.map((j) => (j.reportId && refs.has(j.reportId) ? { ...j, report: refs.get(j.reportId)! } : j))
}

// ── Other raw reads ──────────────────────────────────────────────────────────

/** Inquiries plus the logger's first name, embedded so it costs no extra round-trip. */
type InquiryRow = Inquiry & { creator_name: string | null }

async function readInquiries(fromISO: string | null, toISO: string): Promise<InquiryRow[]> {
  if (IS_DEMO) {
    const { demoState } = await import('./marketing-demo')
    return demoState()
      .inquiries.filter((i) => (fromISO === null || i.received_at >= fromISO) && i.received_at < toISO)
      .sort((a, b) => b.received_at.localeCompare(a.received_at))
      .map((i) => ({ ...i, creator_name: i.created_by ? 'Ronit' : null }))
  }
  const supabase = await createClient()
  const { data, error } = await fetchAll<Inquiry & { creator: { full_name: string } | null }>((from, to) => {
    let q = supabase
      .from('marketing_inquiries')
      .select('*, creator:inspector_profiles!created_by(full_name)')
      .lt('received_at', toISO)
      .order('received_at', { ascending: false })
      .order('id')
    if (fromISO) q = q.gte('received_at', fromISO)
    return q.range(from, to)
  })
  // A failed read must not show as "no leads" (missing table = migration 023 not applied).
  assertRead('Marketing inquiries', error)
  return data.map(({ creator, ...i }) => ({
    ...i,
    creator_name: creator?.full_name.split(' ')[0] ?? null,
  }))
}

/**
 * Spend charges in [fromDay, toDay). A finalized month (lib/month-close.ts) is
 * frozen: its charges are the close's snapshot, so P&L, Home and Marketing keep
 * the month-end figures until it is reopened.
 */
async function readSpend(fromDay: string | null, toDay: string): Promise<SpendCharge[]> {
  const [live, frozen] = await Promise.all([readLiveSpend(fromDay, toDay), getCloseSnapshots('marketing')])
  if (!frozen.size) return live
  const inside = (d: string) => (fromDay === null || d >= fromDay) && d < toDay
  return [...live.filter((s) => !frozen.has(s.charge_date.slice(0, 7))), ...[...frozen.values()].flatMap((f) => f.charges.filter((c) => inside(c.charge_date)))].sort(
    (a, b) => b.charge_date.localeCompare(a.charge_date) || b.created_at.localeCompare(a.created_at),
  )
}

/** One typed figure (migration 053): a half's ad spend, or Google's agency fee for the month. */
interface TypedSpend {
  month: string
  channel: AdChannel
  line: SpendLine
  amount_aed: number
  entered_as: 'admin' | 'ceo'
  entered_at: string
}

/** Typed figures for the months touching [fromDay, toDay). None before 053. */
async function readTyped(fromDay: string | null, toDay: string): Promise<TypedSpend[]> {
  const first = fromDay ? `${fromDay.slice(0, 7)}-01` : null
  if (IS_DEMO) {
    const { demoState } = await import('./marketing-demo')
    return demoState().typed.filter((t) => (first === null || t.month >= first) && t.month < toDay)
  }
  const supabase = await createClient()
  let q = supabase.from('marketing_period_spend').select('month, channel, line, amount_aed, entered_as, entered_at').lt('month', toDay).order('month').limit(1000)
  if (first) q = q.gte('month', first)
  const { data, error } = await q
  if (error && isMissingSchema(error)) return []
  assertRead('Ad spend', error)
  return ((data as TypedSpend[]) ?? []).map((t) => ({ ...t, amount_aed: Number(t.amount_aed) }))
}

/**
 * Spend as every figure adds it up: the bank charges, with a typed half replacing
 * that channel's ad charges in those days (and a typed agency fee that month's
 * agency charges). A half nobody typed keeps its bank charges, so history stands.
 */
async function readLiveSpend(fromDay: string | null, toDay: string): Promise<SpendCharge[]> {
  const [charges, typed] = await Promise.all([readCharges(fromDay, toDay), readTyped(fromDay, toDay)])
  if (!typed.length) return charges
  const key = (ym: string, channel: string, line: SpendLine) => `${ym}|${channel}|${line}`
  const have = new Set(typed.map((t) => key(t.month.slice(0, 7), t.channel, t.line)))
  const kept = charges.filter((c) => {
    const ym = c.charge_date.slice(0, 7)
    if (c.kind === 'ads') return !have.has(key(ym, c.channel, lineOfDay(c.charge_date)))
    if (c.kind === 'agency_fee') return !have.has(key(ym, c.channel, 'agency_fee'))
    return true
  })
  const asCharges = typed.map((t): SpendCharge => {
    const ym = t.month.slice(0, 7)
    return {
      id: `typed:${ym}:${t.channel}:${t.line}`,
      channel: t.channel,
      kind: t.line === 'agency_fee' ? 'agency_fee' : 'ads',
      charge_date: `${ym}-${t.line === 'ads_2' ? '16' : '01'}`,
      amount_aed: t.amount_aed,
      reference: null,
      created_at: t.entered_at,
      typed: { as: t.entered_as, at: t.entered_at },
    }
  })
  return [...kept, ...asCharges.filter((c) => (fromDay === null || c.charge_date >= fromDay) && c.charge_date < toDay)].sort(
    (a, b) => b.charge_date.localeCompare(a.charge_date) || b.created_at.localeCompare(a.created_at),
  )
}

/** One month's ad spend per channel and half, as every total counts it. */
function halvesOf(spend: SpendCharge[], ym: string, channel: AdChannel): Record<HalfLine, HalfSpend> {
  const half = (line: HalfLine): HalfSpend => {
    const own = spend.filter((c) => c.kind === 'ads' && c.channel === channel && c.charge_date.slice(0, 7) === ym && lineOfDay(c.charge_date) === line)
    const typed = own.find((c) => c.typed)?.typed
    // Before the typed figures began, a half without bank charges simply had no ads.
    const none = ym < SPEND_FROM ? 0 : null
    return { amount: own.length ? Math.round(sum(own, (c) => c.amount_aed) * 100) / 100 : none, typed: !!typed, as: typed?.as ?? null, at: typed?.at ?? null }
  }
  return { ads_1: half('ads_1'), ads_2: half('ads_2') }
}

/**
 * Every half month since SPEND_FROM up to the one running now, oldest first: what's
 * in, what's missing and when it's due. Feeds the admin's Ad spend tab, the menu's
 * red dot and the daily phone reminder's wording. One small read per request.
 */
export const getSpendHalves = cache(async (): Promise<SpendHalf[]> => {
  const now = dubaiToday().slice(0, 7)
  if (now < SPEND_FROM) return []
  const spend = await readSpend(`${SPEND_FROM}-01`, `${nextMonth(now)}-01`)
  const out: SpendHalf[] = []
  for (let ym = SPEND_FROM; ym <= now; ym = nextMonth(ym)) {
    const locked = await isFinalized('marketing', ym)
    const by = Object.fromEntries(AD_CHANNELS.map((c) => [c.key, halvesOf(spend, ym, c.key)])) as Record<AdChannel, Record<HalfLine, HalfSpend>>
    for (const line of ['ads_1', 'ads_2'] as HalfLine[]) {
      const amounts = { google: by.google[line], tiktok: by.tiktok[line], meta: by.meta[line] }
      out.push({ ym, line, due: dueDay(ym, line), amounts, sent: Object.values(amounts).every((a) => a.amount !== null), locked })
    }
  }
  return out
})

/** The halves whose ad spend should be in by now and isn't, oldest first. */
export const dueHalves = (halves: SpendHalf[], today = dubaiToday()) => halves.filter((h) => !h.sent && !h.locked && h.due <= today)

async function readCharges(fromDay: string | null, toDay: string): Promise<SpendCharge[]> {
  if (IS_DEMO) {
    const { demoState } = await import('./marketing-demo')
    return demoState()
      .spend.filter((s) => (fromDay === null || s.charge_date >= fromDay) && s.charge_date < toDay)
      .sort((a, b) => b.charge_date.localeCompare(a.charge_date) || b.created_at.localeCompare(a.created_at))
  }
  const supabase = await createClient()
  // Paged: bank debits run to hundreds a year, and P&L / Home read "All time" through
  // here — PostgREST's silent 1000-row cap would drop marketing cost from the totals.
  const { data, error } = await fetchAll<SpendCharge>((from, to) => {
    let q = supabase
      .from('marketing_spend')
      .select('*')
      .lt('charge_date', toDay)
      .order('charge_date', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id')
    if (fromDay) q = q.gte('charge_date', fromDay)
    return q.range(from, to) as unknown as PromiseLike<{ data: SpendCharge[] | null; error: { message: string } | null }>
  })
  assertRead('Marketing spend', error)
  return data.map((s) => ({ ...s, amount_aed: Number(s.amount_aed) }))
}

async function readProfileNames(ids: string[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter(Boolean))]
  if (!uniq.length) return new Map()
  if (IS_DEMO) return new Map(uniq.map((id) => [id, 'Ronit']))
  const supabase = await createClient()
  const { data } = await supabase.from('inspector_profiles').select('id, full_name').in('id', uniq)
  return new Map(((data as { id: string; full_name: string }[]) ?? []).map((p) => [p.id, p.full_name.split(' ')[0]]))
}

// ── Views ────────────────────────────────────────────────────────────────────

function toViews(inquiries: InquiryRow[], jobs: MarketingJob[]): InquiryView[] {
  const byId = new Map(jobs.map((b) => [b.id, b]))
  const byPhone = new Map<string, MarketingJob[]>()
  for (const b of jobs) if (b.phone) byPhone.set(b.phone, [...(byPhone.get(b.phone) ?? []), b])
  // Oldest first, so an inquiry matches the first booking it led to (ids are random refs).
  for (const list of byPhone.values()) list.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const out: InquiryView[] = inquiries.map(({ creator_name, ...i }) => {
    const explicit = i.booking_id ? byId.get(i.booking_id) : undefined
    // From the start of the inquiry's Dubai day: inquiries are often logged at
    // the end of the day, after the customer already booked.
    const from = dayStartISO(dubaiDayOf(i.received_at))
    const auto = (byPhone.get(i.phone) ?? []).find((b) => b.createdAt >= from)
    const match = explicit ?? auto ?? null
    const effective = i.outcome === 'lost' ? 'lost' : match || i.outcome === 'booked' ? 'booked' : 'open'
    return {
      ...i,
      effective_outcome: effective,
      matched_booking: match ? { id: match.id, total: match.revenue, counted: match.counted } : null,
      credited: true,
      created_by_name: creator_name,
    }
  })
  // Last touch: a booking reached through several inquiries credits only the latest one.
  const latest = new Map<string, InquiryView>()
  for (const v of out) {
    if (!v.matched_booking) continue
    const cur = latest.get(v.matched_booking.id)
    if (!cur || v.received_at > cur.received_at) latest.set(v.matched_booking.id, v)
  }
  for (const v of out) if (v.matched_booking) v.credited = latest.get(v.matched_booking.id) === v
  return out
}

async function views(fromISO: string | null, toISO: string): Promise<InquiryView[]> {
  const [inq, jobs] = await Promise.all([readInquiries(fromISO, toISO), readJobs(fromISO)])
  return toViews(inq, jobs)
}

/** One Dubai day of inquiries, newest first. */
export function getInquiriesForDay(day: string): Promise<InquiryView[]> {
  return views(dayStartISO(day), dayStartISO(addDays(day, 1)))
}

/** Phone search across every day (digits contained in the stored number). */
export async function searchInquiries(query: string): Promise<InquiryView[]> {
  const digits = query.replace(/\D/g, '')
  const norm = normalizePhone(query)
  if (digits.length < 3) return []
  const all = await views(null, new Date(Date.now() + 86_400_000).toISOString())
  // Local format: drop the trunk 0 so "050123" finds 97150123…
  const local = digits.startsWith('0') ? digits.slice(1) : null
  return all.filter((i) => i.phone.includes(digits) || (local !== null && local.length >= 3 && i.phone.includes(local)) || (norm && i.phone === norm)).slice(0, 100)
}

export async function getInquiryDetail(id: string): Promise<{ inquiry: InquiryView; events: InquiryEvent[] } | null> {
  let row: Inquiry | null = null
  let events: InquiryEvent[] = []
  if (IS_DEMO) {
    const { demoState } = await import('./marketing-demo')
    const s = demoState()
    row = s.inquiries.find((i) => i.id === id) ?? null
    events = s.events.filter((e) => e.inquiry_id === id)
  } else {
    const supabase = await createClient()
    const [{ data: r }, { data: ev }] = await Promise.all([
      supabase.from('marketing_inquiries').select('*').eq('id', id).maybeSingle(),
      supabase.from('marketing_inquiry_events').select('*').eq('inquiry_id', id).order('at', { ascending: true }),
    ])
    row = (r as Inquiry | null) ?? null
    events = (ev as InquiryEvent[]) ?? []
  }
  if (!row) return null
  const [jobs, names] = await Promise.all([
    // The drawer (a client-side read) still opens if the booking match can't load — it just shows no match.
    readJobs(dayStartISO(dubaiDayOf(row.received_at))).catch((e: Error) => {
      console.error('[marketing] inquiry booking match failed', e.message)
      return [] as MarketingJob[]
    }),
    readProfileNames([row.created_by ?? '', ...events.map((e) => e.by ?? '')]),
  ])
  const [inquiry] = toViews([{ ...row, creator_name: row.created_by ? (names.get(row.created_by) ?? null) : null }], jobs)
  return {
    inquiry,
    events: events
      .map((e) => ({ ...e, by_name: e.by ? (names.get(e.by) ?? null) : null }))
      // Newest first; "logged" always sorts as the oldest when timestamps tie.
      .sort((a, b) => b.at.localeCompare(a.at) || Number(a.kind === 'logged') - Number(b.kind === 'logged')),
  }
}

export interface PhoneCheck {
  duplicate: { id: string; received_at: string; source: Source; follow_up: FollowUp | null } | null
  returningInspections: number
}

/**
 * Before logging: is this phone already an inquiry for the same source within
 * the duplicate window, and is it a past customer? Customers are matched on
 * report and booking phones until a customers table exists (Phase 0).
 */
export async function checkPhone(phone: string, source: Source): Promise<PhoneCheck> {
  const norm = normalizePhone(phone)
  if (!norm) return { duplicate: null, returningInspections: 0 }
  const since = new Date(Date.now() - DUPLICATE_WINDOW_DAYS * 86_400_000).toISOString()
  if (IS_DEMO) {
    const { demoState } = await import('./marketing-demo')
    const s = demoState()
    const dup = s.inquiries.filter((i) => i.phone === norm && i.source === source && i.received_at >= since).sort((a, b) => b.received_at.localeCompare(a.received_at))[0]
    return {
      duplicate: dup ? { id: dup.id, received_at: dup.received_at, source: dup.source, follow_up: dup.follow_up } : null,
      returningInspections: s.customerPhones.filter((p) => p === norm).length,
    }
  }
  const supabase = await createClient()
  // Stored phones aren't normalised ("+971 50…", "050…"), so narrow in the database by
  // the last 9 digits, then compare normalised below — never a full-table read.
  const tail = norm.replace(/\D/g, '').slice(-9)
  // "+971 50 123 4567" / "050-123-4567": allow anything between the digits.
  const like = `%${tail.split('').join('%')}`
  const [{ data: dup }, { data: reports }, { data: bookings }] = await Promise.all([
    supabase
      .from('marketing_inquiries')
      .select('id, received_at, source, follow_up')
      .eq('phone', norm)
      .eq('source', source)
      .gte('received_at', since)
      .order('received_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from('inspection_reports').select('customer_phone').eq('status', 'completed').ilike('customer_phone', like).limit(500),
    // A past customer = an inspection before today; today's booking doesn't make a lead "returning".
    supabase
      .from('bookings')
      .select('customer_phone')
      .not('booking_status', 'in', '(cancelled,pending_payment)')
      .lt('inspection_date', dubaiToday())
      .ilike('customer_phone', like)
      .limit(500),
  ])
  const phones = [...((reports as { customer_phone: string }[]) ?? []), ...((bookings as { customer_phone: string }[]) ?? [])]
  return {
    duplicate: (dup as PhoneCheck['duplicate']) ?? null,
    returningInspections: phones.filter((p) => normalizePhone(p.customer_phone) === norm).length,
  }
}

export function getSpend(fromDay: string | null, toDay: string) {
  return readSpend(fromDay, toDay)
}

/** First month (YYYY-MM) with any inquiry or spend — the period picker's floor. */
export async function getFirstMarketingMonth(): Promise<string | null> {
  if (IS_DEMO) {
    const { demoState } = await import('./marketing-demo')
    const s = demoState()
    const dates = [...s.inquiries.map((i) => i.received_at.slice(0, 10)), ...s.spend.map((x) => x.charge_date)].sort()
    return dates[0]?.slice(0, 7) ?? null
  }
  const supabase = await createClient()
  const [{ data: i }, { data: s }] = await Promise.all([
    supabase.from('marketing_inquiries').select('received_at').order('received_at').limit(1).maybeSingle(),
    supabase.from('marketing_spend').select('charge_date').order('charge_date').limit(1).maybeSingle(),
  ])
  const c = [(i as { received_at: string } | null)?.received_at, (s as { charge_date: string } | null)?.charge_date].filter((x): x is string => !!x).sort()
  return c[0]?.slice(0, 7) ?? null
}

// ── Attribution ──────────────────────────────────────────────────────────────

/** A job credited to an ad channel. */
export interface ChannelJob extends MarketingJob {
  date: string
  channel: AdChannel
  /** A paid-ad customer — counts towards CAC and ROAS (social: 'Paid ad' only; Google: Google Ads). */
  paid: boolean
  /** Had an inspection before (or its inquiry was flagged returning) — not a new customer. */
  returning: boolean
  /** The booking's own source, or (no source recorded) the inquiry it was matched to. */
  via: 'source' | 'inquiry'
  /** When the credited inquiry came in, if one is linked. */
  inquiryAt: string | null
  /** Direct job cost; null until inspected (or outside the costed range). */
  cost: JobCost | null
}

const isAdChannel = (s: string | null | undefined): s is AdChannel => s === 'google' || s === 'tiktok' || s === 'meta'

function attribute(jobs: MarketingJob[], views: InquiryView[]): ChannelJob[] {
  const credited = new Map<string, InquiryView>()
  for (const v of views) if (v.matched_booking && v.credited) credited.set(v.matched_booking.id, v)
  // A customer's first inspection: a later one is a returning customer.
  const first = new Map<string, string>()
  for (const j of jobs) {
    if (!j.phone || !j.date) continue
    const f = first.get(j.phone)
    if (!f || j.date < f) first.set(j.phone, j.date)
  }
  const out: ChannelJob[] = []
  for (const j of jobs) {
    if (!j.date) continue
    const inq = credited.get(j.id) ?? null
    // Job source first; an explicit non-ad source (referral, direct, Alpha…) is never an ad channel's.
    const channel = j.source ? (isAdChannel(j.source) ? j.source : null) : inq && isAdChannel(inq.source) ? inq.source : null
    if (!channel) continue
    const sameInq = inq && inq.source === channel ? inq : null
    // Paid / organic: the job's tag, else the matched inquiry's, else Google = Google Ads.
    const paid = j.attribution ? j.attribution === 'paid' : sameInq?.ad_attribution ? sameInq.ad_attribution === 'paid' : channel === 'google'
    out.push({
      ...j,
      date: j.date,
      channel,
      paid,
      returning: (!!j.phone && (first.get(j.phone) ?? j.date) < j.date) || !!inq?.is_returning,
      via: j.source ? 'source' : 'inquiry',
      inquiryAt: inq?.received_at ?? null,
      cost: null,
    })
  }
  return out
}

// ── Metrics ──────────────────────────────────────────────────────────────────

export interface ChannelMetrics {
  inquiries: number
  /** Inquiries that count towards paid CPL (social: 'Paid ad' only). */
  paidInquiries: number
  /** New customers: distinct phones among the channel's paid, completed jobs. */
  customers: number
  /** …of them, paid-ad customers (CAC). */
  paidCustomers: number
  conversion: number | null
  adSpend: number
  /** …of it, the months CPL, CAC and ROAS are worked out from, with their agency fee. */
  adCounted: number
  feeCounted: number
  agencyFee: number
  /** Creative / content and other marketing (038); "All channels" includes Shared. */
  otherCosts: number
  revenue: number
  /** Revenue from paid-ad jobs; what ROAS divides. */
  adRevenue: number
  aov: number | null
  cpl: number | null
  cac: number | null
  roas: number | null
  roasInclAgency: number | null
  /** Cars inspected: paid jobs from new customers (one booking = one car). */
  cars: number
  /** Travel km of those cars (recorded legs, or 90 km estimates). */
  km: number
  /** Cars whose km is the 90 km estimate (no travel recorded). */
  estimatedCars: number
  fuel: number
  commission: number
  cardFees: number
  /** Salik & parking from the Alaan statement. */
  salik: number
  /** Fuel + commission + card fees + Salik & parking; null while the Alaan spend is missing. */
  inspectionCost: number | null
  /** Average inspection cost per car; null with no cars. */
  jobCostPerCar: number | null
  contributionPerCar: number | null
  /** Revenue − ad spend − agency − other marketing − inspection cost; null with no jobs and no spend, or while a spend is missing. */
  contribution: number | null
  /** The figures `contribution` is worked out from (a month left out of it is left out here too). */
  calc: ContributionCalc
  /**
   * What isn't typed in yet. On a month: its halves, and the figures built on them are
   * blank. On a quarter, a year or all time: whole months, left out of those figures.
   */
  missing: Missing
}

export interface ContributionCalc {
  inquiries: number
  customers: number
  revenue: number
  adSpend: number
  agencyFee: number
  otherCosts: number
  inspectionCost: number
  cars: number
  km: number
  estimatedCars: number
  fuel: number
  commission: number
  cardFees: number
  salik: number
}

export interface Missing {
  /** 'ads_1' / 'ads_2' on a month, YYYY-MM otherwise. */
  ads: string[]
  alaan: string[]
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : null)
const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0)
const customerKey = (j: ChannelJob) => j.phone || j.id

/**
 * `jobs`: the channel's paid jobs from new customers in the period, each with its cost.
 * `out`: the months (YYYY-MM) whose ad spend / Alaan spend is missing: the figures
 * built on it leave them out, and are blank when that leaves no month (`months`).
 */
function metricsFor(inq: InquiryView[], jobs: ChannelJob[], spend: SpendCharge[], social: boolean, months: string[], out: Missing, missing: Missing = out): ChannelMetrics {
  const leads = inq.filter((i) => !i.is_returning)
  const paidLeads = social ? leads.filter((i) => i.ad_attribution === 'paid') : leads
  const customers = new Set(jobs.map(customerKey)).size
  const revenue = sum(jobs, (j) => j.revenue)
  const paid = (js: ChannelJob[]) => js.filter((j) => j.paid)
  const of = (list: SpendCharge[], kinds: SpendCharge['kind'][]) => sum(list.filter((s) => kinds.includes(s.kind)), (s) => s.amount_aed)
  const cars = jobs.length

  // Cost per lead, CAC and ROAS: the months whose ad spend is in.
  const adsOk = (ym: string) => !out.ads.includes(ym)
  const noAds = out.ads.length > 0 && !months.some(adsOk)
  const adJobs = paid(jobs.filter((j) => adsOk(j.date.slice(0, 7))))
  const okSpend = spend.filter((s) => adsOk(s.charge_date.slice(0, 7)))
  const adSpend = noAds ? 0 : of(spend, ['ads'])
  const okAds = noAds ? 0 : of(okSpend, ['ads'])
  const okFee = noAds ? 0 : of(okSpend, ['agency_fee'])
  const paidInquiries = paidLeads.filter((i) => adsOk(dubaiDayOf(i.received_at).slice(0, 7))).length
  const paidCustomers = new Set(adJobs.map(customerKey)).size
  const adRevenue = sum(adJobs, (j) => j.revenue)

  // Inspection cost: the months whose Alaan spend is in.
  const alaanOk = (ym: string) => !out.alaan.includes(ym)
  const costed = jobs.filter((j) => alaanOk(j.date.slice(0, 7)))
  const noCost = out.alaan.length > 0 && !months.some(alaanOk)
  const cost = (js: ChannelJob[], f: (c: JobCost) => number) => sum(js, (j) => (j.cost ? f(j.cost) : 0))
  const inspectionCost = noCost ? null : cost(costed, (c) => c.inspection)

  // Contribution: the months with both.
  const both = (ym: string) => adsOk(ym) && alaanOk(ym)
  const blank = (out.ads.length > 0 || out.alaan.length > 0) && !months.some(both)
  const own = jobs.filter((j) => both(j.date.slice(0, 7)))
  const ownSpend = spend.filter((s) => both(s.charge_date.slice(0, 7)))
  const calc: ContributionCalc = {
    inquiries: leads.filter((i) => both(dubaiDayOf(i.received_at).slice(0, 7))).length,
    customers: new Set(own.map(customerKey)).size,
    revenue: sum(own, (j) => j.revenue),
    adSpend: of(ownSpend, ['ads']),
    agencyFee: of(ownSpend, ['agency_fee']),
    otherCosts: of(ownSpend, ['creative', 'other']),
    inspectionCost: cost(own, (c) => c.inspection),
    cars: own.length,
    km: cost(own, (c) => c.km),
    estimatedCars: own.filter((j) => j.cost?.kmEstimated).length,
    fuel: cost(own, (c) => c.fuel),
    commission: cost(own, (c) => c.commission),
    cardFees: cost(own, (c) => c.cardFee),
    salik: cost(own, (c) => c.salik ?? 0),
  }
  const marketing = calc.adSpend + calc.agencyFee + calc.otherCosts
  const contribution = !blank && (calc.cars || marketing) ? calc.revenue - marketing - calc.inspectionCost : null
  return {
    inquiries: leads.length,
    paidInquiries,
    customers,
    paidCustomers,
    conversion: ratio(customers, leads.length),
    adSpend,
    adCounted: okAds,
    feeCounted: okFee,
    agencyFee: of(spend, ['agency_fee']),
    otherCosts: of(spend, ['creative', 'other']),
    revenue,
    adRevenue,
    aov: ratio(revenue, cars),
    cpl: okAds > 0 ? ratio(okAds, paidInquiries) : null,
    cac: okAds > 0 ? ratio(okAds, paidCustomers) : null,
    roas: ratio(adRevenue, okAds),
    roasInclAgency: noAds ? null : ratio(adRevenue, okAds + okFee),
    cars,
    km: cost(jobs, (c) => c.km),
    estimatedCars: jobs.filter((j) => j.cost?.kmEstimated).length,
    fuel: cost(jobs, (c) => c.fuel),
    commission: cost(jobs, (c) => c.commission),
    cardFees: cost(jobs, (c) => c.cardFee),
    salik: cost(costed, (c) => c.salik ?? 0),
    inspectionCost,
    jobCostPerCar: inspectionCost === null ? null : ratio(inspectionCost, costed.length),
    contributionPerCar: contribution === null ? null : ratio(contribution, calc.cars),
    contribution,
    calc,
    missing,
  }
}

export type TrendMetric = 'spend' | 'inquiries' | 'customers' | 'cars' | 'conversion' | 'cac' | 'roas' | 'contribution'

/** Every channel over one stretch of days. */
export interface WindowMetrics {
  channels: Record<AdChannel, ChannelMetrics>
  /** Blended: every channel, plus Shared costs in otherCosts / contribution. */
  all: ChannelMetrics
}

/** One month in half months: 1–15, 16–end and the full month, with what was entered. */
export interface MonthHalves extends Record<MonthView, WindowMetrics> {
  ym: string
  spend: Record<AdChannel, Record<HalfLine, HalfSpend>>
}

export interface MarketingOverview extends WindowMetrics {
  /** Inquiries (all channels, excl. returning) in the previous period, for the delta. */
  previousInquiries: number | null
  /** trends[metric][channel] = 12 monthly values for `trendYear` (null = no data / future). */
  trends: Record<TrendMetric, Record<AdChannel, (number | null)[]>>
  trendYear: number
  /** With `{ month }`: that month split into its halves. */
  halves: MonthHalves | null
  /** With `{ lifetime }`: what a customer is worth, all time, whatever the period. */
  lifetime: Record<ReportWho, Lifetime> | null
  /** New leads in the period (returning customers left out): the day each came in, and its channel. */
  leads: { date: string; channel: AdChannel }[]
  /**
   * With `{ jobs: true }`: every counted job in the period — inspected, money in,
   * from a new customer — oldest first, with its cost and report reference.
   */
  jobs: ChannelJob[]
}

/** Customer lifetime value: per-car figures × cars per customer. */
export interface Lifetime {
  revenue: number | null
  contribution: number | null
}
const lifetimeOf = (w: WindowMetrics) => {
  const of = (m: ChannelMetrics): Lifetime => {
    const per = m.customers ? m.cars / m.customers : null
    const times = (v: number | null) => (per === null || v === null ? null : v * per)
    return { revenue: times(m.aov), contribution: times(m.contributionPerCar) }
  }
  return { google: of(w.channels.google), tiktok: of(w.channels.tiktok), meta: of(w.channels.meta), all: of(w.all) } satisfies Record<ReportWho, Lifetime>
}

const inRange = (d: string, s: string | null, e: string) => (s === null || d >= s) && d < e

/**
 * Inquiries, channel jobs (with their direct costs) and spend covering [from, to),
 * read once — any window inside it is then worked out in memory.
 */
async function loadBooks(from: string | null, to: string) {
  // Inquiries a little before the window too: a job early in the window can come from a lead logged just before it.
  const inqFrom = from === null ? null : addDays(from, -90)
  const [inqRows, jobs, spend] = await Promise.all([readInquiries(inqFrom === null ? null : dayStartISO(inqFrom), dayStartISO(to)), readJobs(null), readSpend(from, to)])
  const inq = toViews(inqRows, jobs)
  const today = dubaiToday()

  const attributed = attribute(jobs, inq).filter((j) => !j.returning && inRange(j.date, from, to))
  // Direct costs for every job inspected so far (fuel, commission, card fees, extras).
  const costs = await getJobCosts(attributed.filter((j) => j.date <= today).map((j) => ({ id: j.id, date: j.date, inspectorId: j.inspectorId, cardPaid: j.counted ? j.cardPaid : 0 })))
  for (const j of attributed) j.cost = costs.get(j.id) ?? null

  const leadsIn = (s: string | null, e: string, ch?: AdChannel) => inq.filter((i) => inRange(dubaiDayOf(i.received_at), s, e) && (ch ? i.source === ch : isAdChannel(i.source)))
  const jobsIn = (s: string | null, e: string, ch?: AdChannel) => attributed.filter((j) => j.counted && inRange(j.date, s, e) && (!ch || j.channel === ch))
  /** `feeMonth`: a half month carries half of that month's agency fee, whichever day it was charged. */
  const pick = (s: string | null, e: string, ch?: AdChannel, feeMonth?: string) => {
    // A channel's own charges; the blended view adds Shared.
    const own = spend.filter((x) => !ch || x.channel === ch)
    return {
      inq: leadsIn(s, e, ch),
      jobs: jobsIn(s, e, ch),
      spend: feeMonth
        ? [
            ...own.filter((x) => x.kind !== 'agency_fee' && inRange(x.charge_date, s, e)),
            ...own.filter((x) => x.kind === 'agency_fee' && x.charge_date.slice(0, 7) === feeMonth).map((x) => ({ ...x, amount_aed: x.amount_aed / 2 })),
          ]
        : own.filter((x) => inRange(x.charge_date, s, e)),
    }
  }

  // What isn't typed in yet, by half: each channel's ad spend, and the Alaan spend.
  const firstTyped = [from?.slice(0, 7) ?? '', SPEND_FROM].sort()[1]
  const nowYm = today.slice(0, 7)
  const gaps: { ym: string; line: HalfLine; ads: AdChannel[]; alaan: boolean }[] = []
  const alaan = await getAlaanHalves([from?.slice(0, 7) ?? '', ALAAN_FROM].sort()[1], [addDays(to, -1).slice(0, 7), nowYm].sort()[0])
  for (let ym = firstTyped; ym <= nowYm && `${ym}-01` < to; ym = nextMonth(ym)) {
    const by = AD_CHANNELS.map((c) => ({ key: c.key, halves: halvesOf(spend, ym, c.key) }))
    for (const line of ['ads_1', 'ads_2'] as HalfLine[]) {
      if (viewDays(ym, line === 'ads_1' ? 'mid' : 'h2').from > today) continue
      gaps.push({
        ym,
        line,
        ads: by.filter((c) => c.halves[line].amount === null).map((c) => c.key),
        alaan: alaan.some((h) => h.ym === ym && h.line === line && !h.recorded),
      })
    }
  }
  /** What's missing in a window: a month's halves (`view`), or whole months. */
  const gapsIn = (s: string | null, e: string, chans: AdChannel[], view?: { ym: string; view: MonthView }) => {
    const mine = gaps.filter((g) => (view ? g.ym === view.ym && (view.view === 'end' || (view.view === 'mid') === (g.line === 'ads_1')) : inRange(`${g.ym}-01`, s, e)))
    const ads = mine.filter((g) => g.ads.some((c) => chans.includes(c)))
    const cost = mine.filter((g) => g.alaan)
    const uniq = (xs: string[]) => [...new Set(xs)]
    return {
      out: { ads: uniq(ads.map((g) => g.ym)), alaan: uniq(cost.map((g) => g.ym)) },
      missing: { ads: uniq(ads.map((g) => (view ? g.line : g.ym))), alaan: uniq(cost.map((g) => (view ? g.line : g.ym))) },
    }
  }
  const monthsIn = (s: string | null, e: string, dates: string[]) => {
    if (s === null) return [...new Set(dates.map((d) => d.slice(0, 7)))]
    const list: string[] = []
    for (let ym = s.slice(0, 7); `${ym}-01` < e && ym <= nowYm; ym = nextMonth(ym)) list.push(ym)
    return list
  }
  type View = { ym: string; view: MonthView }
  const feeOf = (v?: View) => (v && v.view !== 'end' ? v.ym : undefined)
  const channelIn = (s: string | null, e: string, ch: AdChannel, view?: View, gapsOf: AdChannel[] = [ch]) => {
    const p = pick(s, e, ch, feeOf(view))
    const g = gapsIn(s, e, gapsOf, view)
    return metricsFor(p.inq, p.jobs, p.spend, SOCIAL.includes(ch), monthsIn(s, e, [...p.jobs.map((j) => j.date), ...p.spend.map((x) => x.charge_date)]), g.out, g.missing)
  }
  const windowOf = (s: string | null, e: string, view?: View): WindowMetrics => {
    const every = AD_CHANNELS.map((c) => c.key)
    const channels = Object.fromEntries(every.map((key) => [key, channelIn(s, e, key, view)])) as Record<AdChannel, ChannelMetrics>
    const p = pick(s, e, undefined, feeOf(view))
    const g = gapsIn(s, e, every, view)
    const all = metricsFor(p.inq, p.jobs, p.spend, false, monthsIn(s, e, [...p.jobs.map((j) => j.date), ...p.spend.map((x) => x.charge_date)]), g.out, g.missing)
    // Blended paid figures: social channels only count paid-ad leads, customers and revenue
    // (organic revenue isn't returned by ad spend), over the months every channel's spend is in.
    const paid = g.out.ads.length ? every.map((key) => channelIn(s, e, key, view, every)) : Object.values(channels)
    all.paidInquiries = sum(paid, (m) => m.paidInquiries)
    all.paidCustomers = sum(paid, (m) => m.paidCustomers)
    all.adRevenue = sum(paid, (m) => m.adRevenue)
    all.cpl = all.adCounted > 0 ? ratio(all.adCounted, all.paidInquiries) : null
    all.cac = all.adCounted > 0 ? ratio(all.adCounted, all.paidCustomers) : null
    all.roas = ratio(all.adRevenue, all.adCounted)
    all.roasInclAgency = all.roas === null ? null : ratio(all.adRevenue, all.adCounted + all.feeCounted)
    return { channels, all }
  }
  const monthOf = (ym: string): MonthHalves => ({
    ym,
    ...(Object.fromEntries(
      MONTH_VIEWS.map((v) => {
        const d = viewDays(ym, v)
        return [v, windowOf(d.from, d.end, { ym, view: v })]
      }),
    ) as Record<MonthView, WindowMetrics>),
    spend: Object.fromEntries(AD_CHANNELS.map((c) => [c.key, halvesOf(spend, ym, c.key)])) as MonthHalves['spend'],
  })
  return { today, leadsIn, jobsIn, channelIn, windowOf, monthOf }
}

export async function getMarketingOverview(
  range: {
    start: string | null
    end: string
    previous: { start: string; end: string } | null
    year: number
  },
  opts: { jobs?: boolean; month?: boolean; lifetime?: boolean } = {},
): Promise<MarketingOverview> {
  const yearStart = `${range.year}-01-01`
  const yearEnd = `${range.year + 1}-01-01`
  const from = range.start === null || opts.lifetime ? null : ([range.start, range.previous?.start, yearStart].filter((x): x is string => !!x).sort()[0] ?? null)
  const to = [range.end, yearEnd].sort().reverse()[0]
  const books = await loadBooks(from, to)

  const previousInquiries = range.previous ? books.leadsIn(range.previous.start, range.previous.end).filter((i) => !i.is_returning).length : null

  const trends = {} as MarketingOverview['trends']
  for (const m of ['spend', 'inquiries', 'customers', 'cars', 'conversion', 'cac', 'roas', 'contribution'] as TrendMetric[]) trends[m] = { google: [], tiktok: [], meta: [] }
  for (let mo = 1; mo <= 12; mo++) {
    const s = `${range.year}-${String(mo).padStart(2, '0')}-01`
    const e = mo === 12 ? yearEnd : `${range.year}-${String(mo + 1).padStart(2, '0')}-01`
    const future = s > books.today
    for (const { key } of AD_CHANNELS) {
      const mt = books.channelIn(s, e, key)
      const v = (x: number | null) => (future ? null : x)
      trends.spend[key].push(v(mt.missing.ads.length ? null : mt.adSpend))
      trends.inquiries[key].push(v(mt.inquiries))
      trends.customers[key].push(v(mt.customers))
      trends.cars[key].push(v(mt.cars))
      trends.conversion[key].push(v(mt.conversion === null ? null : mt.conversion * 100))
      trends.cac[key].push(v(mt.cac))
      trends.roas[key].push(v(mt.roas))
      trends.contribution[key].push(v(mt.contribution))
    }
  }

  const periodJobs = opts.jobs
    ? await withReportRefs([...books.jobsIn(range.start, range.end)].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)))
    : []
  return {
    ...books.windowOf(range.start, range.end),
    lifetime: opts.lifetime ? lifetimeOf(books.windowOf(null, addDays(books.today, 1))) : null,
    previousInquiries,
    trends,
    trendYear: range.year,
    halves: opts.month && range.start ? books.monthOf(range.start.slice(0, 7)) : null,
    leads: books
      .leadsIn(range.start, range.end)
      .filter((i) => !i.is_returning)
      .map((i) => ({ date: dubaiDayOf(i.received_at), channel: i.source as AdChannel })),
    jobs: periodJobs,
  }
}

// ── Reports (PDF downloads) ──────────────────────────────────────────────────

/** A line of a report's lead log. */
export interface ReportLead {
  date: string
  phone: string
  quality: LeadQuality | null
  note: string
  cars: number
  revenue: number
  /** The cars it paid for, with the email typed on Stripe. */
  paid: { car: string; email: string | null }[]
  /** A paid car whose inquiry isn't in this period: listed so the totals match, not counted as a lead. */
  jobOnly: boolean
}

/** What the per-day graphs are drawn from. */
export interface DailySeries {
  /** The day each inquiry came in. */
  inquiries: string[]
  jobs: { date: string; revenue: number; cost: number }[]
  /** The period's ad spend, agency fee and other marketing, spread over its days. */
  overhead: number
  /** Contribution profit for the whole period. */
  contribution: number
}

/** Everything one month report needs (1–15, 16–end or Month-End). */
export interface MonthReportData {
  who: ReportWho
  view: MonthView
  halves: MonthHalves
  daily: DailySeries
  /** "All" only: the same per channel, for the three-line pages. */
  series: (DailySeries & { channel: AdChannel })[]
  lifetime: Lifetime
  /** One channel only; empty for "all". */
  leads: ReportLead[]
  comments: ReportComments
}

export async function getMonthReport(who: ReportWho, ym: string, view: MonthView): Promise<MonthReportData> {
  const d = viewDays(ym, view)
  const [books, comments] = await Promise.all([loadBooks(null, [`${nextMonth(ym)}-01`, addDays(dubaiToday(), 1)].sort()[1]), getReportComments(who, ym, view)])
  const ch = who === 'all' ? undefined : who
  const inquiries = books.leadsIn(d.from, d.end, ch).filter((i) => !i.is_returning)
  const jobs = books.jobsIn(d.from, d.end, ch)
  const halves = books.monthOf(ym)
  const now = halves[view]
  const dailyOf = (inq: InquiryView[], js: ChannelJob[], m: ChannelMetrics): DailySeries => ({
    inquiries: inq.map((i) => dubaiDayOf(i.received_at)),
    jobs: js.map((j) => ({ date: j.date, revenue: j.revenue, cost: j.cost?.inspection ?? 0 })),
    overhead: m.adSpend + m.agencyFee + m.otherCosts,
    contribution: m.contribution ?? 0,
  })
  return {
    who,
    view,
    halves,
    daily: dailyOf(inquiries, jobs, ch ? now.channels[ch] : now.all),
    series: ch
      ? []
      : AD_CHANNELS.map((c) => ({
          channel: c.key,
          ...dailyOf(
            inquiries.filter((i) => i.source === c.key),
            jobs.filter((j) => j.channel === c.key),
            now.channels[c.key],
          ),
        })),
    lifetime: lifetimeOf(books.windowOf(null, addDays(books.today, 1)))[who],
    leads: ch ? leadLog(inquiries, jobs) : [],
    comments,
  }
}

/** Each lead with the cars it brought in: the booking it's matched to, else the same phone. */
function leadLog(inquiries: InquiryView[], jobs: ChannelJob[]): ReportLead[] {
  const rows = [...inquiries]
    .sort((a, b) => a.received_at.localeCompare(b.received_at))
    .map((i) => ({ inq: i, row: { date: dubaiDayOf(i.received_at), phone: i.phone, quality: i.quality ?? null, note: i.notes ?? '', cars: 0, revenue: 0, paid: [], jobOnly: false } as ReportLead }))
  const extra: ReportLead[] = []
  for (const j of jobs) {
    const hit = rows.find((r) => r.inq.credited && r.inq.matched_booking?.id === j.id) ?? (j.phone ? rows.find((r) => r.inq.phone === j.phone) : undefined)
    if (hit) {
      hit.row.cars++
      hit.row.revenue += j.revenue
      hit.row.paid.push({ car: j.car, email: j.email })
      continue
    }
    const same = j.phone ? extra.find((x) => x.phone === j.phone) : undefined
    if (same) {
      same.cars++
      same.revenue += j.revenue
      same.paid.push({ car: j.car, email: j.email })
      continue
    }
    const lead = j.inquiryAt ? dubaiDayOf(j.inquiryAt) : null
    extra.push({
      date: j.date,
      phone: j.phone,
      quality: null,
      note: lead && lead < j.date ? `Inquiry from ${new Date(`${lead}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}` : 'Booked without a logged inquiry',
      cars: 1,
      revenue: j.revenue,
      paid: [{ car: j.car, email: j.email }],
      jobOnly: true,
    })
  }
  return [...rows.map((r) => r.row), ...extra].sort((a, b) => a.date.localeCompare(b.date))
}

/** One channel's month (or all channels') for the quarterly and annual reports; sums add up across months. */
export interface PeriodRecord {
  spend: number
  agency: number
  other: number
  inq: number
  cust: number
  cars: number
  revenue: number
  /** 1 when the month's ad spend is in; CPL, CAC and ROAS are worked out from those months only. */
  adsIn: number
  adCounted: number
  feeCounted: number
  paidInq: number
  paidCust: number
  adRevenue: number
  /** 1 when the ad spend and the Alaan spend are both in; the profit lines count those months only. */
  profitIn: number
  profit: number
  pRevenue: number
  pSpend: number
  pAgency: number
  pOther: number
  pFuel: number
  pComm: number
  pCard: number
  pSalik: number
}
export type PeriodRecords = Record<string, PeriodRecord>

const recordOf = (m: ChannelMetrics): PeriodRecord => ({
  spend: m.adSpend,
  agency: m.agencyFee,
  other: m.otherCosts,
  inq: m.inquiries,
  cust: m.customers,
  cars: m.cars,
  revenue: m.revenue,
  adsIn: m.missing.ads.length ? 0 : 1,
  adCounted: m.adCounted,
  feeCounted: m.feeCounted,
  paidInq: m.paidInquiries,
  paidCust: m.paidCustomers,
  adRevenue: m.adRevenue,
  profitIn: m.missing.ads.length || m.missing.alaan.length ? 0 : 1,
  profit: m.contribution ?? 0,
  pRevenue: m.calc.revenue,
  pSpend: m.calc.adSpend,
  pAgency: m.calc.agencyFee,
  pOther: m.calc.otherCosts,
  pFuel: m.calc.fuel,
  pComm: m.calc.commission,
  pCard: m.calc.cardFees,
  pSalik: m.calc.salik,
})

/** Records by "google|YYYY-MM" … "all|YYYY-MM" for whole years (months with nothing recorded are absent), and the all-time lifetime value. */
export async function getPeriodRecords(fromYear: number, toYear: number): Promise<{ records: PeriodRecords; lifetime: Record<ReportWho, Lifetime> }> {
  const books = await loadBooks(null, [`${toYear + 1}-01-01`, addDays(dubaiToday(), 1)].sort()[1])
  const records: PeriodRecords = {}
  for (let ym = `${fromYear}-01`; ym <= `${toYear}-12` && `${ym}-01` <= books.today; ym = nextMonth(ym)) {
    const w = books.windowOf(`${ym}-01`, `${nextMonth(ym)}-01`)
    for (const [key, m] of [...AD_CHANNELS.map((c) => [c.key, w.channels[c.key]] as const), ['all', w.all] as const])
      if (m.inquiries || m.cars || m.adSpend || m.agencyFee || m.otherCosts) records[`${key}|${ym}`] = recordOf(m)
  }
  return { records, lifetime: lifetimeOf(books.windowOf(null, addDays(books.today, 1))) }
}

/** The CEO's comments on one report (empty when none, or before 053). */
export async function getReportComments(who: ReportWho, ym: string, view: MonthView): Promise<ReportComments> {
  const period = `${ym}:${view}`
  if (IS_DEMO) {
    const { demoState } = await import('./marketing-demo')
    return demoState().comments.get(`${who}|${period}`) ?? NO_COMMENTS
  }
  const supabase = await createClient()
  const { data, error } = await supabase.from('marketing_report_comments').select('lead_quality, lead_note, notes').eq('channel', who).eq('period', period).maybeSingle()
  if (error && !isMissingSchema(error)) console.error('[marketing] report comments failed', error.message)
  if (error || !data) return NO_COMMENTS
  const r = data as { lead_quality: ReportComments['leadQuality']; lead_note: string | null; notes: string | null }
  return { leadQuality: r.lead_quality, leadNote: r.lead_note ?? '', notes: r.notes ?? '' }
}
