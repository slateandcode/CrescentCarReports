'use server'

import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser } from '@/lib/auth'
import { isMissingSchema } from '@/lib/supabase/fetch-all'
import { STATUS_LABELS, timeLabel, type BookingStatus } from '@/lib/booking-types'
import { CONTACT_LABEL, SOURCES, formatPhone, normalizePhone, type ContactMethod } from '@/lib/marketing-types'
import { normalizePhoneForWa } from '@/lib/utils'
import {
  BOOKING_COLS,
  GROUP_LIMIT,
  REPORT_COLS,
  emptyGroup,
  inquiryPhoneLike,
  invoiceMatches,
  isCustomerPhone,
  orFilter,
  parseQuery,
  phoneMatches,
  rowMatches,
  type BookingHit,
  type CustomerCard,
  type Group,
  type InquiryHit,
  type InvoiceHit,
  type ParsedQuery,
  type ReportHit,
  type SearchResponse,
} from '@/lib/search'

/**
 * Global search for the admin console (CEO + manager). One round of parallel
 * reads — bookings, reports, inquiries, Alpha invoices — each selecting only
 * the columns a result row shows, newest first, GROUP_LIMIT rows plus an exact
 * count. RLS still scopes every row; the role check just keeps inspectors out.
 */

type Db = Awaited<ReturnType<typeof createClient>>

interface BookingRow {
  id: string
  customer_name: string | null
  customer_phone: string | null
  seller_phone?: string | null
  car_make: string | null
  car_model: string | null
  car_year: string | null
  plate_number: string | null
  vin: string | null
  inspection_date: string
  slot_time: string
  booking_status: BookingStatus
  payment_status: string
  created_at: string
  inspector?: { full_name: string } | null
}

interface ReportRow {
  id: string
  report_reference: string
  status: ReportHit['status']
  customer_name: string | null
  customer_phone: string | null
  vehicle_make: string | null
  vehicle_model: string | null
  vehicle_year: string | null
  plate_number: string | null
  vin: string | null
  inspection_date: string | null
  created_at: string
  report_role?: string | null
}

interface InquiryRow {
  id: string
  received_at: string
  phone: string
  source: string
  contact_method: ContactMethod
  outcome: 'open' | 'booked' | 'lost'
  booking_id: string | null
}

interface InvoiceRow {
  id: string
  invoice_number: string
  customer_name: string
  issued_on: string
  status: string
  total_aed: number
}

interface Rows<T> {
  rows: T[]
  total: number
}

const NONE = { rows: [], total: 0 }

const BOOKING_SELECT =
  'id, customer_name, customer_phone, car_make, car_model, car_year, plate_number, vin, inspection_date, slot_time, booking_status, payment_status, created_at, inspector:inspector_profiles!assigned_inspector(full_name)'
const REPORT_SELECT = 'id, report_reference, status, customer_name, customer_phone, vehicle_make, vehicle_model, vehicle_year, plate_number, vin, inspection_date, created_at'

const dubaiDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(d)
/** Abandoned website checkouts (an unpaid hold that expired) — the Bookings list hides them too. */
const abandoned = (b: Pick<BookingRow, 'booking_status' | 'payment_status'>) => b.booking_status === 'cancelled' && b.payment_status === 'failed'
const newestBooking = (a: BookingRow, b: BookingRow) => b.inspection_date.localeCompare(a.inspection_date) || b.created_at.localeCompare(a.created_at)
const newestReport = (a: ReportRow, b: ReportRow) => (b.inspection_date ?? '').localeCompare(a.inspection_date ?? '') || b.created_at.localeCompare(a.created_at)
const capped = <T>(rows: T[]): Rows<T> => ({ rows: rows.slice(0, GROUP_LIMIT), total: rows.length })

// ── Reads ────────────────────────────────────────────────────────────────────

