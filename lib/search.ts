/**
 * Global search (admin console): query understanding, the PostgREST filters it
 * becomes, the same rules as plain predicates (the demo store and tests run
 * those), and match highlighting. Pure — no I/O, client + server safe.
 *
 * One query can mean several things at once ("50123" is a phone tail AND a
 * plate); every facet that applies is ORed, so the person never has to say
 * what they typed. A reference (CCB- / CCR- / INV-) is precise and stands alone.
 */

export const MAX_QUERY = 60
/** Rows per group in the dialog. */
export const GROUP_LIMIT = 6
/** Phone tail compared: the local number without the country code / trunk 0. */
const PHONE_TAIL = 9
/** A phone tail at least this long is one customer (the dialog shows their card). */
export const CUSTOMER_PHONE_MIN = 7

export interface ParsedQuery {
  /** Trimmed, capped at MAX_QUERY. */
  text: string
  /** Long enough to search (≥2 chars, or ≥3 digits for a number). */
  ready: boolean
  /** Booking id prefix, upper case: 'CCB-7F3K'. */
  bookingRef: string | null
  /** Report reference ILIKE patterns ('CCR-2026-0012', 'CCR-%-0012'…), any may match. */
  reportRefs: string[] | null
  /** Alpha invoice number ILIKE patterns ('INV-2026-001'…). */
  invoiceRefs: string[] | null
  /** Digits-only phone tail, 5–9 digits (country code, 00 and trunk 0 dropped). */
  phone: string | null
  /** Plate / VIN / booking-id fragment: lower-case letters + digits only. */
  plate: string | null
  /** Name / car words, lower case, letters + digits (+ ' and -), each ≥2 chars, at most 4. */
  words: string[]
}

const EMPTY: Omit<ParsedQuery, 'text'> = { ready: false, bookingRef: null, reportRefs: null, invoiceRefs: null, phone: null, plate: null, words: [] }

const pad = (s: string, n: number) => s.padStart(n, '0')
const isYear = (s: string) => /^20\d\d$/.test(s)

/** 'CCR 2026 12' → patterns for CCR-YYYY-NNNN; null when there's no number after CCR. */
function refPatterns(prefix: 'CCR' | 'INV', text: string, seqWidth: number): string[] | null {
  const m = new RegExp(`${prefix}[\\s-]*(\\d{1,4})?(?:[\\s/-]*(\\d{1,4}))?`, 'i').exec(text)
  if (!m || !m[1]) return null
  const [, a, b] = m
  if (b !== undefined && isYear(a)) {
    // Year + number: the number as typed so far (prefix), or padded (#12 → 0012).
    const out = [`${prefix}-${a}-${b}%`]
    if (b.length < seqWidth) out.push(`${prefix}-${a}-${pad(b, seqWidth)}`)
    return out
  }
  if (isYear(a)) return [`${prefix}-${a}-%`]
  // Just a number: that sequence in any year.
  return [`${prefix}-%-${pad(a, seqWidth)}`]
}

/** Local phone tail: digits, 00 / 971 / trunk 0 dropped, last 9 kept. */
export function phoneTail(input: string): string {
  let d = (input ?? '').replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.startsWith('971') && d.length >= 8) d = d.slice(3)
  if (d.startsWith('0')) d = d.slice(1)
  return d.length > PHONE_TAIL ? d.slice(-PHONE_TAIL) : d
}

