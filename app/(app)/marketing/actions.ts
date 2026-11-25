'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser, isCeo } from '@/lib/auth'
import { isFinalized, setMonthClose } from '@/lib/month-close'
import { captureMarketingSnapshot, checkPhone, getInquiryDetail, isValidDay, type PhoneCheck } from '@/lib/marketing'
import { syncCloseTasks } from '@/lib/tasks-db'
import {
  SOCIAL,
  SPEND_CHANNELS,
  SPEND_KINDS,
  SPEND_KIND_LABEL,
  needsCallCheck,
  normalizePhone,
  type AdAttribution,
  type ContactMethod,
  type FollowUp,
  type Inquiry,
  type InquiryEvent,
  type InquiryView,
  type LostReason,
  type Outcome,
  type Source,
  type SpendChannel,
  type SpendKind,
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
const FOLLOW_UPS: FollowUp[] = ['called', 'no_answer', 'prefers_whatsapp', 'not_called_other']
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
  adAttribution: AdAttribution | null
  contactMethod: ContactMethod
  followUp: FollowUp | null
  followUpNote?: string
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
  if (input.followUp && !FOLLOW_UPS.includes(input.followUp)) return { ok: false, error: 'Invalid follow-up.' }
  const social = SOCIAL.includes(input.source)
  const attribution = social ? input.adAttribution : null
  if (social && (!attribution || !ATTRIBUTIONS.includes(attribution))) return { ok: false, error: 'Say whether it came from an ad.' }
  // A phone-in lead is already "called"; leads outside the call-back check (needsCallCheck) store none.
  const followUp = input.contactMethod === 'call' ? 'called' : needsCallCheck(input.source, input.contactMethod) ? (input.followUp ?? null) : null
  const note = input.followUpNote?.trim() || null
  if (followUp === 'not_called_other' && !note) return { ok: false, error: 'Add a short reason for not calling.' }

  // Back-logging a past day lands at midday Dubai time; today uses the real time.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const receivedAt =
    isValidDay(input.day) && input.day < today ? new Date(`${input.day}T12:00:00+04:00`).toISOString() : new Date().toISOString()
  const check = await checkPhone(phone, input.source)
  // The 30-day rule holds on the server too (a fast Enter beats the client's check).
  if (check.duplicate && !input.force) {
    return { ok: false, duplicate: check.duplicate, error: 'This number already inquired — update that inquiry or choose “Log anyway”.' }
  }

  const row = {
    received_at: receivedAt,
    phone,
    source: input.source,
    ad_attribution: attribution,
    contact_method: input.contactMethod,
    follow_up: followUp,
    follow_up_note: followUp === 'not_called_other' ? note : null,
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
  // Only a call-back someone chose goes in the history; a phone-in's automatic "called" doesn't.
  if (followUp && input.contactMethod !== 'call') await addEvent(id, 'follow_up', followUp, session.id, row.follow_up_note)
  revalidateMarketing()
  return { ok: true, id }
}

/** One call attempt: sets the current follow-up and appends to the timeline. */
export async function logFollowUp(id: string, followUp: FollowUp, note?: string): Promise<MarketingResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can update inquiries.' }
  if (!FOLLOW_UPS.includes(followUp)) return { ok: false, error: 'Invalid follow-up.' }
  const n = note?.trim() || null
  if (followUp === 'not_called_other' && !n) return { ok: false, error: 'Add a short reason for not calling.' }
  const patch = { follow_up: followUp, follow_up_note: followUp === 'not_called_other' ? n : null }
  const res = await patchInquiry(id, patch)
  if (!res.ok) return res
  await addEvent(id, 'follow_up', followUp, session.id, patch.follow_up_note)
  revalidateMarketing()
  return { ok: true }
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

// ── Spend ────────────────────────────────────────────────────────────────────

/** "October 2026" for a YYYY-MM. */
const monthName = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/** A finalized month's spend is locked (v591 Finalize month): its charges can't be added or deleted. */
async function lockedError(day: string): Promise<string | null> {
  const ym = day.slice(0, 7)
  return (await isFinalized('marketing', ym)) ? `${monthName(ym)} is finalized — reopen it first.` : null
}

export interface NewCharge {
  channel: SpendChannel
  kind: SpendKind
  chargeDate: string
  amount: number
  reference?: string
}

export async function addSpendCharge(input: NewCharge): Promise<MarketingResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can add charges.' }
  if (!SPEND_CHANNELS.some((c) => c.key === input.channel)) return { ok: false, error: 'Pick a channel.' }
  if (!(Object.keys(SPEND_KIND_LABEL) as SpendKind[]).includes(input.kind)) return { ok: false, error: 'Invalid charge type.' }
  if (!SPEND_KINDS[input.channel].includes(input.kind)) {
    return {
      ok: false,
      error:
        input.channel === 'shared'
          ? 'A shared cost is creative / content or other marketing.'
          : input.kind === 'agency_fee'
            ? 'Only Google has an agency fee.'
            : 'TikTok and Meta track ad charges only — log other costs under Shared.',
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.chargeDate)) return { ok: false, error: 'Pick the charge date.' }
  const locked = await lockedError(input.chargeDate)
  if (locked) return { ok: false, error: locked }
  const amount = Math.round(Number(input.amount) * 100) / 100
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) return { ok: false, error: 'Enter the amount in AED.' }
  const row = { channel: input.channel, kind: input.kind, charge_date: input.chargeDate, amount_aed: amount, reference: input.reference?.trim().slice(0, 140) || null, created_by: session.id }
  if (IS_DEMO) {
    ;(await demo()).spend.push({ id: uid(), created_at: new Date().toISOString(), ...row })
  } else {
    const supabase = await createClient()
    const { error } = await supabase.from('marketing_spend').insert(row)
    // A check violation on the new kinds / Shared: migration 038 isn't applied yet.
    if (error?.code === '23514' && (input.channel === 'shared' || input.kind === 'creative' || input.kind === 'other')) {
      return { ok: false, error: 'Creative, other and shared costs need the database update 038_marketing_parity — ask your developer to apply it.' }
    }
    if (error?.message?.includes('MONTH_FINALIZED')) return { ok: false, error: (await lockedError(input.chargeDate)) ?? 'That month is finalized — reopen it first.' }
    if (error) return { ok: false, error: 'Could not save the charge.' }
  }
  revalidateMarketing()
  return { ok: true }
}

