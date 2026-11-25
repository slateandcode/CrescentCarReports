import type { Booking, BookingWithInspector, InspectorLite, SlotTime } from './booking-types'
import type { NoticeKind } from './customer-notices'
import { historyJobs, historyStore, type HistoryJob } from './history-demo'

/**
 * Preview-mode (IS_DEMO) bookings: three inspectors (Abdullah off today) and a
 * board relative to *now* that shows every v591 state — pending payments
 * (card, bank transfer, deposit) that reserve nothing, a First Paid Wins pair
 * (two unpaid customers on the same capacity), one whose time a paid booking
 * took (offer another time), a paid deposit with its balance due, a paid job
 * automatic dispatch places on load and one nobody can take (Dispatch review).
 * Before them, the year's completed jobs (lib/history-demo.ts), each linked to
 * its report — P&L / Home revenue and lead sources come from these. Held on
 * globalThis so the server actions can mutate it during a dev session; it
 * resets when the server restarts.
 */

export interface DemoNotice {
  id: string
  booking_id: string
  kind: NoticeKind
  message: string
  created_at: string
  handled_at: string | null
}

interface DemoState {
  inspectors: InspectorLite[]
  bookings: Booking[]
  notices: DemoNotice[]
}

// lib/travel-legs.ts caches its demo legs, built from these bookings.
const g = globalThis as unknown as { __crescentTravelDemoV2?: unknown }

const dubaiDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(d)
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const minsFromNow = (n: number) => new Date(Date.now() + n * 60_000).toISOString()

function base(): Omit<Booking, 'id' | 'customer_name' | 'customer_phone' | 'address' | 'inspection_date' | 'slot_time'> {
  const now = new Date().toISOString()
  return {
    created_at: now,
    updated_at: now,
    customer_email: null,
    emirate: 'Dubai',
    distance_class: 'normal',
    location_lat: null,
    location_lng: null,
    parking_type: null,
    additional_notes: null,
    car_make: 'Toyota',
    car_model: 'Land Cruiser',
    car_year: '2022',
    vin: null,
    plate_number: null,
    package_id: 'premium',
    package_name: 'Premium',
    package_price: 399,
    travel_fee: 0,
    total_price: 399,
    amount_paid: null,
    discount_amount: null,
    promo_code: null,
    stripe_session_id: null,
    stripe_payment_intent_id: null,
    payment_status: 'paid',
    booking_status: 'time_confirmed',
    hold_expires_at: null,
    paid_at: minsFromNow(-24 * 60),
    cancelled_at: null,
    assigned_inspector: null,
    report_id: null,
    admin_notes: null,
    manual_booking: false,
    created_by: null,
    google_calendar_event_id: null,
    payment_method: 'online',
    cash_collected_at: null,
    cash_collected_by: null,
    customer_source: 'google',
  }
}

function demoPhone(id: string): string {
  let h = 7
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 1_000_000
  return `+971 5${h % 9} ${String(100 + (h % 900)).padStart(3, '0')} ${String(1000 + (h % 9000)).padStart(4, '0')}`
}

function b(
  id: string,
  date: string,
  slot: SlotTime,
  customer: string,
  address: string,
  patch: Partial<Booking> = {},
): Booking {
  return {
    ...base(),
    id,
    customer_name: customer,
    customer_phone: demoPhone(id),
    address,
    inspection_date: date,
    slot_time: slot,
    ...patch,
  }
}