export function parseQuery(raw: string): ParsedQuery {
  const text = (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY)
  const q: ParsedQuery = { ...EMPTY, text, words: [] }
  if (!text) return q

  // ── References: precise, so nothing else runs alongside ──
  const ccb = /ccb[\s-]*([a-z0-9]{2,})/i.exec(text)
  if (ccb) {
    q.bookingRef = `CCB-${ccb[1].toUpperCase()}`
    q.ready = true
    return q
  }
  if (/ccr/i.test(text)) {
    q.reportRefs = refPatterns('CCR', text, 4)
    q.ready = !!q.reportRefs
    if (q.ready) return q
  }
  if (/inv/i.test(text) && /\d/.test(text)) {
    q.invoiceRefs = refPatterns('INV', text, 3)
    q.ready = !!q.invoiceRefs
    if (q.ready) return q
  }

  const digits = text.replace(/\D/g, '')
  const hasLetter = /\p{L}/u.test(text)

  // ── Phone: digits and separators only, ≥5 digits ──
  if (!hasLetter && /^[+\d\s().\-/]+$/.test(text) && digits.length >= 5) {
    const tail = phoneTail(text)
    if (tail.length >= 5) q.phone = tail
  }

  // ── Plate / VIN / booking id fragment: one token, or a code + number ("A 12345") ──
  const compact = text.toLowerCase().replace(/[\s\-_./]/g, '')
  if (text.split(' ').length <= 2 && /^[a-z0-9]+$/.test(compact) && /\d/.test(compact)) {
    const pureDigits = /^\d+$/.test(compact)
    if (pureDigits ? compact.length >= 3 && compact.length <= 6 : compact.length >= 4 && compact.length <= 17) q.plate = compact
  }

  // ── Words: name / car ──
  if (hasLetter) {
    q.words = [
      ...new Set(
        text
          .toLowerCase()
          .split(/[\s,]+/)
          .map((w) => w.replace(/[^\p{L}\p{N}'-]/gu, '').replace(/^['-]+|['-]+$/g, ''))
          .filter((w) => w.length >= 2),
      ),
    ].slice(0, 4)
  }

  // A bare number needs 3 digits (the plate rule); anything else 2 characters.
  q.ready = text.length >= 2 && (!!q.phone || !!q.plate || q.words.length > 0)
  return q
}

/** True when the dialog should lead with a customer card (a whole phone number). */
export const isCustomerPhone = (q: ParsedQuery) => !!q.phone && q.phone.length >= CUSTOMER_PHONE_MIN

// ════════════════════════════════════════════════════════════════════════
// PostgREST filters. Every value is letters/digits only (or a pattern built
// from them), so nothing here can break the `or()` syntax: no commas, dots,
// parentheses or quotes ever reach it.
// ════════════════════════════════════════════════════════════════════════

/** '501234567' → digits separated by anything non-digit, anchored at the end. */
const digitTailRegex = (tail: string) => `${tail.split('').join('[^0-9]*')}[^0-9]*$`
/** 'a12345' → those characters with any separators between (case-insensitive). */
const alnumRegex = (token: string) => token.split('').join('[^a-z0-9]*')

/** OR-able conditions for one word across the given columns. */
const wordAny = (cols: string[], w: string) => `or(${cols.map((c) => `${c}.ilike.%${w}%`).join(',')})`

export interface TableCols {
  phone: string[]
  plate: string[]
  words: string[]
}

export const BOOKING_COLS: TableCols = {
  phone: ['customer_phone', 'seller_phone'],
  plate: ['plate_number', 'vin', 'id'],
  words: ['customer_name', 'car_make', 'car_model', 'car_year', 'plate_number'],
}
export const REPORT_COLS: TableCols = {
  phone: ['customer_phone'],
  plate: ['plate_number', 'vin'],
  words: ['customer_name', 'vehicle_make', 'vehicle_model', 'vehicle_year', 'plate_number'],
}

/** The body of an `.or()` for bookings / reports; null when nothing applies to that table. */
export function orFilter(q: ParsedQuery, table: 'bookings' | 'reports', cols: TableCols): string | null {
  if (!q.ready) return null
  if (q.bookingRef) return table === 'bookings' ? `id.ilike.${q.bookingRef}%` : null
  if (q.reportRefs) return table === 'reports' ? q.reportRefs.map((p) => `report_reference.ilike.${p}`).join(',') : null
  if (q.invoiceRefs) return null
  const terms: string[] = []
  if (q.phone) for (const c of cols.phone) terms.push(`${c}.match.${digitTailRegex(q.phone)}`)
  if (q.plate) for (const c of cols.plate) terms.push(`${c}.imatch.${alnumRegex(q.plate)}`)
  // Every word must appear in some column: "omar land cruiser", "toyota 2022".
  if (q.words.length) terms.push(q.words.length === 1 ? wordAny(cols.words, q.words[0]).slice(3, -1) : `and(${q.words.map((w) => wordAny(cols.words, w)).join(',')})`)
  return terms.length ? terms.join(',') : null
}

/** Phone LIKE for marketing_inquiries.phone (stored as digits, 9715…): ends with the tail. */
export const inquiryPhoneLike = (q: ParsedQuery) => (q.ready && q.phone && !q.bookingRef && !q.reportRefs && !q.invoiceRefs ? `%${q.phone}` : null)

// ════════════════════════════════════════════════════════════════════════
// The same rules as predicates (demo store, tests). Kept equivalent to the
// filters above: a digit tail is the digits-only projection's suffix; a plate
// token is a substring of the letters+digits projection; a word is a
// case-insensitive substring.
// ════════════════════════════════════════════════════════════════════════

const digitsOf = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '')
const alnumOf = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** ILIKE pattern → anchored, case-insensitive RegExp (only % is a wildcard here). */
const likeRe = (p: string) => new RegExp(`^${p.split('%').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i')

export const phoneMatches = (q: ParsedQuery, v: string | null | undefined) => !!q.phone && digitsOf(v).endsWith(q.phone)

type Row = Record<string, unknown>
const str = (r: Row, c: string) => (typeof r[c] === 'string' ? (r[c] as string) : null)

export function rowMatches(q: ParsedQuery, table: 'bookings' | 'reports', cols: TableCols, r: Row): boolean {
  if (!q.ready) return false
  if (q.bookingRef) return table === 'bookings' && (str(r, 'id') ?? '').toUpperCase().startsWith(q.bookingRef)
  if (q.reportRefs) return table === 'reports' && q.reportRefs.some((p) => likeRe(p).test(str(r, 'report_reference') ?? ''))
  if (q.invoiceRefs) return false
  if (q.phone && cols.phone.some((c) => phoneMatches(q, str(r, c)))) return true
  if (q.plate && cols.plate.some((c) => alnumOf(str(r, c)).includes(q.plate!))) return true
  if (q.words.length && q.words.every((w) => cols.words.some((c) => (str(r, c) ?? '').toLowerCase().includes(w)))) return true
  return false
}

export const invoiceMatches = (q: ParsedQuery, invoiceNumber: string) => !!q.invoiceRefs && q.invoiceRefs.some((p) => likeRe(p).test(invoiceNumber.trim()))

// ════════════════════════════════════════════════════════════════════════
// Highlighting: [start, end) ranges of `text` to mark.
// ════════════════════════════════════════════════════════════════════════

export type Range = [number, number]

function merge(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  const out: Range[] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else out.push([...r])
  }
  return out
}

/** Needles (letters + digits, lower case) a text field is highlighted with. */
function needles(q: ParsedQuery): string[] {
  if (q.bookingRef) return [alnumOf(q.bookingRef)]
  if (q.reportRefs) return q.reportRefs.map((p) => alnumOf(p.split('%').filter(Boolean).sort((a, b) => b.length - a.length)[0] ?? ''))
  if (q.invoiceRefs) return q.invoiceRefs.map((p) => alnumOf(p.split('%').filter(Boolean).sort((a, b) => b.length - a.length)[0] ?? ''))
  return [...(q.plate ? [q.plate] : []), ...q.words.map(alnumOf)].filter((n) => n.length >= 2)
}

/**
 * Ranges to mark in `text`. 'phone' marks the matched digit tail (separators
 * inside it included); 'text' marks every needle, ignoring separators and case
 * ("a12345" marks "A 12345", "ccb7f3k" marks "CCB-7F3K").
 */
export function highlightRanges(text: string | null | undefined, q: ParsedQuery, mode: 'text' | 'phone' = 'text'): Range[] {
  if (!text) return []
  if (mode === 'phone') {
    if (!q.phone) return []
    const at: number[] = []
    for (let i = 0; i < text.length; i++) if (/\d/.test(text[i])) at.push(i)
    if (at.length < q.phone.length || !at.map((i) => text[i]).join('').endsWith(q.phone)) return []
    return [[at[at.length - q.phone.length], at[at.length - 1] + 1]]
  }
  const map: number[] = []
  let proj = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i].toLowerCase()
    if (/[a-z0-9]/.test(c)) {
      proj += c
      map.push(i)
    }
  }
  const out: Range[] = []
  for (const n of needles(q)) {
    if (!n) continue
    for (let from = proj.indexOf(n); from !== -1; from = proj.indexOf(n, from + n.length)) out.push([map[from], map[from + n.length - 1] + 1])
  }
  return merge(out)
}

// ════════════════════════════════════════════════════════════════════════
// The server action's response (serialisable).
// ════════════════════════════════════════════════════════════════════════

export interface BookingHit {
  id: string
  customer: string
  phone: string | null
  /** The match was the seller's number, not the customer's. */
  seller: boolean
  car: string
  plate: string | null
  date: string
  time: string
  status: string
  statusLabel: string
  inspector: string | null
  createdAt: string
}

export interface ReportHit {
  id: string
  reference: string
  car: string
  customer: string | null
  phone: string | null
  plate: string | null
  status: 'draft' | 'completed' | 'archived'
  date: string | null
  href: string
}

export interface InquiryHit {
  id: string
  phone: string
  source: string
  contact: string
  receivedAt: string
  day: string
  status: 'Open' | 'Booked' | 'Lost'
  href: string
}

export interface InvoiceHit {
  id: string
  number: string
  customer: string
  issuedOn: string
  status: string
  total: number
}

export interface Group<T> {
  items: T[]
  total: number
  /** "See all" with the search applied, where that page can search; null otherwise. */
  seeAll: string | null
}

export interface CustomerCard {
  name: string | null
  phone: string
  /** wa.me / tel digits with the country code. */
  dial: string
  bookings: number
  reports: number
  inquiries: number
}

export interface SearchResponse {
  query: string
  /** Dubai today, for "Today" / "Tomorrow" labels. */
  today: string
  customer: CustomerCard | null
  bookings: Group<BookingHit>
  reports: Group<ReportHit>
  inquiries: Group<InquiryHit>
  invoices: Group<InvoiceHit>
  error?: string
}

export const emptyGroup = <T>(): Group<T> => ({ items: [], total: 0, seeAll: null })

/** 'Today' / 'Tomorrow' / 'Yesterday' / 'Thu 16 Oct' (/ 'Thu 16 Oct 2025' outside this year). */
export function dayLabel(date: string | null | undefined, today: string): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}/.test(date)) return ''
  const d = date.slice(0, 10)
  const diff = Math.round((Date.parse(`${d}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  return new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(d.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  })
}
