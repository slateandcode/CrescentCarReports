import type { PackageType } from './report-types'
import { isB2B } from './b2b-accounts'

// ════════════════════════════════════════════════════════════════════════
// Booking domain types — mirror the `bookings` table in
// supabase/migrations/006_bookings.sql (the source of truth for the booking
// system shared with the public Crescent Car Checks website).
// ════════════════════════════════════════════════════════════════════════

/**
 * A start time, 'HH:mm' on the quarter hour (Asia/Dubai). Migration 032 moved
 * bookings off the five fixed slots (D3): any quarter hour is valid; the
 * website still offers its five (WEBSITE_SLOTS), which are quarter hours too.
 */
export type SlotTime = string

/**
 * Simplified 4-stage pipeline (June 2026 follow-up):
 *   New → Confirmed → In Progress → Completed   (+ Cancelled / Refunded)
 * plus the internal `pending_payment` hold (pre-payment, never a managed stage).
 *
 * DB values are kept stable from migration 006 — only the labels changed and
 * the old `report_in_progress` was merged into `inspection_in_progress`
 * ("In Progress"). See STATUS_LABELS for the value→label mapping.
 * 'cancelled' covers Cancelled AND Refunded (payment_status says which).
 */
export type BookingStatus =
  | 'pending_payment'
  | 'paid_new'
  | 'time_confirmed'
  | 'inspection_in_progress'
  | 'report_sent'
  | 'cancelled'

/** 'manual' = added by an admin, paid outside Stripe (cash/transfer/WhatsApp). */
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded' | 'manual'

export type DistanceClass = 'normal' | 'long'

export type ParkingType = 'showroom' | 'outdoor' | 'home'

/** Row shape of public.bookings. The text `id` IS the customer-facing reference (CCB-7F3K2Q). */
export interface Booking {
  id: string
  created_at: string
  updated_at: string

  customer_name: string
  customer_phone: string
  customer_email: string | null

  emirate: string
  distance_class: DistanceClass
  address: string
  location_lat: number | null
  location_lng: number | null
  parking_type: ParkingType | null
  additional_notes: string | null

  car_make: string
  car_model: string
  car_year: string
  vin: string | null
  plate_number: string | null

  inspection_date: string // 'yyyy-MM-dd'
  slot_time: SlotTime

  package_id: PackageType
  package_name: string
  package_price: number
  travel_fee: number
  total_price: number

  // ── Actual payment, after a Stripe promotion code (migration 017) ──
  // IMPORTANT: amount_paid and discount_amount are in FILS (1 AED = 100 fils),
  // NOT AED like the price columns above — a percentage code can yield a
  // fractional-AED amount, so they're stored fils-exact. Use aedFromFils() to
  // display, and NEVER sum them against the AED columns. NULL on older / manual
  // bookings → fall back to total_price.
  /** What Stripe actually charged after a promo code, in FILS (NULL = unknown). */
  amount_paid: number | null
  /** Promotion-code saving in FILS (NULL or 0 = no code used). */
  discount_amount: number | null
  /** Promotion code the customer entered, e.g. 'CRESCENT50' (NULL = none). */
  promo_code: string | null

  stripe_session_id: string | null
  stripe_payment_intent_id: string | null
  payment_status: PaymentStatus
  booking_status: BookingStatus

  hold_expires_at: string | null
  paid_at: string | null
  cancelled_at: string | null

  assigned_inspector: string | null
  report_id: string | null
  admin_notes: string | null
  manual_booking: boolean
  created_by: string | null

  google_calendar_event_id: string | null

  // ── Migration 024 (optional until it's applied everywhere) ──
  payment_method?: BookingPaymentMethod
  cash_collected_at?: string | null
  cash_collected_by?: string | null
  customer_source?: BookingSource | null

  // ── Migration 032 (scheduling engine) ──
  /**
   * Pending payment: the tentative inspector it's drawn on (v591 — it reserves
   * nothing); once paid, the provisional inspector dispatch prefers.
   */
  hold_inspector?: string | null
  /** When the pending request was last placed at its current time (a move restarts it). */
  hold_created_at?: string | null
  /** When the payment link was first sent (never reset). */
  payment_link_sent_at?: string | null
  timing_mode?: TimingMode | null
  original_inspection_date?: string | null
  original_slot_time?: string | null
  flexible_consent_at?: string | null
  /** Paid / confirmed but automatic dispatch couldn't place it. */
  dispatch_review_reason?: string | null
  assigned_at?: string | null
  /** NULL with assigned_at set = automatic dispatch. */
  assigned_by?: string | null