function seed(): DemoState {
  const today = dubaiDay(new Date())
  const tomorrow = addDays(today, 1)
  const day2 = addDays(today, 2)
  const day3 = addDays(today, 3)
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay()

  const inspectors: InspectorLite[] = [
    { id: 'demo-a', full_name: 'Abdullah', phone: '+971 50 300 4411', day_off: weekday, role: 'inspector', home_label: 'Sharjah', trainee: true },
    { id: 'demo-f', full_name: 'Fahad', phone: '+971 50 200 7788', day_off: null, role: 'inspector', home_label: 'Ajman' },
    { id: 'demo-k', full_name: 'Khalid', phone: '+971 50 100 2233', day_off: null, role: 'inspector', home_label: 'Ajman', is_manager: true },
  ]

  /** A pending payment (v591): link sent `ago` minutes ago, drawn on `on`, reserving nothing — no countdown. */
  const pending = (on: string, ago: number, method: Booking['payment_method'] = 'online'): Partial<Booking> => ({
    payment_status: 'pending',
    booking_status: 'pending_payment',
    payment_method: method,
    paid_at: null,
    hold_inspector: on,
    hold_expires_at: null,
    hold_created_at: minsFromNow(-ago),
    payment_link_sent_at: minsFromNow(-ago),
    created_at: minsFromNow(-ago),
    updated_at: minsFromNow(-ago),
    timing_mode: 'exact',
  })
  const std = { package_id: 'standard' as const, package_name: 'Standard', package_price: 299, total_price: 299 }

  const bookings: Booking[] = [
    // ── History (feeds the 7-day fairness load) ──
    b('CCB-H1Q7ZA', addDays(today, -1), '10:00', 'Saeed Al Mansoori', 'Al Barsha 1, Dubai', { assigned_inspector: 'demo-k', booking_status: 'report_sent' }),
    b('CCB-H2W4XB', addDays(today, -1), '14:00', 'Priya Nair', 'Dubai Silicon Oasis, Dubai', { assigned_inspector: 'demo-k', booking_status: 'report_sent' }),
    b('CCB-H3E8YC', addDays(today, -2), '11:45', 'Omar Haddad', 'Mirdif, Dubai', { assigned_inspector: 'demo-f', booking_status: 'report_sent', ...std }),
    b('CCB-H4R2KD', addDays(today, -3), '15:30', 'Noura Saleh', 'Al Nahda, Sharjah', { assigned_inspector: 'demo-a', booking_status: 'report_sent', emirate: 'Sharjah', ...std }),

    // ── Today ──
    b('CCB-T1BB9D', today, '10:30', 'Alpha Worldwide', 'Dubai Hills Estate, Dubai', {
      assigned_inspector: 'demo-k',
      customer_source: 'alpha',
      payment_method: 'invoice',
      payment_status: 'manual',
      manual_booking: true,
      car_make: 'Lexus',
      car_model: 'RX 350',
      car_year: '2022',
    }),
    b('CCB-T2AQ2F', today, '14:00', 'Hamdan Yousef', 'Al Quoz Industrial 3, Dubai', {
      assigned_inspector: 'demo-k',
      payment_method: 'cash',
      payment_status: 'manual',
      manual_booking: true,
      ...std,
      car_make: 'Range Rover',
      car_model: 'Sport',
      car_year: '2021',
    }),
    b('CCB-T3BB4E', today, '10:30', 'Rashid Khan', 'Business Bay, Dubai', { assigned_inspector: 'demo-f', car_make: 'Mercedes', car_model: 'C200', car_year: '2021', seller_phone: '+971 55 410 2290', details_submitted_at: minsFromNow(-600) }),
    b('CCB-T4QZ7K', today, '13:00', 'Ahmed Siddiqui', 'Al Quoz, Dubai', { assigned_inspector: 'demo-f', ...std, car_make: 'Toyota', car_model: 'Land Cruiser', car_year: '2022' }),
    b('CCB-T5JV8L', today, '15:00', 'James Tan', 'Al Quoz, Dubai', { assigned_inspector: 'demo-f', ...std, car_make: 'Toyota', car_model: 'Land Cruiser', car_year: '2023' }),

    // ── Tomorrow ──
    b('CCB-M1JV5G', tomorrow, '10:00', 'Maria Santos', 'JVC, Dubai', { assigned_inspector: 'demo-f', ...std, car_make: 'Kia', car_model: 'Sportage', car_year: '2019' }),
    b('CCB-M2AB6H', tomorrow, '16:15', 'Yusuf Rahman', 'Al Barsha 2, Dubai', { assigned_inspector: 'demo-k', customer_source: 'referral', car_make: 'Mercedes', car_model: 'G 63', car_year: '2022' }),
    // Tomorrow morning the whole team is busy 10:00–12:00 (the conflict examples below).
    b('CCB-M4BB2S', tomorrow, '10:15', 'Imran Qureshi', 'Business Bay, Dubai', { assigned_inspector: 'demo-k', paid_at: minsFromNow(-20), car_make: 'Lexus', car_model: 'LX 600', car_year: '2023' }),
    b('CCB-M5SH7T', tomorrow, '10:30', 'Mariam Al Kaabi', 'Al Majaz, Sharjah', { assigned_inspector: 'demo-a', emirate: 'Sharjah', ...std, car_make: 'Hyundai', car_model: 'Tucson', car_year: '2021' }),
    // Deposit paid, balance due after the inspection (My Jobs: copy balance link / collect cash).
    b('CCB-M3DP4Q', tomorrow, '12:30', 'Sara Al Hashimi', 'Muwaileh Commercial, Sharjah', {
      assigned_inspector: 'demo-k',
      emirate: 'Sharjah',
      payment_method: 'deposit',
      deposit_aed: 100,
      paid_at: minsFromNow(-300),
      car_make: 'Nissan',
      car_model: 'Patrol',
      car_year: '2020',
      seller_phone: '+971 56 220 1188',
      details_submitted_at: minsFromNow(-290),
    }),

    // ── Awaiting payment (v591: Pending payment reserves nothing) ──
    b('CCB-P1DM7J', tomorrow, '14:00', 'Daniel Okafor', 'Dubai Marina, Dubai', { ...pending('demo-f', 24), car_make: 'BMW', car_model: 'X5', car_year: '2021' }),
    b('CCB-P2JR8K', day2, '16:00', 'Fatima Al Zaabi', 'Jumeirah 3, Dubai', { ...pending('demo-k', 38, 'bank_transfer'), customer_source: 'tiktok', source_attribution: 'organic', car_make: 'Porsche', car_model: 'Cayenne', car_year: '2020' }),
    b('CCB-P3DP6R', day2, '15:00', 'Omar Siddiq', 'Al Barsha 1, Dubai', { ...pending('demo-f', 47, 'deposit'), deposit_aed: 100, ...std, car_make: 'Honda', car_model: 'Accord', car_year: '2018' }),
    b('CCB-S1MN2T', tomorrow, '17:30', 'Chen Wei', 'Business Bay, Dubai', { ...pending('demo-f', 55), customer_source: 'meta', source_attribution: 'paid', car_make: 'Tesla', car_model: 'Model Y', car_year: '2023' }),
    // A paid booking (Imran, 20 min ago) took this time — the customer is offered another one.
    b('CCB-S2XD3U', tomorrow, '10:30', 'Layla Hassan', 'Al Quoz, Dubai', { ...pending('demo-k', 100), car_make: 'Toyota', car_model: 'Prado', car_year: '2022' }),
    // First Paid Wins: Khalid and Abdullah are out that afternoon, so Fahad is the only capacity at 1:30 PM
    // and both customers are waiting to pay for it. Whoever pays first gets it.
    // A Cash & Cars B2B job: Khalid's, invoiced in their batch (lib/b2b-accounts.ts).
    b('CCB-W0CC3A', day3, '10:00', 'Cash and Cars Auctions LLC', 'Al Quoz Industrial Area 3, Dubai', {
      assigned_inspector: 'demo-k',
      customer_source: 'cashandcars',
      payment_method: 'invoice',
      payment_status: 'manual',
      manual_booking: true,
      car_make: 'Toyota',
      car_model: 'Land Cruiser',
      car_year: '2023',
    }),
    b('CCB-W1KH8A', day3, '13:00', 'Noor Al Shamsi', 'Al Barsha 2, Dubai', { assigned_inspector: 'demo-k', ...std, car_make: 'Nissan', car_model: 'Altima', car_year: '2020' }),
    b('CCB-W2AB3C', day3, '12:30', 'Ravi Menon', 'Al Nahda, Sharjah', { assigned_inspector: 'demo-a', emirate: 'Sharjah', ...std, car_make: 'Kia', car_model: 'Sorento', car_year: '2019' }),
    b('CCB-F1YK6D', day3, '13:30', 'Yousef Karim', 'Dubai Hills Estate, Dubai', { ...pending('demo-f', 70), car_make: 'Toyota', car_model: 'Land Cruiser GXR', car_year: '2020' }),
    b('CCB-F2SL9E', day3, '13:30', 'Sophie Laurent', 'Dubai Hills Estate, Dubai', { ...pending('demo-f', 12), customer_source: 'meta', source_attribution: 'paid', car_make: 'Mercedes', car_model: 'GLC 300', car_year: '2023' }),

    // ── Paid, waiting for dispatch (automatic dispatch places these on load) ──
    b('CCB-N1BB4N', day2, '12:30', 'Khalifa Al Suwaidi', 'Al Nahda, Sharjah', { paid_at: minsFromNow(-30), booking_status: 'paid_new', hold_inspector: 'demo-k', emirate: 'Sharjah', ...std, car_make: 'Honda', car_model: 'Civic', car_year: '2019' }),
    // Nobody can take it (the whole team is busy tomorrow 10:00–12:00) → Dispatch review.
    b('CCB-N2RV5W', tomorrow, '11:00', 'Hessa Al Ali', 'Dubai Marina, Dubai', { paid_at: minsFromNow(-45), booking_status: 'paid_new', payment_method: 'online', car_make: 'Audi', car_model: 'Q7', car_year: '2019' }),
  ]

  return { inspectors, bookings: [...historyJobs().map(historyBooking), ...bookings], notices: [] }
}

