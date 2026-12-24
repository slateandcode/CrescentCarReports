'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser, isCeo } from '@/lib/auth'
import { isFinalized, setMonthClose } from '@/lib/month-close'
import {
  checkPhone,
  dubaiToday,
  getInquiryDetail,
  getMonthReport,
  getPeriodRecords,
  getSpendHalves,
  isValidDay,
  type MonthReportData,
  type Lifetime,
  type PeriodRecords,
  type PhoneCheck,
} from '@/lib/marketing'
import {
  MONTH_VIEWS,
  dueDay,
  isMonth,
  viewDays,
  type HalfLine,
  type MonthView,
  type ReportComments,
  type ReportWho,
  type SpendLine,
} from '@/lib/marketing-halves'
import { syncCloseTasks } from '@/lib/tasks-db'
import {
  AD_CHANNELS,
  SOCIAL,
  normalizePhone,
  type AdAttribution,
  type AdChannel,
  type ContactMethod,
  type Inquiry,
  type InquiryEvent,
  type InquiryView,
  type LeadQuality,
  type LostReason,
  type Outcome,
  type Source,
} from '@/lib/marketing-types'

export interface MarketingResult {
  ok: boolean
  error?: string
  id?: string
  /** createInquiry: the same phone already inquired via this source recently. */
  duplicate?: PhoneCheck['duplicate']
}

const SOURCES: Source[] = ['google', 'tiktok', 'meta', 'referral', 'other']
const CONTACTS: ContactMethod[] = ['whatsapp', 'call', 'tiktok_dm', 'instagram_dm']
const QUALITY: LeadQuality[] = ['good', 'low_intent', 'irrelevant']
const ATTRIBUTIONS: AdAttribution[] = ['paid', 'organic', 'unsure']
const LOST: LostReason[] = ['price', 'timing', 'booked_elsewhere', 'no_reply', 'other']

async function requireAdminSession() {
  const session = await getSessionUser()
  if (!session || session.profile.role !== 'admin') return null
  return session
}

function revalidateMarketing() {
  revalidatePath('/marketing', 'layout')
}

async function demo() {
  const { demoState } = await import('@/lib/marketing-demo')
  return demoState()
}

const uid = () => globalThis.crypto.randomUUID()

async function addEvent(inquiryId: string, kind: InquiryEvent['kind'], value: string | null, by: string, note: string | null = null) {
  const ev = { inquiry_id: inquiryId, kind, value, note, by }
  if (IS_DEMO) {
    ;(await demo()).events.push({ id: uid(), at: new Date().toISOString(), ...ev })
    return
  }
  const supabase = await createClient()
  await supabase.from('marketing_inquiry_events').insert(ev)
}

// ── Reads callable from client components ────────────────────────────────────

export async function checkInquiryPhone(phone: string, source: Source): Promise<PhoneCheck | null> {
  if (!(await requireAdminSession())) return null
  if (!SOURCES.includes(source)) return null
  return checkPhone(phone, source)
}

export async function loadInquiry(id: string): Promise<{ inquiry: InquiryView; events: InquiryEvent[] } | null> {
  if (!(await requireAdminSession())) return null
  return getInquiryDetail(id)
}

// ── Inquiries ────────────────────────────────────────────────────────────────

export interface NewInquiry {
  phone: string
  source: Source
  contactMethod: ContactMethod
  /** YYYY-MM-DD when back-logging an earlier day; omitted = now. */
  day?: string
  /** Log even though the phone already inquired via this source in the window ("Log anyway"). */
  force?: boolean
}

