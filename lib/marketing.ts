import { cache } from 'react'
import { createClient } from '@/lib/supabase/server'
import { assertRead, fetchAll, isMissingSchema } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { getJobCosts, type JobCost } from '@/lib/marketing-costs'
import { getCloseSnapshots, type MarketingSnapshot } from '@/lib/month-close'
import {
  AD_CHANNELS,
  DUPLICATE_WINDOW_DAYS,
  FOLLOW_UP_GRACE_MIN,
  needsCallCheck,
  SOCIAL,
  normalizePhone,
  type AdAttribution,
  type AdChannel,
  type FollowUp,
  type Inquiry,
  type InquiryEvent,
  type InquiryView,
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
function cardPaidOf(b: BookingRow, revenue: number): number {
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
    'id, customer_phone, customer_name, total_price, amount_paid, created_at, inspection_date, payment_status, package_name, car_year, car_make, car_model, report_id, assigned_inspector, inspector:inspector_profiles!assigned_inspector(full_name)'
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

/** A month's spend as it stands now (YYYY-MM), for Finalize to freeze. */
export async function captureMarketingSnapshot(month: string): Promise<MarketingSnapshot> {
  const y = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  const end = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
  const charges = structuredClone(await readLiveSpend(`${month}-01`, end))
  const r2 = (n: number) => Math.round(n * 100) / 100
  const ads = r2(sum(charges.filter((c) => c.kind === 'ads'), (c) => c.amount_aed))
  const total = r2(sum(charges, (c) => c.amount_aed))
  return { charges, ads, agency: r2(total - ads), total }
}

async function readLiveSpend(fromDay: string | null, toDay: string): Promise<SpendCharge[]> {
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
  const now = Date.now()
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
      needs_follow_up:
        needsCallCheck(i.source, i.contact_method) && i.follow_up === null && effective === 'open' && now - Date.parse(i.received_at) > FOLLOW_UP_GRACE_MIN * 60_000,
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

/** Money a set of credited, booked inquiries brought in (each booking once, only when the money is in). */
const moneyOf = (booked: InquiryView[]) =>
  [...new Map(booked.filter((i) => i.matched_booking?.counted).map((i) => [i.matched_booking!.id, i.matched_booking!.total])).values()]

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

export interface FollowUpBreakdown {
  /** Every lead reached by phone (phoned in, or called back) — the funnel's middle step. */
  called: number
  /** Call-back check (needsCallCheck): WhatsApp / DM leads that should be called… */
  checkDue: number
  /** …and how many of them were. */
  checkCalled: number
}

export interface ChannelMetrics {
  inquiries: number
  /** Inquiries that count towards paid CPL (social: 'Paid ad' only). */
  paidInquiries: number
  /** New customers: distinct phones among the channel's paid, completed jobs. */
  customers: number
  /** …of them, paid-ad customers (CAC). */
  paidCustomers: number
  conversion: number | null
  followUp: FollowUpBreakdown
  reached: number | null
  adSpend: number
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
  /** Salik / parking / field extras, AED 15 per car. */
  fieldExtras: number
  /** Fuel + commission + card fees (the mockup's "total inspection cost"). */
  inspectionCost: number
  /** Average inspection cost per car; null with no cars. */
  jobCostPerCar: number | null
  contributionPerCar: number | null
  /** Revenue − ad spend − agency − other marketing − inspection costs − field extras; null with no jobs and no spend. */
  contribution: number | null
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : null)
const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0)
const customerKey = (j: ChannelJob) => j.phone || j.id

/** `jobs`: the channel's paid jobs from new customers in the period, each with its cost. */
function metricsFor(inq: InquiryView[], jobs: ChannelJob[], spend: SpendCharge[], social: boolean): ChannelMetrics {
  const leads = inq.filter((i) => !i.is_returning)
  const paidLeads = social ? leads.filter((i) => i.ad_attribution === 'paid') : leads
  const paidJobs = jobs.filter((j) => j.paid)
  const customers = new Set(jobs.map(customerKey)).size
  const paidCustomers = new Set(paidJobs.map(customerKey)).size
  const revenue = sum(jobs, (j) => j.revenue)
  const adRevenue = sum(paidJobs, (j) => j.revenue)
  const adSpend = sum(spend.filter((s) => s.kind === 'ads'), (s) => s.amount_aed)
  const agencyFee = sum(spend.filter((s) => s.kind === 'agency_fee'), (s) => s.amount_aed)
  const otherCosts = sum(spend.filter((s) => s.kind === 'creative' || s.kind === 'other'), (s) => s.amount_aed)
  const due = leads.filter((i) => needsCallCheck(i.source, i.contact_method))
  const followUp: FollowUpBreakdown = {
    called: leads.filter((i) => i.follow_up === 'called' || i.contact_method === 'call').length,
    checkDue: due.length,
    // Followed up = a call was made, answered or not (the client counts "Called (no answer)").
    checkCalled: due.filter((i) => i.follow_up === 'called' || i.follow_up === 'no_answer').length,
  }
  const cars = jobs.length
  const fuel = sum(jobs, (j) => j.cost?.fuel ?? 0)
  const commission = sum(jobs, (j) => j.cost?.commission ?? 0)
  const cardFees = sum(jobs, (j) => j.cost?.cardFee ?? 0)
  const fieldExtras = sum(jobs, (j) => j.cost?.fieldExtras ?? 0)
  const inspectionCost = fuel + commission + cardFees
  const marketing = adSpend + agencyFee + otherCosts
  const contribution = cars || marketing ? revenue - marketing - inspectionCost - fieldExtras : null
  return {
    inquiries: leads.length,
    paidInquiries: paidLeads.length,
    customers,
    paidCustomers,
    conversion: ratio(customers, leads.length),
    followUp,
    reached: ratio(followUp.called, leads.length),
    adSpend,
    agencyFee,
    otherCosts,
    revenue,
    adRevenue,
    aov: ratio(revenue, cars),
    cpl: adSpend > 0 ? ratio(adSpend, paidLeads.length) : null,
    cac: adSpend > 0 ? ratio(adSpend, paidCustomers) : null,
    roas: ratio(adRevenue, adSpend),
    roasInclAgency: ratio(adRevenue, adSpend + agencyFee),
    cars,
    km: sum(jobs, (j) => j.cost?.km ?? 0),
    estimatedCars: jobs.filter((j) => j.cost?.kmEstimated).length,
    fuel,
    commission,
    cardFees,
    fieldExtras,
    inspectionCost,
    jobCostPerCar: ratio(inspectionCost, cars),
    contributionPerCar: contribution === null ? null : ratio(contribution, cars),
    contribution,
  }
}

export type TrendMetric = 'spend' | 'inquiries' | 'customers' | 'cars' | 'conversion' | 'cac' | 'roas' | 'contribution'

export interface MarketingOverview {
  channels: Record<AdChannel, ChannelMetrics>
  /** Blended: every channel, plus Shared costs in otherCosts / contribution. */
  all: ChannelMetrics
  /** Shared marketing costs in the period (part of all.otherCosts). */
  sharedCosts: number
  /** Inquiries (all channels, excl. returning) in the previous period, for the delta. */
  previousInquiries: number | null
  /** trends[metric][channel] = 12 monthly values for `trendYear` (null = no data / future). */
  trends: Record<TrendMetric, Record<AdChannel, (number | null)[]>>
  trendYear: number
  /**
   * With `{ jobs: true }`: every job from a new customer in the period (paid or
   * not yet), oldest first, with its cost and report reference.
   */
  jobs: ChannelJob[]
}

export async function getMarketingOverview(
  range: {
    start: string | null
    end: string
    previous: { start: string; end: string } | null
    year: number
  },
  opts: { jobs?: boolean } = {},
): Promise<MarketingOverview> {
  const yearStart = `${range.year}-01-01`
  const yearEnd = `${range.year + 1}-01-01`
  const from = range.start === null ? null : ([range.start, range.previous?.start, yearStart].filter((x): x is string => !!x).sort()[0] ?? null)
  const to = [range.end, yearEnd].sort().reverse()[0]
  // Inquiries a little before the window too: a job early in the window can come from a lead logged just before it.
  const inqFrom = from === null ? null : addDays(from, -90)
  const [inqRows, jobs, spend] = await Promise.all([readInquiries(inqFrom === null ? null : dayStartISO(inqFrom), dayStartISO(to)), readJobs(null), readSpend(from, to)])
  const inq = toViews(inqRows, jobs)
  const today = dubaiToday()
  const inRange = (d: string, s: string | null, e: string) => (s === null || d >= s) && d < e

  const attributed = attribute(jobs, inq).filter((j) => !j.returning && inRange(j.date, from, to))
  // Direct costs for every job inspected so far (fuel, commission, card fees, extras).
  const costs = await getJobCosts(attributed.filter((j) => j.date <= today).map((j) => ({ id: j.id, date: j.date, inspectorId: j.inspectorId, cardPaid: j.counted ? j.cardPaid : 0 })))
  for (const j of attributed) j.cost = costs.get(j.id) ?? null

  const dayOf = dubaiDayOf
  const pick = (s: string | null, e: string, ch?: AdChannel) => ({
    inq: inq.filter((i) => inRange(dayOf(i.received_at), s, e) && (ch ? i.source === ch : isAdChannel(i.source))),
    jobs: attributed.filter((j) => j.counted && inRange(j.date, s, e) && (!ch || j.channel === ch)),
    // A channel's own charges; the blended view adds Shared.
    spend: spend.filter((x) => inRange(x.charge_date, s, e) && (!ch || x.channel === ch)),
  })

  const channels = Object.fromEntries(
    AD_CHANNELS.map(({ key }) => {
      const p = pick(range.start, range.end, key)
      return [key, metricsFor(p.inq, p.jobs, p.spend, SOCIAL.includes(key))]
    }),
  ) as Record<AdChannel, ChannelMetrics>
  const allP = pick(range.start, range.end)
  const all = metricsFor(allP.inq, allP.jobs, allP.spend, false)
  // Blended paid figures: social channels only count paid-ad leads.
  all.paidInquiries = AD_CHANNELS.reduce((a, c) => a + channels[c.key].paidInquiries, 0)
  all.paidCustomers = AD_CHANNELS.reduce((a, c) => a + channels[c.key].paidCustomers, 0)
  all.cpl = all.adSpend > 0 ? ratio(all.adSpend, all.paidInquiries) : null
  all.cac = all.adSpend > 0 ? ratio(all.adSpend, all.paidCustomers) : null
  // ROAS too: organic revenue isn't returned by ad spend.
  all.adRevenue = AD_CHANNELS.reduce((a, c) => a + channels[c.key].adRevenue, 0)
  all.roas = ratio(all.adRevenue, all.adSpend)
  all.roasInclAgency = ratio(all.adRevenue, all.adSpend + all.agencyFee)
  const sharedCosts = sum(allP.spend.filter((s) => s.channel === 'shared'), (s) => s.amount_aed)

  const previousInquiries = range.previous ? pick(range.previous.start, range.previous.end).inq.filter((i) => !i.is_returning).length : null

  const trends = {} as MarketingOverview['trends']
  for (const m of ['spend', 'inquiries', 'customers', 'cars', 'conversion', 'cac', 'roas', 'contribution'] as TrendMetric[]) trends[m] = { google: [], tiktok: [], meta: [] }
  for (let mo = 1; mo <= 12; mo++) {
    const s = `${range.year}-${String(mo).padStart(2, '0')}-01`
    const e = mo === 12 ? yearEnd : `${range.year}-${String(mo + 1).padStart(2, '0')}-01`
    const future = s > today
    for (const { key } of AD_CHANNELS) {
      const p = pick(s, e, key)
      const mt = metricsFor(p.inq, p.jobs, p.spend, SOCIAL.includes(key))
      const v = (x: number | null) => (future ? null : x)
      trends.spend[key].push(v(mt.adSpend))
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
    ? await withReportRefs(attributed.filter((j) => inRange(j.date, range.start, range.end)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)))
    : []
  return { channels, all, sharedCosts, previousInquiries, trends, trendYear: range.year, jobs: periodJobs }
}

/** Day tally for the Inquiries rail + tabs. */
export function tallyDay(inq: InquiryView[]) {
  const by = (s: Source) => inq.filter((i) => i.source === s).length
  return {
    total: inq.length,
    google: by('google'),
    tiktok: by('tiktok'),
    meta: by('meta'),
    referral: by('referral'),
    other: by('other'),
    returning: inq.filter((i) => i.is_returning).length,
    booked: inq.filter((i) => i.effective_outcome === 'booked').length,
    open: inq.filter((i) => i.effective_outcome === 'open').length,
    lost: inq.filter((i) => i.effective_outcome === 'lost').length,
    needsFollowUp: inq.filter((i) => i.needs_follow_up).length,
  }
}

/** Lost reasons over the 30 days ending `day`. */
export async function getLostReasons(day: string) {
  const inq = await readInquiries(dayStartISO(addDays(day, -29)), dayStartISO(addDays(day, 1)))
  const lost = inq.filter((i) => i.outcome === 'lost')
  const count = (r: string) => lost.filter((i) => i.lost_reason === r).length
  return { price: count('price'), timing: count('timing'), booked_elsewhere: count('booked_elsewhere'), no_reply: count('no_reply'), other: count('other') }
}

/** Weekly Google agency update (Mon–Sun week containing `day`): the week's leads and what they became. */
export async function getWeeklyAgencyStats(day: string, channel: AdChannel = 'google') {
  const d = new Date(`${day}T12:00:00+04:00`)
  const monday = addDays(day, -((d.getUTCDay() + 6) % 7))
  const end = addDays(monday, 7)
  const inq = (await views(dayStartISO(monday), dayStartISO(end))).filter((i) => i.source === channel && !i.is_returning)
  const booked = inq.filter((i) => i.effective_outcome === 'booked' && i.credited)
  const money = moneyOf(booked)
  const revenue = money.reduce((a, b) => a + b, 0)
  return {
    weekStart: monday,
    weekEnd: addDays(end, -1),
    leads: inq.length,
    whatsapp: inq.filter((i) => i.contact_method === 'whatsapp').length,
    phone: inq.filter((i) => i.contact_method === 'call').length,
    customers: booked.length,
    conversion: ratio(booked.length, inq.length),
    revenue,
    aov: ratio(revenue, money.length),
  }
}

// ── Google: cars inspected this week (client mockup v285) ────────────────────

export interface GoogleWeekCar {
  bookingId: string
  /** YYYY-MM-DD, the inspection day. */
  date: string
  car: string
  /** The report reference (CCR-…), when the booking is linked to its report. */
  report: string | null
  customer: string
  pkg: string
  inspector: string | null
  revenue: number
}

interface LedgerBooking {
  id: string
  inspection_date: string
  customer_name: string | null
  customer_phone: string | null
  car_year: string | number | null
  car_make: string | null
  car_model: string | null
  package_name: string | null
  total_price: number | null
  amount_paid?: number | null
  payment_status: string | null
  payment_method?: string | null
  cash_collected_at?: string | null
  report_id: string | null
  assigned_inspector: string | null
  source_attribution?: string | null
  deposit_aed?: number | null
  balance_paid_at?: string | null
  inspector?: { full_name: string } | null
}

/**
 * "Cars inspected from Google" for the Mon–Sun week containing `day`: Google
 * Ads jobs (source Google, attribution paid or not recorded) that were
 * inspected that week — report sent, money in, a new customer. It counts
 * INSPECTIONS DONE that week, unlike getWeeklyAgencyStats above, which follows
 * the leads RECEIVED that week to what they became. One booking is one car, so
 * a trainee's shadow report never adds a row.
 */
export async function getGoogleWeekLedger(day: string): Promise<{ weekStart: string; weekEnd: string; cars: GoogleWeekCar[]; total: number }> {
  const d = new Date(`${day}T12:00:00+04:00`)
  const monday = addDays(day, -((d.getUTCDay() + 6) % 7))
  const end = addDays(monday, 7)
  const today = dubaiToday()

  let week: LedgerBooking[] = []
  /** Normalised phones with an inspection before the week (any source). */
  let before = new Set<string>()
  let refs = new Map<string, string>()

  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    const s = demoBookingsState()
    const name = new Map(s.inspectors.map((i) => [i.id, i.full_name]))
    week = s.bookings
      .filter((b) => b.customer_source === 'google' && b.booking_status === 'report_sent' && b.inspection_date >= monday && b.inspection_date < end)
      .map((b) => ({ ...b, inspector: b.assigned_inspector ? { full_name: name.get(b.assigned_inspector) ?? 'Someone' } : null }))
    before = new Set(
      s.bookings.filter((b) => b.booking_status !== 'cancelled' && b.booking_status !== 'pending_payment' && b.inspection_date < monday).map((b) => normalizePhone(b.customer_phone)),
    )
  } else {
    const supabase = await createClient()
    const base =
      'id, inspection_date, customer_name, customer_phone, car_year, car_make, car_model, package_name, total_price, amount_paid, payment_status, report_id, assigned_inspector, inspector:inspector_profiles!assigned_inspector(full_name)'
    const read = (cols: string) =>
      supabase.from('bookings').select(cols).eq('customer_source', 'google').eq('booking_status', 'report_sent').gte('inspection_date', monday).lt('inspection_date', end).order('inspection_date').limit(500)
    // 033 adds attribution and deposits, 024 the payment method: read what exists.
    let res = await read(`${base}, payment_method, cash_collected_at, source_attribution, deposit_aed, balance_paid_at`)
    if (res.error && isMissingSchema(res.error)) res = await read(`${base}, payment_method, cash_collected_at`)
    if (res.error && isMissingSchema(res.error)) res = await read(base)
    assertRead('Bookings', res.error)
    week = (res.data as unknown as LedgerBooking[]) ?? []

    const phones = [...new Set(week.map((b) => normalizePhone(b.customer_phone ?? '')).filter(Boolean))]
    if (phones.length) {
      // Narrow by each phone's last 9 digits (stored phones aren't normalised), then compare normalised.
      const like = phones.map((p) => `customer_phone.ilike.*${p.slice(-9).split('').join('*')}`).join(',')
      const [earlier, reports, linked] = await Promise.all([
        supabase.from('bookings').select('customer_phone').not('booking_status', 'in', '(cancelled,pending_payment)').lt('inspection_date', monday).or(like).limit(2000),
        supabase.from('inspection_reports').select('customer_phone').eq('status', 'completed').lt('inspection_date', monday).or(like).limit(2000),
        supabase.from('inspection_reports').select('id, report_reference').in('id', week.map((b) => b.report_id).filter((x): x is string => !!x)),
      ])
      before = new Set(
        [...((earlier.data as { customer_phone: string }[]) ?? []), ...((reports.data as { customer_phone: string | null }[]) ?? [])].map((r) => normalizePhone(r.customer_phone ?? '')),
      )
      refs = new Map(((linked.data as { id: string; report_reference: string }[]) ?? []).map((r) => [r.id, r.report_reference]))
    }
  }

  const seen = new Set<string>()
  const cars: GoogleWeekCar[] = []
  for (const b of [...week].sort((x, y) => x.inspection_date.localeCompare(y.inspection_date) || x.id.localeCompare(y.id))) {
    // Google Ads: paid attribution, or none recorded (bookings from before the source question).
    if (b.source_attribution === 'organic' || b.source_attribution === 'unsure') continue
    // Money in, by P&L's rule.
    if (!moneyIn(b, today)) continue
    // A new customer: no inspection before this week, and only their first car this week.
    const phone = normalizePhone(b.customer_phone ?? '')
    if (phone && (before.has(phone) || seen.has(phone))) continue
    if (phone) seen.add(phone)
    cars.push({
      bookingId: b.id,
      date: b.inspection_date,
      car: carName(b),
      report: b.report_id ? (refs.get(b.report_id) ?? null) : null,
      customer: b.customer_name || 'Customer',
      pkg: b.package_name || 'Inspection',
      inspector: b.inspector?.full_name ?? null,
      revenue: Math.round(jobRevenue(b) * 100) / 100,
    })
  }
  return { weekStart: monday, weekEnd: addDays(end, -1), cars, total: Math.round(cars.reduce((a, c) => a + c.revenue, 0) * 100) / 100 }
}
