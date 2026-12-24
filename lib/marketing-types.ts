import type { ChartColor } from '@/components/home/charts'

/**
 * Business → Marketing shared vocabulary (client + server safe). Values match
 * the CHECK constraints in supabase/migrations/023_marketing.sql (spend kinds
 * and the Shared channel widened by 038_marketing_parity.sql).
 */

export type Source = 'google' | 'tiktok' | 'meta' | 'referral' | 'other'
export type AdChannel = 'google' | 'tiktok' | 'meta'
export type AdAttribution = 'paid' | 'organic' | 'unsure'
export type ContactMethod = 'whatsapp' | 'call' | 'tiktok_dm' | 'instagram_dm'
export type FollowUp = 'called' | 'no_answer' | 'prefers_whatsapp' | 'not_called_other'
export type Outcome = 'open' | 'booked' | 'lost'
/** How good a lead was (053); null = not rated yet. */
export type LeadQuality = 'good' | 'low_intent' | 'irrelevant'
export type LostReason = 'price' | 'timing' | 'booked_elsewhere' | 'no_reply' | 'other'
/** 'creative' / 'other' (Creative / content, Other marketing) need migration 038. */
export type SpendKind = 'ads' | 'agency_fee' | 'creative' | 'other'
/** Where a charge is booked: an ad channel, or 'shared' (038) — the blended total only. */
export type SpendChannel = AdChannel | 'shared'

export interface Inquiry {
  id: string
  received_at: string
  phone: string
  source: Source
  ad_attribution: AdAttribution | null
  contact_method: ContactMethod
  follow_up: FollowUp | null
  follow_up_note: string | null
  outcome: Outcome
  lost_reason: LostReason | null
  booking_id: string | null
  is_returning: boolean
  notes: string | null
  /** Missing before migration 053. */
  quality?: LeadQuality | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface InquiryEvent {
  id: string
  inquiry_id: string
  kind: 'logged' | 'follow_up' | 'outcome' | 'edit'
  value: string | null
  note: string | null
  at: string
  by: string | null
  by_name?: string | null
}

export interface SpendCharge {
  id: string
  channel: SpendChannel
  kind: SpendKind
  charge_date: string
  amount_aed: number
  reference: string | null
  created_at: string
  /** A half-month figure typed on the Ad spend screen (053), standing in for that half's bank charges. */
  typed?: { as: 'admin' | 'ceo'; at: string }
}

/** An inquiry with its computed outcome (auto-booked via a paid booking). */
export interface InquiryView extends Inquiry {
  /** Effective outcome: a stored 'lost' wins; otherwise a matched paid booking makes it 'booked'. */
  effective_outcome: Outcome
  /** `counted`: the money is in by P&L's rules (paid / collected cash / invoiced, inspected by today). */
  matched_booking: { id: string; total: number; counted: boolean } | null
  /** One booking credits ONE inquiry — the latest before it (last touch); false on the others. */
  credited: boolean
  created_by_name: string | null
}

/** An inquiry = one phone per source per this many days; repeats update it. */
export const DUPLICATE_WINDOW_DAYS = 30

export const SOURCES: { key: Source; label: string; color: ChartColor | null }[] = [
  { key: 'google', label: 'Google', color: 'chart-1' },
  { key: 'tiktok', label: 'TikTok', color: 'chart-5' },
  { key: 'meta', label: 'Meta', color: 'chart-7' },
  { key: 'referral', label: 'Referral', color: null },
  { key: 'other', label: 'Other', color: null },
]
export const AD_CHANNELS: { key: AdChannel; label: string; color: ChartColor; note: string }[] = [
  { key: 'google', label: 'Google', color: 'chart-1', note: 'Ads + agency fee' },
  { key: 'tiktok', label: 'TikTok', color: 'chart-5', note: 'Paid ads only' },
  { key: 'meta', label: 'Meta', color: 'chart-7', note: 'Facebook + Instagram, paid ads only' },
]
export const SOCIAL: Source[] = ['tiktok', 'meta']

/**
 * Card processing on card / online payments (v456 marketingSettings). Fuel comes
 * from travel legs, commission from Payroll, Salik & parking from the Alaan
 * statement (lib/marketing-costs.ts).
 */
export const CARD_FEE_RATE = 0.029
/** …plus this much, AED, on every card payment (client update, Dec 2026). */
export const CARD_FEE_FIXED = 1
/** What the payment gateway keeps of a job's card money; nothing on a job not paid by card. */
export const cardFeeOf = (cardPaid: number) => (cardPaid > 0 ? cardPaid * CARD_FEE_RATE + CARD_FEE_FIXED : 0)

export const ATTRIBUTION_LABEL: Record<AdAttribution, string> = { paid: 'Paid ad', organic: 'Organic', unsure: 'Not sure' }
export const CONTACT_LABEL: Record<ContactMethod, string> = {
  whatsapp: 'WhatsApp',
  call: 'Phone',
  tiktok_dm: 'TikTok DM',
  instagram_dm: 'Instagram DM',
}
export const FOLLOW_UP_LABEL: Record<FollowUp, string> = {
  // The client's wording (Reference.html, "Call follow-up").
  called: 'Called',
  no_answer: 'Called (no answer)',
  prefers_whatsapp: 'Not called (prefers WhatsApp)',
  not_called_other: 'Not called (other reason)',
}
export const QUALITIES: { key: LeadQuality; label: string }[] = [
  { key: 'good', label: 'Good' },
  { key: 'low_intent', label: 'Low intent' },
  { key: 'irrelevant', label: 'Irrelevant' },
]
export const QUALITY_LABEL = Object.fromEntries(QUALITIES.map((q) => [q.key, q.label])) as Record<LeadQuality, string>
export const LOST_LABEL: Record<LostReason, string> = {
  price: 'Price',
  timing: 'Timing',
  booked_elsewhere: 'Booked elsewhere',
  no_reply: 'No reply',
  other: 'Other',
}

export const sourceLabel = (s: Source) => SOURCES.find((x) => x.key === s)!.label
export const sourceColor = (s: Source) => SOURCES.find((x) => x.key === s)!.color

/**
 * UAE-aware phone normalisation to digits with country code: accepts
 * "050 123 4567", "+971 50 123 4567", "00971501234567", "501234567".
 * Returns '' when it cannot be a phone number.
 */
export function normalizePhone(input: string): string {
  let d = (input ?? '').replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.startsWith('9710')) d = '971' + d.slice(4)
  else if (d.startsWith('0')) d = '971' + d.slice(1)
  else if (d.length === 9 && d.startsWith('5')) d = '971' + d
  return d.length >= 7 && d.length <= 15 ? d : ''
}

/** "+971 50 123 4567" for UAE mobiles; "+<digits>" otherwise. */
export function formatPhone(digits: string): string {
  const m = digits.match(/^971(5\d)(\d{3})(\d{4})$/)
  if (m) return `+971 ${m[1]} ${m[2]} ${m[3]}`
  return digits ? `+${digits}` : ''
}