export async function createInquiry(input: NewInquiry): Promise<MarketingResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can log inquiries.' }
  const phone = normalizePhone(input.phone)
  if (!phone) return { ok: false, error: 'Enter a valid phone number.' }
  if (!SOURCES.includes(input.source) || !CONTACTS.includes(input.contactMethod)) return { ok: false, error: 'Pick a source and how they got in touch.' }
  // TikTok / Meta leads come from the ads unless someone says otherwise (changeable in the inquiry's details).
  const attribution: AdAttribution | null = SOCIAL.includes(input.source) ? 'paid' : null

  // Back-logging a past day lands at midday Dubai time; today uses the real time.
  const today = dubaiToday()
  const day = isValidDay(input.day) && input.day < today ? input.day : today
  const receivedAt =
    isValidDay(input.day) && input.day < today ? new Date(`${input.day}T12:00:00+04:00`).toISOString() : new Date().toISOString()
  const check = await checkPhone(phone, input.source)
  // The 30-day rule holds on the server too (a fast Enter beats the client's check).
  if (check.duplicate && !input.force) {
    const sameDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date(check.duplicate.received_at)) === day
    return sameDay
      ? { ok: false, error: `That inquiry is already recorded for this source ${input.day && input.day !== dubaiToday() ? 'on that day' : 'today'}.` }
      : { ok: false, duplicate: check.duplicate, error: 'This number already inquired. Open that inquiry, or log it anyway.' }
  }

  const row = {
    received_at: receivedAt,
    phone,
    source: input.source,
    ad_attribution: attribution,
    contact_method: input.contactMethod,
    follow_up: null,
    follow_up_note: null,
    is_returning: check.returningInspections > 0,
    created_by: session.id,
  }

  let id: string
  if (IS_DEMO) {
    id = uid()
    const now = new Date().toISOString()
    ;(await demo()).inquiries.push({ id, outcome: 'open', lost_reason: null, booking_id: null, notes: null, created_at: now, updated_at: now, ...row })
  } else {
    const supabase = await createClient()
    const { data, error } = await supabase.from('marketing_inquiries').insert(row).select('id').single()
    if (error || !data) return { ok: false, error: 'Could not save the inquiry. Try again.' }
    id = (data as { id: string }).id
  }
  await addEvent(id, 'logged', input.source, session.id)
  revalidateMarketing()
  return { ok: true, id }
}

/** How good the lead was; null clears the rating. */
export async function rateInquiry(id: string, quality: LeadQuality | null): Promise<MarketingResult> {
  if (!(await requireAdminSession())) return { ok: false, error: 'Only admins can update inquiries.' }
  if (quality !== null && !QUALITY.includes(quality)) return { ok: false, error: 'Invalid rating.' }
  const res = await patchInquiry(id, { quality })
  if (res.ok) revalidateMarketing()
  return res
}

export async function setInquiryOutcome(id: string, outcome: Outcome, lostReason?: LostReason | null): Promise<MarketingResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can update inquiries.' }
  if (!['open', 'booked', 'lost'].includes(outcome)) return { ok: false, error: 'Invalid outcome.' }
  const reason = outcome === 'lost' && lostReason && LOST.includes(lostReason) ? lostReason : null
  const res = await patchInquiry(id, { outcome, lost_reason: reason })
  if (!res.ok) return res
  await addEvent(id, 'outcome', reason ? `${outcome}:${reason}` : outcome, session.id)
  revalidateMarketing()
  return { ok: true }
}

export interface InquiryEdit {
  source?: Source
  adAttribution?: AdAttribution | null
  contactMethod?: ContactMethod
  notes?: string
}

export async function updateInquiryDetails(id: string, edit: InquiryEdit): Promise<MarketingResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can update inquiries.' }
  const patch: Partial<Inquiry> = {}
  if (edit.source) {
    if (!SOURCES.includes(edit.source)) return { ok: false, error: 'Invalid source.' }
    patch.source = edit.source
    if (!SOCIAL.includes(edit.source)) patch.ad_attribution = null
  }
  if (edit.adAttribution !== undefined) patch.ad_attribution = edit.adAttribution && ATTRIBUTIONS.includes(edit.adAttribution) ? edit.adAttribution : null
  if (edit.contactMethod) {
    if (!CONTACTS.includes(edit.contactMethod)) return { ok: false, error: 'Invalid contact method.' }
    patch.contact_method = edit.contactMethod
  }
  if (edit.notes !== undefined) patch.notes = edit.notes.trim().slice(0, 2000) || null
  const res = await patchInquiry(id, patch)
  if (!res.ok) return res
  // Notes autosave constantly — only stamp structural edits on the timeline.
  if (edit.source || edit.contactMethod || edit.adAttribution !== undefined) await addEvent(id, 'edit', Object.keys(patch).join(','), session.id)
  revalidateMarketing()
  return { ok: true }
}

