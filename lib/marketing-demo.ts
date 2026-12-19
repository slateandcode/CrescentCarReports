import { normalizePhone, type AdAttribution, type AdChannel, type ContactMethod, type FollowUp, type Inquiry, type InquiryEvent, type LostReason, type Source, type SpendCharge } from './marketing-types'
import type { ReportComments, SpendLine } from './marketing-halves'
import type { TravelLeg } from './travel-legs-types'
import { HISTORY_PLAN, historyJobs, historyMonth, historyStore } from './history-demo'

/**
 * Preview-mode (IS_DEMO) marketing data, following the job history
 * (lib/history-demo.ts): the inquiry behind each job that came through a
 * channel (matched to its booking by phone, as Marketing does) and the leads
 * that didn't book — since the inquiry log started (LOG_FROM) — and the ad
 * charges, month by month since the first job. The
 * jobs themselves are the bookings demo's (lib/bookings-demo.ts), so Marketing,
 * P&L and Home count the same revenue. Held in module memory so the server
 * actions can mutate it during a dev session; resets on server restart.
 */

export interface DemoJob {
  id: string
  phone: string
  total: number
  created_at: string
  inspection_date: string
  customer_source: Source | null
  source_attribution: AdAttribution | null
  assigned_inspector: string
  inspector_name: string
  package_name: string
  payment_method: 'online' | 'cash' | 'bank_transfer'
  payment_status: 'paid' | 'manual'
  cash_collected_at: string | null
  report_ref: string | null
  customer_name: string
  car: string
}

interface DemoState {
  inquiries: Inquiry[]
  events: InquiryEvent[]
  spend: SpendCharge[]
  /** Marketing-only jobs: none — every demo job is a booking in lib/bookings-demo.ts (lib/marketing.ts reads those too). */
  bookings: DemoJob[]
  /** Travel legs of marketing-only jobs: none (lib/travel-legs.ts builds the bookings' legs). */
  legs: TravelLeg[]
  customerPhones: string[]
  /** Half-month figures typed on the Ad spend screen (053). */
  typed: { month: string; channel: AdChannel; line: SpendLine; amount_aed: number; entered_as: 'admin' | 'ceo'; entered_at: string }[]
  /** Report comments by "who|YYYY-MM:view". */
  comments: Map<string, ReportComments>
}

function rand(seed: number) {
  let s = seed
  return () => (s = (s * 9301 + 49297) % 233280) / 233280
}

const pick = <T,>(r: () => number, xs: T[]): T => xs[Math.floor(r() * xs.length)]
const dubaiDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(d)
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const daysIn = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()

/**
 * Monthly ad budgets (AED) by months back (index 0 = this month), following the
 * job history's story: Google grows from a small test budget; TikTok and Meta
 * start a few months in. From the jump (HISTORY_PLAN.jumpFrom) the agency takes
 * over Google and the charges follow v591's bank lines instead (section 3 of seed).
 */
const BUDGET: { google: number; tiktok: number; meta: number }[] = [
  { google: 4800, tiktok: 500, meta: 450 },
  { google: 4700, tiktok: 450, meta: 450 },
  { google: 4200, tiktok: 450, meta: 400 },
  { google: 2200, tiktok: 300, meta: 250 },
  { google: 2000, tiktok: 250, meta: 200 },
  { google: 1600, tiktok: 200, meta: 150 },
  { google: 1450, tiktok: 150, meta: 0 },
  { google: 1100, tiktok: 0, meta: 0 },
  { google: 850, tiktok: 0, meta: 0 },
  { google: 650, tiktok: 0, meta: 0 },
]
const AGENCY_FEE = 2500

/** Leads that didn't book, per booked job, by channel (Google converts ~40%, social ~25–30%). */
const NOISE: Record<Source, number> = { google: 1.5, tiktok: 2.6, meta: 2.4, referral: 0.25, other: 0.5 }

/**
 * The inquiry log runs from the story's first month (months back), so the
 * Inquiries / Conversion / CPL charts cover the whole year — under a thousand
 * leads, which lib/marketing.ts re-reads per page.
 */
const LOG_FROM = HISTORY_PLAN.months - 1