  // ── Migration 033 (payments) ──
  deposit_aed?: number | null
  balance_paid_at?: string | null
  balance_method?: 'online' | 'cash' | null
  /** Cash actually taken on site (AED): the price on a cash job, the balance on a deposit job. */
  cash_collected_amount?: number | null
  manual_payment_confirmed_at?: string | null
  manual_payment_confirmed_by?: string | null
  seller_phone?: string | null
  location_url?: string | null
  details_submitted_at?: string | null
  source_attribution?: SourceAttribution | null
  source_detail?: string | null

  // ── Migration 035 (cash custody) ──
  /** The CEO received this job's cash (stage 2) — "Reconciled" / deposit "Paid in full". */
  cash_reconciled_at?: string | null

  // ── Migration 040 (walk-in jobs) ──
  /** Created implicitly by a report started without a booking (D1). */
  walk_in?: boolean
}

/** v456 order: Online → Bank transfer → Cash → Deposit → Invoice. */
export type BookingPaymentMethod = 'online' | 'bank_transfer' | 'cash' | 'deposit' | 'invoice'
/** 'alpha' / 'cashandcars' = a B2B account's job (lib/b2b-accounts.ts). 'cashandcars' needs the live check widened (BACKEND_CONNECTION_PLAN §0.2). */
export type BookingSource = 'google' | 'tiktok' | 'meta' | 'referral' | 'alpha' | 'cashandcars' | 'direct' | 'other'
export type SourceAttribution = 'paid' | 'organic' | 'unsure'
/** How the customer asked for the time (Quick Availability). */
export type TimingMode = 'exact' | 'asap' | 'window' | 'any'

/** Booking joined with its assigned inspector (list/detail views). */
export interface BookingWithInspector extends Booking {
  inspector?: { id: string; full_name: string } | null
}

/** The website's five slots → display label (self-serve checkout + slot blocks). */
export const SLOTS: Record<string, string> = {
  '09:30': '9:30 AM',
  '11:45': '11:45 AM',
  '14:00': '2:00 PM',
  '16:15': '4:15 PM',
  '18:30': '6:30 PM',
}

/** The website's five slots in day order. */
export const SLOT_TIMES = Object.keys(SLOTS) as SlotTime[]
export const WEBSITE_SLOTS = SLOT_TIMES

/** 'HH:mm' on the quarter hour? */
export const isQuarterHour = (v: string) => /^([01]\d|2[0-3]):(00|15|30|45)$/.test(v)

/** minutes → 'HH:mm'. */
export function minutesToHm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
}

/** Display label for any start time ('14:15' → '2:15 PM'). */
export const timeLabel = (hm: string) => formatMinutes(hmToMinutes(hm))

/** Value→label for the 4-stage pipeline. The DB values are historical (006);
 *  the labels are what the admin sees. */
export const STATUS_LABELS: Record<BookingStatus, string> = {
  pending_payment: 'Pending Payment',
  paid_new: 'New',
  time_confirmed: 'Confirmed',
  inspection_in_progress: 'In Progress',
  report_sent: 'Completed',
  cancelled: 'Cancelled / Refunded',
}

export const BOOKING_STATUSES = Object.keys(STATUS_LABELS) as BookingStatus[]

/** Statuses offered as list filters — excludes the internal `pending_payment`
 *  hold, which is transient and never managed from the list. */
export const FILTERABLE_STATUSES = BOOKING_STATUSES.filter(
  (s) => s !== 'pending_payment',
) as BookingStatus[]

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: 'Pending',
  paid: 'Paid',
  failed: 'Failed',
  refunded: 'Refunded',
  manual: 'Manual (offline)',
}

/** Long-distance emirates: AED 100 flat travel fee, 9:30 AM slot only (blocks 9:30 + 11:45). */
export const LONG_DISTANCE_EMIRATES = ['Abu Dhabi', 'Ras Al Khaimah', 'Fujairah', 'Al Ain'] as const

/** Flat travel fee for long-distance emirates (kept per the client brief). */
export const TRAVEL_FEE_AED = 100

export function isLongDistance(emirate: string): boolean {
  return (LONG_DISTANCE_EMIRATES as readonly string[]).includes(emirate)
}

/**
 * Google Maps link for a booking location: exact pin when coordinates were
 * captured by the website, otherwise a search on "address, emirate".
 */