export async function deleteInquiry(id: string): Promise<MarketingResult> {
  if (!(await requireAdminSession())) return { ok: false, error: 'Only admins can delete inquiries.' }
  if (IS_DEMO) {
    const s = await demo()
    s.inquiries = s.inquiries.filter((i) => i.id !== id)
    s.events = s.events.filter((e) => e.inquiry_id !== id)
  } else {
    const supabase = await createClient()
    const { error } = await supabase.from('marketing_inquiries').delete().eq('id', id)
    if (error) return { ok: false, error: 'Could not delete the inquiry.' }
  }
  revalidateMarketing()
  return { ok: true }
}

async function patchInquiry(id: string, patch: Partial<Inquiry>): Promise<MarketingResult> {
  if (IS_DEMO) {
    const s = await demo()
    const row = s.inquiries.find((i) => i.id === id)
    if (!row) return { ok: false, error: 'Inquiry not found.' }
    Object.assign(row, patch, { updated_at: new Date().toISOString() })
    return { ok: true }
  }
  const supabase = await createClient()
  const { error, count } = await supabase.from('marketing_inquiries').update(patch, { count: 'exact' }).eq('id', id)
  if (error) return { ok: false, error: 'Could not save. Try again.' }
  if (!count) return { ok: false, error: 'Inquiry not found.' }
  return { ok: true }
}

// ── Ad spend, agency fee (half months) ───────────────────────────────────────

const monthName = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const aedAmount = (v: unknown): number | null => {
  const n = Math.round(Number(v) * 100) / 100
  return typeof v === 'number' && Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? n : null
}

/** Writes typed figures for one month; `amount: null` clears one. The database stamps who and when. */
async function writeTyped(ym: string, as: 'admin' | 'ceo', rows: { channel: AdChannel; line: SpendLine; amount: number | null }[]): Promise<MarketingResult> {
  if (await isFinalized('marketing', ym)) return { ok: false, error: `${monthName(ym)} is finalized. Reopen it first.` }
  const month = `${ym}-01`
  const set = rows.filter((r): r is typeof r & { amount: number } => r.amount !== null)
  const clear = rows.filter((r) => r.amount === null)
  if (IS_DEMO) {
    const s = await demo()
    s.typed = s.typed.filter((t) => !(t.month === month && rows.some((r) => r.channel === t.channel && r.line === t.line)))
    s.typed.push(...set.map((r) => ({ month, channel: r.channel, line: r.line, amount_aed: r.amount, entered_as: as, entered_at: new Date().toISOString() })))
  } else {
    const supabase = await createClient()
    const fail = (e: { code?: string; message: string }): MarketingResult => {
      if (e.message.includes('MONTH_FINALIZED')) return { ok: false, error: `${monthName(ym)} is finalized. Reopen it first.` }
      if (e.code === '42P01' || e.code === 'PGRST205') return { ok: false, error: 'Ad spend needs the database update first (migration 053).' }
      console.error('[marketing] spend not saved', e.message)
      return { ok: false, error: 'Could not save. Try again.' }
    }
    if (set.length) {
      const { error } = await supabase.from('marketing_period_spend').upsert(
        set.map((r) => ({ month, channel: r.channel, line: r.line, amount_aed: r.amount })),
        { onConflict: 'month,channel,line' },
      )
      if (error) return fail(error)
    }
    for (const r of clear) {
      const { error } = await supabase.from('marketing_period_spend').delete().eq('month', month).eq('channel', r.channel).eq('line', r.line)
      if (error) return fail(error)
    }
  }
  revalidateMarketing()
  revalidatePath('/pnl')
  revalidatePath('/dashboard')
  return { ok: true }
}