export async function deleteSpendCharge(id: string): Promise<MarketingResult> {
  if (!(await requireAdminSession())) return { ok: false, error: 'Only admins can delete charges.' }
  if (IS_DEMO) {
    const s = await demo()
    const row = s.spend.find((x) => x.id === id)
    const locked = row ? await lockedError(row.charge_date) : null
    if (locked) return { ok: false, error: locked }
    s.spend = s.spend.filter((x) => x.id !== id)
  } else {
    const supabase = await createClient()
    const { error } = await supabase.from('marketing_spend').delete().eq('id', id)
    // The database refuses deleting from a finalized month (migration 046).
    if (error?.message?.includes('MONTH_FINALIZED')) return { ok: false, error: 'That month is finalized — reopen it first.' }
    if (error) return { ok: false, error: 'Could not delete the charge.' }
  }
  revalidateMarketing()
  return { ok: true }
}

// ── Finalize month (v591) ────────────────────────────────────────────────────

/**
 * Finalize (or reopen) a month's marketing: locks its bank charges, agency fee and
 * other marketing spend. Inquiry logging stays open — leads keep arriving and being
 * followed up after month-end. Finalizing also freezes the month's spend figures;
 * reopening discards them. CEO only; lib/month-close.ts holds the state (preview
 * mode only for now — the live app needs a month_close table).
 */
export async function setMarketingMonthClose(month: string, finalized: boolean): Promise<MarketingResult> {
  const session = await getSessionUser()
  if (!isCeo(session)) return { ok: false, error: 'Only the CEO can finalize or reopen a month.' }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { ok: false, error: 'Pick a month.' }
  // Freezes the month's spend for P&L / Home (lib/marketing.ts); a month already finalized keeps its first snapshot.
  const was = await isFinalized('marketing', month)
  const snapshot = finalized && !was ? await captureMarketingSnapshot(month) : null
  const r = await setMonthClose('marketing', month, finalized, session!.profile.full_name, snapshot)
  if (!r.ok) return { ok: false, error: r.error }
  // Ticks / un-ticks the month's "Upload ad spend" task on Home.
  if (was !== finalized) await syncCloseTasks('marketing', month, finalized, isFinalized)
  revalidateMarketing()
  revalidatePath('/pnl')
  revalidatePath('/dashboard')
  return { ok: true }
}