export function googleMapsUrl(
  b: Pick<Booking, 'location_lat' | 'location_lng' | 'address' | 'emirate'>,
): string {
  if (b.location_lat != null && b.location_lng != null) {
    return `https://www.google.com/maps?q=${b.location_lat},${b.location_lng}`
  }
  const where = b.emirate && !b.address.toLowerCase().includes(b.emirate.toLowerCase()) ? `${b.address}, ${b.emirate}` : b.address
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(where)}`
}

/** Turn-by-turn in Waze: the exact pin when there is one, else a search. */
export function wazeUrl(b: Pick<Booking, 'location_lat' | 'location_lng' | 'address' | 'emirate'>): string {
  if (b.location_lat != null && b.location_lng != null) return `https://waze.com/ul?ll=${b.location_lat},${b.location_lng}&navigate=yes`
  return `https://waze.com/ul?q=${encodeURIComponent([b.address, b.emirate, 'UAE'].filter(Boolean).join(', '))}&navigate=yes`
}

/**
 * Formats a FILS money value (amount_paid / discount_amount) as an AED string.
 * Shows up to 2 decimals only when a percentage code left a fractional amount
 * (whole dirhams stay clean). Returns '—' for NULL. Mirrors the website's aed().
 */
export function aedFromFils(fils: number | null | undefined): string {
  if (fils == null) return '—'
  const aed = fils / 100
  return `AED ${Number.isInteger(aed) ? aed : aed.toFixed(2)}`
}

/** True when a booking was paid with a promotion-code discount worth surfacing. */
export function hasDiscount(b: Pick<Booking, 'discount_amount'>): boolean {
  return b.discount_amount != null && b.discount_amount > 0
}

/**
 * Single gate for the discounted-price UI: a real discount AND a known paid
 * amount. Both the list card and the detail page use this so they can never
 * disagree (e.g. show a struck price on one view and a blank "—" on the other).
 */
export function showsDiscount(b: Pick<Booking, 'discount_amount' | 'amount_paid'>): boolean {
  return hasDiscount(b) && b.amount_paid != null
}

/**
 * Pending payment (v591): an unpaid card / deposit / bank-transfer booking
 * whose time is still ahead. It reserves NOTHING — no countdown, no hold. Two
 * of them on the same capacity are "First Paid Wins": the first successful
 * payment gets the time, the other is offered another one.
 */
export function isPendingPayment(b: Pick<Booking, 'booking_status' | 'paid_at' | 'inspection_date' | 'slot_time'>, now = Date.now()): boolean {
  return b.booking_status === 'pending_payment' && !b.paid_at && dubaiInstant(b.inspection_date, b.slot_time) > now
}

/** Epoch ms of a Dubai calendar date + 'HH:mm' (Dubai is UTC+4, no DST). */
export function dubaiInstant(date: string, hm: string): number {
  return Date.parse(`${date}T${hm.length === 5 ? hm : '00:00'}:00+04:00`)
}

/** Deposit booking: the balance still owed after the deposit (AED), 0 when settled. */
export function balanceDue(b: Pick<Booking, 'payment_method' | 'deposit_aed' | 'total_price' | 'paid_at' | 'balance_paid_at'>): number {
  if (b.payment_method !== 'deposit' || !b.paid_at || b.balance_paid_at) return 0
  return Math.max(0, b.total_price - (b.deposit_aed ?? 0))
}

/** What the customer pays on the link right now (AED). */
export function dueNow(b: Pick<Booking, 'payment_method' | 'deposit_aed' | 'total_price' | 'paid_at' | 'balance_paid_at'>): number {
  if (!b.paid_at) return b.payment_method === 'deposit' ? (b.deposit_aed ?? b.total_price) : b.total_price
  return balanceDue(b)
}

// ════════════════════════════════════════════════════════════════════════
// Bookings v2 (board / assign / schedule / finish booking)
//
// Every v2 view works in MINUTES FROM MIDNIGHT (Dubai) + a duration, never in
// slot keys directly — jobStartMin() is the single place that maps today's
// fixed slots onto that scale. When bookings move to free times, only that
// function and BOOKABLE_TIMES change; the board, timeline and dispatch rules
// keep working.
// ════════════════════════════════════════════════════════════════════════

/**
 * What the job is, for duration + labels. 'alpha' / 'cashandcars' = Premium for
 * a B2B account — billed in its batch, and Khalid's only (v456; Cash & Cars
 * follows Alpha, Fahad 2026-10-31).
 */
export type BookingJobType = 'standard' | 'premium' | 'supercar' | 'alpha' | 'cashandcars'

export const JOB_TYPE_LABELS: Record<BookingJobType, string> = {
  standard: 'Standard',
  premium: 'Premium',
  supercar: 'Supercar',
  alpha: 'Alpha',
  cashandcars: 'Cash & Cars',
}

/**
 * How long a job holds the calendar, minutes. Supercar: 2 h at the car + 30 min
 * for the report. The database has its own copy — booking_minutes(), migration 058.
 */