/**
 * One half's ad spend. The admin sends all three channels once the half is over;
 * the CEO can enter or correct any one of them, at any time.
 */
export async function saveAdSpend(ym: string, line: HalfLine, amounts: Partial<Record<AdChannel, number | null>>): Promise<MarketingResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can enter ad spend.' }
  if (!isMonth(ym) || (line !== 'ads_1' && line !== 'ads_2')) return { ok: false, error: 'Pick a month.' }
  const ceo = isCeo(session)
  const today = dubaiToday()
  if (!ceo && today < dueDay(ym, line)) return { ok: false, error: 'This half isn’t over yet.' }
  if (today < viewDays(ym, line === 'ads_1' ? 'mid' : 'h2').from) return { ok: false, error: 'This half hasn’t started yet.' }
  const rows: { channel: AdChannel; line: HalfLine; amount: number | null }[] = []
  for (const { key, label } of AD_CHANNELS) {
    if (!(key in amounts)) continue
    const raw = amounts[key]
    const amount = raw === null && ceo ? null : aedAmount(raw)
    if (amount === null && !(raw === null && ceo)) return { ok: false, error: `Enter ${label}’s ad spend in AED.` }
    rows.push({ channel: key, line, amount })
  }
  if (!rows.length) return { ok: true }
  const r = await writeTyped(ym, ceo ? 'ceo' : 'admin', rows)
  // Both halves of the month in: the month-end "Upload ad spend" task on Home is done.
  if (r.ok) {
    const complete = async (month: string) => {
      const own = (await getSpendHalves()).filter((h) => h.ym === month)
      return own.length === 2 && own.every((h) => h.sent)
    }
    if (await complete(ym).catch(() => false)) await syncCloseTasks('marketing', ym, true, (_area, m) => complete(m)).catch(() => {})
  }
  return r
}

/** Google's agency fee for a whole month. CEO only (the database refuses anyone else too). */
export async function saveAgencyFee(ym: string, amount: number): Promise<MarketingResult> {
  if (!isCeo(await getSessionUser())) return { ok: false, error: 'Only the CEO can set the agency fee.' }
  if (!isMonth(ym)) return { ok: false, error: 'Pick a month.' }
  const v = aedAmount(amount)
  if (v === null) return { ok: false, error: 'Enter the fee in AED.' }
  return writeTyped(ym, 'ceo', [{ channel: 'google', line: 'agency_fee', amount: v }])
}

// ── Reports ──────────────────────────────────────────────────────────────────

const WHO: ReportWho[] = ['google', 'tiktok', 'meta', 'all']

/** Autosaves the comments printed at the end of a report. CEO only. */
export async function saveReportComments(who: ReportWho, ym: string, view: MonthView, c: ReportComments): Promise<MarketingResult> {
  const session = await getSessionUser()
  if (!isCeo(session)) return { ok: false, error: 'Only the CEO can comment on reports.' }
  if (!WHO.includes(who) || !isMonth(ym) || !MONTH_VIEWS.includes(view)) return { ok: false, error: 'Unknown report.' }
  const quality = c.leadQuality && ['good', 'mixed', 'poor'].includes(c.leadQuality) ? c.leadQuality : null
  const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 2000) : '')
  const row = { leadQuality: quality, leadNote: text(c.leadNote), notes: text(c.notes) }
  if (IS_DEMO) {
    ;(await demo()).comments.set(`${who}|${ym}:${view}`, row)
    return { ok: true }
  }
  const supabase = await createClient()
  const { error } = await supabase
    .from('marketing_report_comments')
    .upsert(
      { channel: who, period: `${ym}:${view}`, lead_quality: row.leadQuality, lead_note: row.leadNote || null, notes: row.notes || null, updated_by: session!.id, updated_at: new Date().toISOString() },
      { onConflict: 'channel,period' },
    )
  return error ? { ok: false, error: 'Could not save the comments.' } : { ok: true }
}