function seed(): DemoState {
  const r = rand(42)
  const now = new Date()
  const today = dubaiDay(now)
  const thisMonth = today.slice(0, 7)
  const jobs = historyJobs()
  const inquiries: Inquiry[] = []
  const events: InquiryEvent[] = []
  let n = 0

  const contactFor = (source: Source): ContactMethod =>
    source === 'tiktok'
      ? pick(r, ['tiktok_dm', 'whatsapp'] as ContactMethod[])
      : source === 'meta'
        ? pick(r, ['instagram_dm', 'whatsapp'] as ContactMethod[])
        : pick(r, ['whatsapp', 'whatsapp', 'call'] as ContactMethod[])
  const log = (at: Date, phone: string, source: Source, attribution: AdAttribution | null, followUp: FollowUp | null, lost: boolean, returning: boolean) => {
    const id = `demo-inq-${++n}`
    inquiries.push({
      id,
      received_at: at.toISOString(),
      phone,
      source,
      ad_attribution: attribution,
      contact_method: contactFor(source),
      follow_up: followUp,
      follow_up_note: null,
      outcome: lost ? 'lost' : 'open',
      lost_reason: lost ? pick(r, ['price', 'price', 'timing', 'booked_elsewhere', 'no_reply'] as LostReason[]) : null,
      booking_id: null,
      is_returning: returning,
      notes: null,
      created_by: 'demo-admin',
      created_at: at.toISOString(),
      updated_at: at.toISOString(),
    })
    events.push({ id: `${id}-e0`, inquiry_id: id, kind: 'logged', value: source, note: null, at: at.toISOString(), by: 'demo-admin' })
    if (followUp) events.push({ id: `${id}-e1`, inquiry_id: id, kind: 'follow_up', value: followUp, note: null, at: new Date(at.getTime() + 20 * 60_000).toISOString(), by: 'demo-admin' })
  }

  // 1. The inquiry behind each job that came through a channel (Marketing matches it to the booking by phone).
  const logFrom = `${historyMonth(LOG_FROM)}-01`
  const seen = new Set<string>()
  for (const j of jobs) {
    const phone = normalizePhone(j.phone)
    const returning = seen.has(phone)
    seen.add(phone)
    if (j.date < logFrom) continue
    const source: Source | null = j.source === 'google' || j.source === 'tiktok' || j.source === 'meta' || j.source === 'referral' ? j.source : null
    if (!source) continue
    // Some customers book straight on the website without messaging first.
    if (r() > (source === 'referral' ? 0.5 : source === 'google' ? 0.85 : 0.9)) continue
    const at = new Date(Date.parse(j.createdAt) - (15 + Math.floor(r() * 150)) * 60_000)
    log(at, phone, source, source === 'google' ? null : j.attribution, pick(r, ['called', 'called', 'called', 'prefers_whatsapp'] as FollowUp[]), false, returning)
  }

  // 2. The leads that didn't book: a steady daily flow in proportion to each month's jobs.
  const perMonth = new Map<string, Record<Source, number>>()
  for (const j of jobs) {
    if (j.source === 'alpha' || j.source === 'cashandcars' || j.source === 'direct') continue
    const ym = j.date.slice(0, 7)
    const m = perMonth.get(ym) ?? { google: 0, tiktok: 0, meta: 0, referral: 0, other: 0 }
    m[j.source]++
    perMonth.set(ym, m)
  }
  for (let day = logFrom; day <= today; day = addDays(day, 1)) {
    const ym = day.slice(0, 7)
    const m = perMonth.get(ym)
    if (!m) continue
    // The running month's jobs only cover the days so far.
    const days = ym === thisMonth ? Math.max(1, Number(today.slice(8, 10)) - 1) : daysIn(ym)
    for (const source of ['google', 'tiktok', 'meta', 'referral', 'other'] as Source[]) {
      const expected = (m[source] / days) * NOISE[source]
      const count = Math.floor(expected) + (r() < expected - Math.floor(expected) ? 1 : 0)
      for (let i = 0; i < count; i++) {
        const at = new Date(`${day}T${String(9 + Math.floor(r() * 12)).padStart(2, '0')}:${String(Math.floor(r() * 60)).padStart(2, '0')}:00+04:00`)
        if (at > now) continue
        const ageMin = (now.getTime() - at.getTime()) / 60_000
        // Today's newest leads haven't been called back yet.
        const followUp: FollowUp | null =
          ageMin < 45 ? null : pick(r, ['called', 'called', 'no_answer', 'no_answer', 'prefers_whatsapp', 'not_called_other'] as FollowUp[])
        const social = source === 'tiktok' || source === 'meta'
        const phone = `9715${Math.floor(r() * 10)}${String(1000000 + Math.floor(r() * 8999999))}`
        // No "Other" leads in the demo (Fahad, 2026-10-24): they come in through Google instead.
        // The Other source itself stays supported for real entries.
        log(at, phone, source === 'other' ? 'google' : source, social ? pick(r, ['paid', 'paid', 'organic', 'unsure'] as AdAttribution[]) : null, followUp, followUp !== null && r() < 0.3, false)
      }
    }
  }
  // One of this morning's WhatsApp leads still needs its call-back (Marketing's follow-up badge).
  const morning = new Date(`${today}T09:40:00+04:00`)
  if (now.getTime() - morning.getTime() > 2 * 3_600_000) log(morning, `97155${String(3_100_000 + (n % 800_000))}`, 'google', null, null, false, false)
  // …and one more Google lead came in within the last hour, already called back.
  const recent = new Date(now.getTime() - 50 * 60_000)
  if (dubaiDay(recent) === today) log(recent, `97150${String(2_600_000 + (n % 700_000))}`, 'google', null, 'called', false, false)
  inquiries.sort((a, b) => a.received_at.localeCompare(b.received_at))

  // 3. Ad charges, as the bank shows them (v591 "Google Ads bank charges"): each channel's
  //    ad spend is the sum of these lines. Since the agency (HISTORY_PLAN.jumpFrom) Google
  //    debits about every six days, AED 950–1,150 each (≈ AED 5,000–5,500 a month);
  //    TikTok one top-up a month; Meta two small debits. Before it, the smaller BUDGET above.
  const spend: SpendCharge[] = []
  const charge = (id: string, channel: SpendCharge['channel'], kind: SpendCharge['kind'], date: string, amount: number, reference: string) => {
    if (date > today) return
    spend.push({ id, channel, kind, charge_date: date, amount_aed: amount, reference, created_at: date })
  }
  const fils = (v: number) => Math.round(v * 100) / 100
  const bankRef = (prefix: string) => `${prefix} ${String(100000 + Math.floor(r() * 899999))}`
  for (let back = BUDGET.length - 1; back >= 0; back--) {
    const ym = historyMonth(back)
    const len = daysIn(ym)
    const day = (d: number) => `${ym}-${String(Math.min(d, len)).padStart(2, '0')}`
    const b = BUDGET[back]
    const agency = back <= HISTORY_PLAN.jumpFrom
    const googleDays = agency ? [3, 9, 15, 21, 27] : [3, 10, 17, 24]
    for (const d of googleDays) {
      const amount = agency ? fils(950 + r() * 200) : fils((b.google / googleDays.length) * (0.9 + r() * 0.2))
      charge(`demo-sp-g-${ym}-${d}`, 'google', 'ads', day(d), amount, bankRef('GOOGLE ADS'))
    }
    if (b.tiktok) charge(`demo-sp-t-${ym}`, 'tiktok', 'ads', day(12), agency ? fils(280 + r() * 40) : b.tiktok, bankRef('TIKTOK ADS'))
    if (b.meta) {
      if (agency) for (const d of [8, 22]) charge(`demo-sp-m-${ym}-${d}`, 'meta', 'ads', day(d), fils(210 + r() * 30), bankRef('FACEBK *ADS'))
      else charge(`demo-sp-m-${ym}`, 'meta', 'ads', day(8), b.meta, bankRef('FACEBK *ADS'))
    }
    if (back <= HISTORY_PLAN.jumpFrom) charge(`demo-sp-a-${ym}`, 'google', 'agency_fee', day(1), AGENCY_FEE, 'Monthly retainer')
    // Other marketing (migration 038): a shared design tool, and an ad video now and then.
    if (back <= HISTORY_PLAN.jumpFrom + 1) charge(`demo-sp-s-${ym}`, 'shared', 'other', day(5), 180, 'Canva + stock photos')
    if (back === HISTORY_PLAN.jumpFrom || back === 0) charge(`demo-sp-c-${ym}`, 'google', 'creative', day(5), 450, 'Ad video edit')
  }

  return { inquiries, events, spend, bookings: [], legs: [], customerPhones: [...seen], typed: [], comments: new Map() }
}

export function demoState(): DemoState {
  return historyStore('__crescentMarketingDemoV600', seed)
}