export const JOB_MINUTES: Record<BookingJobType, number> = {
  standard: 90,
  premium: 90,
  supercar: 150,
  alpha: 120,
  cashandcars: 120,
}

/** Target jobs per inspector per day ("Khalid 2 of 4 left"). */
export const DAILY_JOB_TARGET = 4

export function jobTypeOf(b: Pick<Booking, 'package_id' | 'customer_source'>): BookingJobType {
  if (isB2B(b.customer_source)) return b.customer_source
  if (b.package_id === 'supercar') return 'supercar'
  return b.package_id === 'standard' ? 'standard' : 'premium'
}

/** Minutes from midnight for a 'HH:mm' value. */
export function hmToMinutes(hm: string): number {
  const [h, m] = hm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

/** Start of a booking in minutes from midnight (today: its fixed slot). */
export function jobStartMin(b: Pick<Booking, 'slot_time'>): number {
  return hmToMinutes(b.slot_time)
}

/** 870 → '2:30 PM'. */
export function formatMinutes(min: number): string {
  const h24 = Math.floor(min / 60) % 24
  const m = min % 60
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(m).padStart(2, '0')} ${h24 < 12 ? 'AM' : 'PM'}`
}

/**
 * Times a booking can be made at: every quarter hour from 9:30 AM to 9:00 PM
 * (v456 — 9:30 is the earliest anywhere; Dubai's earliest is 10:00, which the
 * engine enforces per area).
 */
export const BOOKABLE_TIMES: SlotTime[] = Array.from({ length: (21 * 60 - 570) / 15 + 1 }, (_, i) => minutesToHm(570 + i * 15))

export const PAYMENT_METHOD_LABELS: Record<BookingPaymentMethod, string> = {
  online: 'Online / card',
  bank_transfer: 'Bank transfer',
  cash: 'Cash',
  deposit: 'Deposit',
  invoice: 'Invoice / B2B',
}
export const PAYMENT_METHODS = Object.keys(PAYMENT_METHOD_LABELS) as BookingPaymentMethod[]

/** Methods that stay Pending payment until the funds are confirmed (v591 — they reserve nothing meanwhile). */
export const PENDING_METHODS: BookingPaymentMethod[] = ['online', 'bank_transfer', 'deposit']
export const isPendingMethod = (m: BookingPaymentMethod | null | undefined) => PENDING_METHODS.includes(m ?? 'online')

/** Deposit presets (AED). The deposit must be above 0 and below the price. */
export const DEPOSIT_PRESETS = [50, 100] as const
export const DEFAULT_DEPOSIT_AED = 100

export const SOURCE_LABELS: Record<BookingSource, string> = {
  google: 'Google Ads',
  tiktok: 'TikTok',
  meta: 'Instagram / Facebook',
  referral: 'Referral',
  alpha: 'Alpha Worldwide',
  cashandcars: 'Cash & Cars',
  direct: 'Direct / returning',
  other: 'Other',
}

/**
 * Where the customer found Crescent, in the client's v456 list. Stored as the
 * channel (customer_source) + paid/organic (source_attribution), the way
 * Marketing stores inquiries, so paid-ad ROAS keeps counting paid only.
 * `detail` = the follow-up question that option needs.
 */
export const SOURCE_OPTIONS: { key: string; label: string; source: BookingSource; attribution: SourceAttribution | null; detail?: string }[] = [
  { key: 'google_ads', label: 'Google Ads', source: 'google', attribution: 'paid' },
  { key: 'google_organic', label: 'Google Organic / Search', source: 'google', attribution: 'organic' },
  { key: 'tiktok_ads', label: 'TikTok Ads', source: 'tiktok', attribution: 'paid' },
  { key: 'tiktok_organic', label: 'TikTok Organic', source: 'tiktok', attribution: 'organic' },
  { key: 'meta_ads', label: 'Meta / Instagram Ads', source: 'meta', attribution: 'paid' },
  { key: 'instagram_organic', label: 'Instagram Organic', source: 'meta', attribution: 'organic' },
  { key: 'referral', label: 'Referral', source: 'referral', attribution: null, detail: 'Who referred them?' },
  { key: 'direct', label: 'Direct / WhatsApp', source: 'direct', attribution: null },
  // One option per B2B account (lib/b2b-accounts.ts) — the account is the answer, so no follow-up question.
  { key: 'alpha', label: 'Alpha Worldwide (B2B)', source: 'alpha', attribution: null },
  { key: 'cashandcars', label: 'Cash & Cars (B2B)', source: 'cashandcars', attribution: null },
  { key: 'other', label: 'Other', source: 'other', attribution: null, detail: 'Where exactly did they find us?' },
]

/**
 * A `?source=` hand-off (Marketing → Bookings) to a source option: an option
 * key ("google_ads"), else a bare channel ("google") with an optional
 * paid / organic tag. Null when it matches nothing.
 */
export function sourceOptionFromParam(value: string | undefined, attribution?: string): (typeof SOURCE_OPTIONS)[number] | null {
  if (!value) return null
  const byKey = SOURCE_OPTIONS.find((o) => o.key === value)
  if (byKey) return byKey
  const same = SOURCE_OPTIONS.filter((o) => o.source === value)
  return same.find((o) => o.attribution === attribution) ?? same[0] ?? null
}

/** The option a booking's source + attribution corresponds to (null when unknown). */
export function sourceOptionOf(b: Pick<Booking, 'customer_source' | 'source_attribution'>): (typeof SOURCE_OPTIONS)[number] | null {
  if (!b.customer_source) return null
  const same = SOURCE_OPTIONS.filter((o) => o.source === b.customer_source)
  return same.find((o) => o.attribution === (b.source_attribution ?? null)) ?? same.find((o) => o.attribution === 'paid') ?? same[0] ?? null
}

/**
 * Customer payment link. The permanent link is per booking (the protocol keeps
 * the same link across re-holds). The page is the website's /pay/[ref]
 * (live since 2026-11-26: Stripe Checkout, capacity lock at payment). Staging sets
 * NEXT_PUBLIC_PAY_LINK_BASE (lib/env.ts refuses a staging build without it), so a
 * test link never sends anyone to the real payment page.
 */
export const PAYMENT_LINK_BASE = process.env.NEXT_PUBLIC_PAY_LINK_BASE || 'https://crescentcarcheck.com/pay/'
export function paymentLink(id: string): string {
  return `${PAYMENT_LINK_BASE}${encodeURIComponent(id)}`
}

/** Public website (header "Preview checkout"). */
export const PUBLIC_SITE_URL = 'https://crescentcarcheck.com'

/**
 * Short area name for a booking ("Al Quoz Industrial 3, Dubai" → "Al Quoz
 * Industrial 3"); falls back to the emirate.
 */
export function areaOf(b: Pick<Booking, 'address' | 'emirate'>): string {
  const first = (b.address ?? '').split(',')[0]?.trim() ?? ''
  if (!first || first.toLowerCase() === (b.emirate ?? '').toLowerCase()) return b.emirate || '–'
  return first.length > 28 ? `${first.slice(0, 27)}…` : first
}

/** An expired website/admin payment hold (swept to cancelled, or not yet swept). */
export function isExpiredHold(
  b: Pick<Booking, 'booking_status' | 'payment_status' | 'hold_expires_at' | 'paid_at'>,
  now = Date.now(),
): boolean {
  if (!b.hold_expires_at || b.paid_at) return false
  const expired = new Date(b.hold_expires_at).getTime() <= now
  if (b.booking_status === 'pending_payment') return expired
  return b.booking_status === 'cancelled' && b.payment_status === 'failed' && expired
}

/** Active inspector as the v2 dispatch views need it. */
export interface InspectorLite {
  id: string
  full_name: string
  phone: string | null
  /** 0 = Sunday … 6 = Saturday (migration 028); null = works every day. */
  day_off: number | null
  role: 'admin' | 'inspector'
  // ── Migration 031 (optional until applied) ──
  /** Home base — where the working day starts and ends (dispatch + travel). */
  home_label?: string | null
  home_lat?: number | null
  home_lng?: number | null
  is_manager?: boolean
  /** Payroll pay_role 'trainee' this month (filled by the bookings reads). */
  trainee?: boolean
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

/** Weekday (0 = Sunday) of a 'yyyy-MM-dd' calendar date. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay()
}

/**
 * A cash job whose money isn't in hand yet. The client's cash gate: the
 * inspector confirms collection before the report can be started.
 */
export function isCashDue(b: Pick<Booking, 'payment_method' | 'cash_collected_at' | 'booking_status'>): boolean {
  return b.payment_method === 'cash' && !b.cash_collected_at && b.booking_status !== 'cancelled'
}

/** AED to have in hand before the report starts: a cash job's price, or what is left after a deposit (client, Dec 2026). */
export function cashToCollect(b: Pick<Booking, 'payment_method' | 'cash_collected_at' | 'booking_status' | 'deposit_aed' | 'total_price' | 'paid_at' | 'balance_paid_at'>): number {
  if (b.booking_status === 'cancelled') return 0
  return isCashDue(b) ? Number(b.total_price ?? 0) : balanceDue(b)
}