/** The figures for one month report, fresh at the moment it's downloaded. CEO only. */
export async function loadMonthReport(who: ReportWho, ym: string, view: MonthView): Promise<{ ok: true; data: MonthReportData } | { ok: false; error: string }> {
  if (!isCeo(await getSessionUser())) return { ok: false, error: 'Only the CEO can download reports.' }
  if (!WHO.includes(who) || !isMonth(ym) || !MONTH_VIEWS.includes(view)) return { ok: false, error: 'Unknown report.' }
  if (dubaiToday() < viewDays(ym, view).end) return { ok: false, error: 'This report isn’t open yet.' }
  const data = await getMonthReport(who, ym, view)
  const chans: AdChannel[] = who === 'all' ? AD_CHANNELS.map((c) => c.key) : [who]
  const lines: HalfLine[] = view === 'mid' ? ['ads_1'] : view === 'h2' ? ['ads_2'] : ['ads_1', 'ads_2']
  if (chans.some((c) => lines.some((l) => data.halves.spend[c][l].amount === null))) return { ok: false, error: 'Enter the ad spend first.' }
  if (data.halves[view].all.missing.alaan.length) return { ok: false, error: 'Enter the Alaan spend on Operating costs first.' }
  return { ok: true, data }
}

/** Monthly records for a quarterly (two years) or annual (four years) report, and lifetime value. CEO only. */
export async function loadPeriodReport(who: ReportWho, kind: 'quarter' | 'year', year: number): Promise<{ ok: true; records: PeriodRecords; lifetime: Lifetime } | { ok: false; error: string }> {
  if (!isCeo(await getSessionUser())) return { ok: false, error: 'Only the CEO can download reports.' }
  if (!WHO.includes(who) || !Number.isInteger(year) || year < 2020 || year > 2100) return { ok: false, error: 'Unknown report.' }
  const { records, lifetime } = await getPeriodRecords(year - (kind === 'year' ? 3 : 1), year)
  return { ok: true, records, lifetime: lifetime[who] }
}

// ── Reopen a finalized month ─────────────────────────────────────────────────

/**
 * Months are no longer finalized from Marketing (client handover, Dec 2026), but one
 * finalized before then stays locked until the CEO reopens it, so its figures can be
 * corrected. Reopening discards the frozen figures. CEO only.
 */
export async function reopenMarketingMonth(month: string): Promise<MarketingResult> {
  const session = await getSessionUser()
  if (!isCeo(session)) return { ok: false, error: 'Only the CEO can reopen a month.' }
  if (!isMonth(month)) return { ok: false, error: 'Pick a month.' }
  const was = await isFinalized('marketing', month)
  const r = await setMonthClose('marketing', month, false, session!.profile.full_name)
  if (!r.ok) return { ok: false, error: r.error }
  if (was) await syncCloseTasks('marketing', month, false, isFinalized)
  revalidateMarketing()
  revalidatePath('/pnl')
  revalidatePath('/dashboard')
  return { ok: true }
}

/** Keeps this device's address for the ad spend reminder (admin role only; rows are the person's own). */
export async function savePushSubscription(s: { endpoint: string; p256dh: string; auth: string }): Promise<{ ok: boolean; error?: string }> {
  const session = await getSessionUser()
  if (session?.access !== 'manager') return { ok: false, error: 'Reminders are for the admin.' }
  if (![s.endpoint, s.p256dh, s.auth].every((v) => typeof v === 'string' && v.length > 0) || !s.endpoint.startsWith('https://') || s.endpoint.length > 1000)
    return { ok: false, error: 'This browser did not give a valid address.' }
  if (IS_DEMO) return { ok: true }
  const supabase = await createClient()
  const { error } = await supabase.from('push_subscriptions').upsert({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, user_id: session.id }, { onConflict: 'endpoint' })
  return error ? { ok: false, error: 'Could not save. Try again.' } : { ok: true }
}