/** A completed job of the history as the booking it was (paid, inspected, report sent). */
function historyBooking(j: HistoryJob): Booking {
  const at = (mins: number) => new Date(new Date(`${j.date}T${j.slot}:00+04:00`).getTime() + mins * 60_000).toISOString()
  const premium = j.pkg === 'premium'
  const cashAt = j.method === 'cash' || j.balanceMethod === 'cash' ? at(100) : null
  const paidOnline = j.method === 'online' || j.method === 'deposit'
  return {
    ...base(),
    id: j.bookingId,
    created_at: j.createdAt,
    updated_at: at(110),
    customer_name: j.customer,
    customer_phone: j.phone,
    address: j.area,
    emirate: j.emirate,
    inspection_date: j.date,
    slot_time: j.slot,
    car_make: j.car[1],
    car_model: j.car[2],
    car_year: j.car[0],
    vin: j.vin,
    plate_number: j.plate,
    package_id: j.pkg,
    package_name: premium ? 'Premium' : 'Standard',
    package_price: j.price,
    total_price: j.price,
    // FILS: what the card actually charged (the deposit, on a deposit job).
    amount_paid: j.method === 'online' ? j.price * 100 : j.method === 'deposit' ? 10_000 : null,
    payment_status: paidOnline ? 'paid' : 'manual',
    booking_status: 'report_sent',
    paid_at: paidOnline || j.method === 'bank_transfer' ? new Date(Date.parse(j.createdAt) + 6 * 60_000).toISOString() : cashAt,
    assigned_inspector: j.lead,
    assigned_at: new Date(Date.parse(j.createdAt) + 8 * 60_000).toISOString(),
    report_id: j.reportId,
    manual_booking: j.method !== 'online' && j.method !== 'deposit',
    payment_method: j.method,
    cash_collected_at: cashAt,
    cash_collected_by: cashAt ? j.lead : null,
    cash_collected_amount: cashAt ? (j.method === 'deposit' ? j.price - 100 : j.price) : null,
    deposit_aed: j.method === 'deposit' ? 100 : null,
    balance_paid_at: j.method === 'deposit' ? at(100) : null,
    balance_method: j.balanceMethod,
    customer_source: j.source,
    source_attribution: j.attribution,
    details_submitted_at: new Date(Date.parse(j.createdAt) + 20 * 60_000).toISOString(),
  }
}

export function demoBookingsState(): DemoState {
  // Rebuilt with the job history; the travel legs built from the old set go too.
  return historyStore('__crescentBookingsDemoV591e', seed, () => {
    delete g.__crescentTravelDemoV2
  })
}

export function withInspector(b: Booking): BookingWithInspector {
  const i = demoBookingsState().inspectors.find((x) => x.id === b.assigned_inspector)
  return { ...b, inspector: i ? { id: i.id, full_name: i.full_name } : null }
}

export function demoUpdateBooking(id: string, patch: Partial<Booking>): Booking | null {
  const s = demoBookingsState()
  const idx = s.bookings.findIndex((x) => x.id === id)
  if (idx < 0) return null
  s.bookings[idx] = { ...s.bookings[idx], ...patch, updated_at: new Date().toISOString() }
  return s.bookings[idx]
}

export function demoNextId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let s = 'CCB-'
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)]
  return s
}