async function readBookings(db: Db | null, q: ParsedQuery): Promise<Rows<BookingRow>> {
  if (!orFilter(q, 'bookings', BOOKING_COLS)) return NONE
  if (!db) {
    const { demoBookingsState, withInspector } = await import('@/lib/bookings-demo')
    const rows = demoBookingsState()
      .bookings.map(withInspector)
      .filter((b) => !abandoned(b) && rowMatches(q, 'bookings', BOOKING_COLS, b as unknown as Record<string, unknown>))
      .sort((a, b) => newestBooking(a as BookingRow, b as BookingRow))
    return capped(rows as unknown as BookingRow[])
  }
  // seller_phone is migration 033; before it, search the customer's number only.
  const run = (withSeller: boolean) => {
    const cols = withSeller ? BOOKING_COLS : { ...BOOKING_COLS, phone: ['customer_phone'] }
    return db
      .from('bookings')
      .select(withSeller ? `${BOOKING_SELECT}, seller_phone` : BOOKING_SELECT, { count: 'exact' })
      .or(`and(or(${orFilter(q, 'bookings', cols)}),or(booking_status.neq.cancelled,payment_status.neq.failed))`)
      .order('inspection_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(GROUP_LIMIT)
  }
  let res = await run(true)
  if (res.error && isMissingSchema(res.error)) res = await run(false)
  if (res.error) throw new Error(`bookings: ${res.error.message}`)
  return { rows: (res.data as unknown as BookingRow[]) ?? [], total: res.count ?? 0 }
}

async function readReports(db: Db | null, q: ParsedQuery): Promise<Rows<ReportRow>> {
  const filter = orFilter(q, 'reports', REPORT_COLS)
  if (!filter) return NONE
  if (!db) {
    const { demoListReports } = await import('@/lib/demo')
    const rows = (demoListReports() as unknown as ReportRow[])
      .filter((r) => r.report_role !== 'training' && rowMatches(q, 'reports', REPORT_COLS, r as unknown as Record<string, unknown>))
      .sort(newestReport)
    return capped(rows)
  }
  // Customer reports only: a trainee's shadow report (037) would repeat the same car.
  const run = (withRoles: boolean) => {
    let query = db.from('inspection_reports').select(REPORT_SELECT, { count: 'exact' }).or(filter)
    if (withRoles) query = query.neq('report_role', 'training')
    return query.order('inspection_date', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(GROUP_LIMIT)
  }
  let res = await run(true)
  if (res.error && isMissingSchema(res.error)) res = await run(false)
  if (res.error) throw new Error(`reports: ${res.error.message}`)
  return { rows: (res.data as unknown as ReportRow[]) ?? [], total: res.count ?? 0 }
}

async function readInquiries(db: Db | null, q: ParsedQuery): Promise<Rows<InquiryRow>> {
  const like = inquiryPhoneLike(q)
  if (!like) return NONE
  if (!db) {
    const { demoState } = await import('@/lib/marketing-demo')
    const rows = (demoState().inquiries as unknown as InquiryRow[]).filter((i) => i.phone.endsWith(q.phone!)).sort((a, b) => b.received_at.localeCompare(a.received_at))
    return capped(rows)
  }
  const res = await db
    .from('marketing_inquiries')
    .select('id, received_at, phone, source, contact_method, outcome, booking_id', { count: 'exact' })
    .like('phone', like)
    .order('received_at', { ascending: false })
    .limit(GROUP_LIMIT)
  if (res.error && isMissingSchema(res.error)) return NONE
  if (res.error) throw new Error(`inquiries: ${res.error.message}`)
  return { rows: (res.data as unknown as InquiryRow[]) ?? [], total: res.count ?? 0 }
}

async function readInvoices(db: Db | null, q: ParsedQuery): Promise<Rows<InvoiceRow>> {
  if (!q.ready || !q.invoiceRefs) return NONE
  if (!db) {
    const { alphaDemoState } = await import('@/lib/alpha-demo')
    const rows = (alphaDemoState().invoices as unknown as InvoiceRow[]).filter((i) => invoiceMatches(q, i.invoice_number)).sort((a, b) => b.issued_on.localeCompare(a.issued_on))
    return capped(rows)
  }
  const res = await db
    .from('alpha_invoices')
    .select('id, invoice_number, customer_name, issued_on, status, total_aed', { count: 'exact' })
    .or(q.invoiceRefs.map((p) => `invoice_number.ilike.${p}`).join(','))
    .order('issued_on', { ascending: false })
    .limit(GROUP_LIMIT)
  if (res.error && isMissingSchema(res.error)) return NONE
  if (res.error) throw new Error(`invoices: ${res.error.message}`)
  return { rows: (res.data as unknown as InvoiceRow[]) ?? [], total: res.count ?? 0 }
}

/** A failed group shows as empty (with a note); the others still render. */
async function settle<T>(p: Promise<Rows<T>>, failed: string[]): Promise<Rows<T>> {
  try {
    return await p
  } catch (e) {
    console.error('[globalSearch]', e)
    failed.push((e as Error).message.split(':')[0])
    return NONE
  }
}

// ── Shaping ──────────────────────────────────────────────────────────────────

const carOf = (year: string | null | undefined, make: string | null | undefined, model: string | null | undefined) => [year, make, model].filter((v) => v && v.trim()).join(' ')
const group = <T>(items: T[], total: number, seeAll: string | null): Group<T> => ({ items, total, seeAll: total > items.length ? seeAll : null })
const sourceName = (s: string) => SOURCES.find((x) => x.key === s)?.label ?? s

/** The Reports page's search is a plain substring over its columns: hand it what it can find. */
function reportsSearchHref(q: ParsedQuery): string | null {
  if (q.phone && !q.plate) return null // stored phones vary in format; its substring search can't follow
  const term = q.words.length > 1 ? [...q.words].sort((a, b) => b.length - a.length)[0] : q.text
  return `/reports?search=${encodeURIComponent(term)}&period=all`
}

export async function globalSearch(raw: string): Promise<SearchResponse> {
  const q = parseQuery(typeof raw === 'string' ? raw : '')
  const today = dubaiDay(new Date())
  const empty: SearchResponse = { query: q.text, today, customer: null, bookings: emptyGroup(), reports: emptyGroup(), inquiries: emptyGroup(), invoices: emptyGroup() }

  const session = await getSessionUser()
  if (!session || session.profile.role !== 'admin') return { ...empty, error: 'Search is for the admin console.' }
  if (!q.ready) return empty

  const db = IS_DEMO ? null : await createClient()
  const failed: string[] = []
  const [b, r, i, v] = await Promise.all([
    settle(readBookings(db, q), failed),
    settle(readReports(db, q), failed),
    settle(readInquiries(db, q), failed),
    settle(readInvoices(db, q), failed),
  ])

  const bookings: BookingHit[] = b.rows.map((x) => ({
    id: x.id,
    customer: x.customer_name?.trim() || 'Customer',
    phone: q.phone && !phoneMatches(q, x.customer_phone) && phoneMatches(q, x.seller_phone) ? (x.seller_phone ?? null) : (x.customer_phone ?? null),
    seller: !!q.phone && !phoneMatches(q, x.customer_phone) && phoneMatches(q, x.seller_phone),
    car: carOf(x.car_year, x.car_make, x.car_model),
    plate: x.plate_number,
    date: x.inspection_date,
    time: x.slot_time ? timeLabel(x.slot_time) : '',
    status: x.booking_status,
    statusLabel: STATUS_LABELS[x.booking_status] ?? x.booking_status,
    inspector: x.inspector?.full_name ?? null,
    createdAt: x.created_at,
  }))

  const reports: ReportHit[] = r.rows.map((x) => ({
    id: x.id,
    reference: x.report_reference,
    car: carOf(x.vehicle_year, x.vehicle_make, x.vehicle_model) || 'Vehicle',
    customer: x.customer_name,
    phone: x.customer_phone,
    plate: x.plate_number,
    status: x.status,
    date: x.inspection_date,
    href: x.status === 'draft' ? `/reports/${x.id}/edit` : `/reports/${x.id}/preview`,
  }))

  // A customer's own bookings (not a seller match) — what makes an open inquiry "Booked".
  const ownBookings = bookings.filter((x) => !x.seller)
  const inquiries: InquiryHit[] = i.rows.map((x) => {
    const day = dubaiDay(new Date(x.received_at))
    const booked = x.outcome === 'booked' || !!x.booking_id || ownBookings.some((bk) => dubaiDay(new Date(bk.createdAt)) >= day)
    return {
      id: x.id,
      phone: formatPhone(x.phone),
      source: sourceName(x.source),
      contact: CONTACT_LABEL[x.contact_method] ?? x.contact_method,
      receivedAt: x.received_at,
      day,
      status: x.outcome === 'lost' ? 'Lost' : booked ? 'Booked' : 'Open',
      href: `/marketing/inquiries?day=${day}&open=${encodeURIComponent(x.id)}`,
    }
  })

  const invoices: InvoiceHit[] = v.rows.map((x) => ({
    id: x.id,
    number: x.invoice_number,
    customer: x.customer_name,
    issuedOn: x.issued_on,
    status: x.status,
    total: Number(x.total_aed),
  }))

  let customer: CustomerCard | null = null
  if (isCustomerPhone(q) && b.total + r.total + i.total > 0) {
    const own = b.rows.find((x) => phoneMatches(q, x.customer_phone))
    const rep = r.rows.find((x) => phoneMatches(q, x.customer_phone))
    const phone = own?.customer_phone ?? rep?.customer_phone ?? i.rows[0]?.phone ?? bookings[0]?.phone ?? q.text
    const dial = normalizePhone(phone) || normalizePhoneForWa(phone)
    // Only a seller's number matched (a showroom / private seller): say so rather than "Customer".
    const sellerOf = !own && !rep && !i.rows.length ? bookings.find((x) => x.seller) : undefined
    customer = {
      name: own?.customer_name?.trim() || rep?.customer_name?.trim() || (sellerOf ? `Seller · ${sellerOf.customer}’s booking` : null),
      phone: formatPhone(dial),
      dial,
      bookings: b.total,
      reports: r.total,
      inquiries: i.total,
    }
  }

  const digits = q.text.replace(/\D/g, '')
  return {
    query: q.text,
    today,
    customer,
    bookings: group(bookings, b.total, '/bookings'),
    reports: group(reports, r.total, reportsSearchHref(q)),
    inquiries: group(inquiries, i.total, `/marketing/inquiries?q=${encodeURIComponent(digits)}`),
    invoices: group(invoices, v.total, '/alpha'),
    ...(failed.length ? { error: `Couldn't load ${failed.join(', ')} — try again.` } : {}),
  }
}
