/**
 * Preview-mode (IS_DEMO) job history: every completed job from the first month
 * of the story up to yesterday, generated once per server process and
 * deterministically (seeded — the same jobs on every request and every page).
 *
 * One list feeds every demo store that needs past work, so the pages agree:
 *  - lib/bookings-demo.ts — the paid bookings (P&L / Home revenue, lead sources),
 *  - lib/demo.ts — the completed reports (cars inspected, the Reports page),
 *  - lib/alpha-demo.ts — the Alpha jobs' invoices,
 *  - lib/payroll-demo.ts — commission (the reports above, plus trainee shadows),
 *  - lib/marketing-demo.ts — the inquiries that led to each job,
 *  - lib/cash-demo.ts — the cash jobs and their handovers.
 *
 * The story (client mockup v515): a small business growing through the year.
 * Khalid works alone at first; Fahad joins five months back; the Google agency
 * and Abdullah (a trainee who shadows Khalid, then takes a few supervised solo
 * jobs) arrive two months back, when volume jumps to 60–80 cars a month. Months
 * are counted back from the current one, so the story always ends today.
 */

export type HistoryLead = 'demo-k' | 'demo-f' | 'demo-a'
export type HistorySource = 'google' | 'tiktok' | 'meta' | 'referral' | 'alpha' | 'cashandcars' | 'direct' | 'other'
export type HistoryMethod = 'online' | 'cash' | 'bank_transfer' | 'deposit' | 'invoice'
export type HistoryProfile = 'clean' | 'wear' | 'issues' | 'avoid'

export interface HistoryJob {
  /** 1-based, in date / time order. */
  n: number
  bookingId: string
  reportId: string
  /** CCR-YYYY-NNNN */
  ref: string
  /** YYYY-MM-DD (Asia/Dubai) */
  date: string
  /** HH:mm */
  slot: string
  /** When the booking was made (ISO). */
  createdAt: string
  lead: HistoryLead
  /** Abdullah (trainee) rode along and filed his own report on the car. */
  shadow: boolean
  pkg: 'standard' | 'premium'
  /** B2B work (any account — `account` says whose). */
  alpha: boolean
  /** The B2B account, when `alpha`. */
  account: 'alpha' | 'cashandcars' | null
  price: number
  source: HistorySource
  attribution: 'paid' | 'organic' | null
  method: HistoryMethod
  /** Deposit jobs: how the balance was paid after the inspection. */
  balanceMethod: 'cash' | 'online' | null
  customer: string
  phone: string
  /** [year, make, model] */
  car: [string, string, string]
  engine: string
  fuel: 'Petrol' | 'Diesel' | 'Hybrid' | 'Electric'
  colour: string
  specs: 'GCC' | 'American' | 'Japanese' | 'European'
  area: string
  emirate: 'Dubai' | 'Sharjah'
  vin: string
  plate: string
  odometer: number
  /** Drives the report's findings (lib/demo.ts). */
  profile: HistoryProfile
}

// ── The plan ─────────────────────────────────────────────────────────────────

/**
 * Cars per month at full-month pace, by months back from the current month
 * (index 0 = this month, which only runs to yesterday). Tuned so every month
 * from the third month on is profitable and the jump months land at a 20–25% net
 * margin (≈ 20% for the year) with the marketing, payroll and running costs of
 * the other demo stores.
 */
const PACE = [72, 78, 76, 42, 38, 33, 24, 21, 17, 14]

/** Months back at which each change happens (see the story above). */
export const HISTORY_PLAN = {
  months: PACE.length,
  fahadFrom: 5,
  /** The Google agency, TikTok / Meta budgets, Abdullah and Khalid's raise. */
  jumpFrom: 2,
} as const

/** Of Khalid's jobs, the share Abdullah shadows; and Abdullah's own (supervised solo) share of all jobs. */
const SHADOW = [0.22, 0.3, 0.4]
const SOLO = [0.14, 0.1, 0]

/** Fixture work already on the board (lib/bookings-demo.ts history, lib/training-demo.ts sessions): [days back, who, time]. */
const RESERVED: [number, HistoryLead, string][] = [
  [1, 'demo-k', '10:00'],
  [1, 'demo-k', '14:00'],
  [2, 'demo-f', '11:45'],
  [3, 'demo-a', '15:30'],
  [4, 'demo-k', '11:00'],
  [6, 'demo-f', '14:30'],
  [9, 'demo-k', '10:30'],
]

/** The website's five slots (lib/booking-types.ts SLOTS). */
const SLOTS = ['09:30', '11:45', '14:00', '16:15', '18:30']

/** [weight, first names, family names] — Dubai's mix of buyers, names kept within one community. */
const NAMES: [number, string[], string[]][] = [
  [
    45,
    ['Omar', 'Ahmed', 'Rashid', 'Khalifa', 'Saeed', 'Majid', 'Faisal', 'Hamdan', 'Yousef', 'Tariq', 'Hassan', 'Sultan', 'Fatima', 'Mariam', 'Noura', 'Hessa', 'Aisha', 'Reem', 'Amal', 'Layla', 'Huda', 'Sara'],
    ['Al Mansoori', 'Al Zaabi', 'Al Hashimi', 'Al Ketbi', 'Al Marri', 'Al Nuaimi', 'Al Suwaidi', 'Al Shamsi', 'Al Falasi', 'Haddad', 'Darwish', 'Saleh', 'Farouk', 'Obaid', 'Ibrahim', 'Khoury'],
  ],
  [
    35,
    ['Priya', 'Rahul', 'Vikram', 'Arjun', 'Ravi', 'Anil', 'Deepa', 'Imran', 'Bilal', 'Hamza', 'Usman', 'Nadia', 'Zainab', 'Ayesha'],
    ['Nair', 'Menon', 'Pillai', 'Shah', 'Mehta', 'Kapoor', 'Iyer', 'Khan', 'Qureshi', 'Siddiqui', 'Raza', 'Rahman', 'Malik'],
  ],
  [20, ['Daniel', 'James', 'Kevin', 'Marco', 'David', 'Grace', 'Sofia', 'Anna', 'Chen', 'Lina', 'Mark', 'Joseph'], ['Carter', 'Brennan', 'Lopez', 'Santos', 'Okafor', 'Mensah', 'Tan', 'Reyes', 'Fernandes', 'Walker']],
]

/** [make, model, luxury, engine, fuel] — what UAE buyers actually ask us to check. */
const CARS: [string, string, boolean, string, HistoryJob['fuel']][] = [
  ['Toyota', 'Land Cruiser', true, '4.0L V6', 'Petrol'],
  ['Toyota', 'Prado', false, '4.0L V6', 'Petrol'],
  ['Toyota', 'Camry', false, '2.5L', 'Petrol'],
  ['Toyota', 'Corolla', false, '1.6L', 'Petrol'],
  ['Toyota', 'Fortuner', false, '2.7L', 'Petrol'],
  ['Toyota', 'Hilux', false, '2.7L', 'Petrol'],
  ['Toyota', 'RAV4', false, '2.5L Hybrid', 'Hybrid'],
  ['Nissan', 'Patrol', true, '5.6L V8', 'Petrol'],
  ['Nissan', 'Altima', false, '2.5L', 'Petrol'],
  ['Nissan', 'Sunny', false, '1.6L', 'Petrol'],
  ['Nissan', 'X-Trail', false, '2.5L', 'Petrol'],
  ['Nissan', 'Kicks', false, '1.6L', 'Petrol'],
  ['Lexus', 'LX 600', true, '3.5L V6 Twin-Turbo', 'Petrol'],
  ['Lexus', 'RX 350', true, '3.5L V6', 'Petrol'],
  ['Lexus', 'ES 350', true, '3.5L V6', 'Petrol'],
  ['Lexus', 'GX 460', true, '4.6L V8', 'Petrol'],
  ['Mitsubishi', 'Pajero', false, '3.8L V6', 'Petrol'],
  ['Mitsubishi', 'Outlander', false, '2.4L', 'Petrol'],
  ['Honda', 'Accord', false, '1.5L Turbo', 'Petrol'],
  ['Honda', 'Civic', false, '2.0L', 'Petrol'],
  ['Honda', 'CR-V', false, '1.5L Turbo', 'Petrol'],
  ['Hyundai', 'Tucson', false, '2.0L', 'Petrol'],
  ['Hyundai', 'Elantra', false, '2.0L', 'Petrol'],
  ['Hyundai', 'Santa Fe', false, '2.5L', 'Petrol'],
  ['Hyundai', 'Palisade', false, '3.8L V6', 'Petrol'],
  ['Kia', 'Sportage', false, '2.0L', 'Petrol'],
  ['Kia', 'Sorento', false, '2.5L', 'Petrol'],
  ['Kia', 'Telluride', false, '3.8L V6', 'Petrol'],
  ['Kia', 'K5', false, '2.5L', 'Petrol'],
  ['Mercedes-Benz', 'C 200', true, '2.0L Turbo', 'Petrol'],
  ['Mercedes-Benz', 'E 300', true, '2.0L Turbo', 'Petrol'],
  ['Mercedes-Benz', 'G 63', true, '4.0L V8 Biturbo', 'Petrol'],
  ['Mercedes-Benz', 'GLE 450', true, '3.0L I6', 'Petrol'],
  ['BMW', 'X5', true, '3.0L I6 Turbo', 'Petrol'],
  ['BMW', 'X3', true, '2.0L Turbo', 'Petrol'],
  ['BMW', '530i', true, '2.0L Turbo', 'Petrol'],
  ['Audi', 'Q7', true, '3.0L V6 Turbo', 'Petrol'],
  ['Audi', 'Q5', true, '2.0L Turbo', 'Petrol'],
  ['Range Rover', 'Sport', true, '3.0L I6', 'Petrol'],
  ['Range Rover', 'Velar', true, '2.0L Turbo', 'Petrol'],
  ['Porsche', 'Cayenne', true, '3.0L V6 Turbo', 'Petrol'],
  ['Porsche', 'Macan', true, '2.0L Turbo', 'Petrol'],
  ['Ford', 'Explorer', false, '2.3L EcoBoost', 'Petrol'],
  ['Ford', 'Mustang', false, '5.0L V8', 'Petrol'],
  ['Ford', 'F-150', false, '3.5L V6 EcoBoost', 'Petrol'],
  ['Chevrolet', 'Tahoe', false, '5.3L V8', 'Petrol'],
  ['Chevrolet', 'Silverado', false, '5.3L V8', 'Petrol'],
  ['GMC', 'Yukon Denali', true, '6.2L V8', 'Petrol'],
  ['Jeep', 'Wrangler', false, '3.6L V6', 'Petrol'],
  ['Jeep', 'Grand Cherokee', false, '3.6L V6', 'Petrol'],
  ['MG', 'ZS', false, '1.5L', 'Petrol'],
  ['Tesla', 'Model Y', true, 'Dual Motor', 'Electric'],
  ['Tesla', 'Model 3', true, 'Single Motor', 'Electric'],
]
const COLOURS = ['White', 'Pearl White', 'Black', 'Silver', 'Grey', 'Dark Blue', 'Red', 'Beige', 'Gunmetal']

/** [area, emirate, weight] — inspection areas (all known to lib/travel.ts). */
const AREAS: [string, HistoryJob['emirate'], number][] = [
  ['Al Quoz', 'Dubai', 6],
  ['Business Bay', 'Dubai', 3],
  ['Dubai Marina', 'Dubai', 3],
  ['JVC', 'Dubai', 3],
  ['Al Barsha', 'Dubai', 4],
  ['Mirdif', 'Dubai', 2],
  ['Deira', 'Dubai', 2],
  ['Dubai Hills', 'Dubai', 2],
  ['Ras Al Khor', 'Dubai', 3],
  ['Silicon Oasis', 'Dubai', 2],
  ['Motor City', 'Dubai', 1],
  ['Jumeirah', 'Dubai', 1],
  ['Bur Dubai', 'Dubai', 1],
  ['Al Majaz', 'Sharjah', 1],
  ['Muwaileh', 'Sharjah', 2],
  ['Al Taawun', 'Sharjah', 1],
  ['Sharjah Industrial Area', 'Sharjah', 2],
]
/** Where Alpha Worldwide keeps its stock. */
const ALPHA_AREAS: [string, HistoryJob['emirate'], number][] = [
  ['Al Quoz', 'Dubai', 3],
  ['Ras Al Khor', 'Dubai', 2],
  ['Dubai Hills', 'Dubai', 1],
]

export const ALPHA_PHONE = '+971 4 388 2140'

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Park–Miller style LCG: small, fast, and the same sequence every run. */
function rng(seed: number) {
  let s = seed % 2147483647
  if (s <= 0) s += 2147483646
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

type Rand = () => number
const pick = <T,>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]
function shuffle<T>(r: Rand, xs: readonly T[]): T[] {
  const out = [...xs]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}
function weighted<T>(r: Rand, xs: readonly [T, number][]): T {
  const total = xs.reduce((a, [, w]) => a + w, 0)
  let x = r() * total
  for (const [v, w] of xs) if ((x -= w) < 0) return v
  return xs[xs.length - 1][0]
}

const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const shiftMonth = (ym: string, n: number) => {
  const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}
const daysIn = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()
const minutes = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5))

const REF_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const VIN_CHARS = 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789'

/** Months back of a YYYY-MM-DD from the current month. */
const backOf = (day: string, thisMonth: string) =>
  Number(thisMonth.slice(0, 4)) * 12 + Number(thisMonth.slice(5, 7)) - (Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)))

/** Lead-source mix (non-Alpha jobs): referrals and Google first, the social channels once their budgets start. */
function sourceMix(back: number): [HistorySource, number][] {
  if (back >= 6) return [['google', 74], ['referral', 14], ['tiktok', 4], ['meta', 3], ['other', 3], ['direct', 2]]
  if (back > HISTORY_PLAN.jumpFrom) return [['google', 66], ['tiktok', 12], ['meta', 7], ['referral', 11], ['other', 2], ['direct', 2]]
  return [['google', 62], ['tiktok', 15], ['meta', 9], ['referral', 10], ['other', 2], ['direct', 2]]
}

// ── Generation ───────────────────────────────────────────────────────────────

interface Draft {
  date: string
  slot: string
  lead: HistoryLead
  alpha: boolean
}

function build(today: string): HistoryJob[] {
  const thisMonth = today.slice(0, 7)
  const r = rng(20260101)
  const busy = new Map<string, number[]>() // `${who}|${date}` → start minutes
  const key = (who: string, date: string) => `${who}|${date}`
  const free = (who: string, date: string, slot: string) => (busy.get(key(who, date)) ?? []).every((t) => Math.abs(t - minutes(slot)) >= 120)
  const take = (who: string, date: string, slot: string) => busy.set(key(who, date), [...(busy.get(key(who, date)) ?? []), minutes(slot)])
  for (const [back, who, slot] of RESERVED) take(who, addDays(today, -back), slot)

  // 1. How many jobs each day, and who leads them.
  const drafts: Draft[] = []
  for (let back = PACE.length - 1; back >= 0; back--) {
    const ym = shiftMonth(thisMonth, -back)
    const n = daysIn(ym)
    const days = Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`)
    // Fridays are quiet, weekends busy; ±25% day to day.
    const weight = (d: string) => {
      const wd = new Date(`${d}T12:00:00Z`).getUTCDay()
      return (wd === 5 ? 0.55 : wd === 6 ? 1.15 : wd === 0 ? 1.1 : 1) * (0.75 + r() * 0.5)
    }
    const weights = days.map(weight)
    const total = weights.reduce((a, w) => a + w, 0)
    // The month's exact total (pro rata to yesterday in the running month), spread
    // over its days by largest remainder — so the growth curve holds month to month.
    const past = days.map((d, i) => (d < today ? i : -1)).filter((i) => i >= 0)
    const target = Math.round((PACE[back] * past.reduce((a, i) => a + weights[i], 0)) / total)
    const exact = past.map((i) => (PACE[back] * weights[i]) / total)
    const counts = exact.map(Math.floor)
    const order = past.map((_, k) => k).sort((a, b) => exact[b] - counts[b] - (exact[a] - counts[a]))
    for (let k = 0, left = target - counts.reduce((a, c) => a + c, 0); k < order.length && left > 0; k++, left--) counts[order[k]]++
    past.forEach((i, k) => {
      const date = days[i]
      for (let j = 0; j < counts[k]; j++) {
        const alpha = r() < (back >= 6 ? 0.04 : 0.07)
        let lead: HistoryLead =
          back > HISTORY_PLAN.fahadFrom ? 'demo-k' : !alpha && r() < (SOLO[back] ?? 0) ? 'demo-a' : r() < (back > HISTORY_PLAN.jumpFrom ? 0.55 : 0.5) ? 'demo-k' : 'demo-f'
        const slots = shuffle(r, SLOTS)
        let slot = slots.find((s) => free(lead, date, s))
        if (!slot && lead !== 'demo-k') {
          lead = 'demo-k'
          slot = slots.find((s) => free(lead, date, s))
        }
        if (!slot && back <= HISTORY_PLAN.fahadFrom) {
          lead = 'demo-f'
          slot = slots.find((s) => free(lead, date, s))
        }
        if (!slot) continue // a full day: the customer took another day
        take(lead, date, slot)
        drafts.push({ date, slot, lead, alpha })
      }
    })
  }
  drafts.sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot) || a.lead.localeCompare(b.lead))

  // 2. Abdullah collects cash on his solo jobs; Cash control's "now" needs some
  //    of it from the week before the last Monday (his partial handover).
  const lastMonday = (() => {
    for (let d = addDays(today, -1); ; d = addDays(d, -1)) if (new Date(`${d}T12:00:00Z`).getUTCDay() === 1) return d
  })()

  // 3. The details.
  const usedIds = new Set<string>()
  const usedPhones = new Set<string>()
  const seqByYear = new Map<string, number>()
  const customers: { name: string; phone: string }[] = []
  const jobs: HistoryJob[] = []
  drafts.forEach((d, i) => {
    const n = i + 1
    const back = backOf(d.date, thisMonth)
    const late = back <= HISTORY_PLAN.jumpFrom

    let id = ''
    for (let h = n * 2654435761; !id || usedIds.has(id); h += 97) {
      let x = h >>> 0
      id = 'CCB-'
      for (let k = 0; k < 6; k++) {
        id += REF_CHARS[x % REF_CHARS.length]
        x = Math.floor(x / REF_CHARS.length) + (k + 1) * 11
      }
    }
    usedIds.add(id)

    const year = d.date.slice(0, 4)
    const seq = (seqByYear.get(year) ?? 3) + 1
    seqByYear.set(year, seq)

    const source: HistorySource = d.alpha ? 'alpha' : weighted(r, sourceMix(back))
    const social = source === 'tiktok' || source === 'meta'
    const attribution = source === 'google' ? (r() < 0.88 ? 'paid' : 'organic') : social ? (r() < 0.65 ? 'paid' : 'organic') : null

    const pkg: HistoryJob['pkg'] = d.alpha ? 'premium' : r() < (d.lead === 'demo-a' ? 0.3 : late ? 0.56 : 0.5) ? 'premium' : 'standard'
    let method: HistoryMethod = d.alpha
      ? 'invoice'
      : weighted<HistoryMethod>(r, d.lead === 'demo-a' ? [['online', 45], ['cash', 50], ['deposit', 5]] : [['online', 58], ['cash', 27], ['bank_transfer', 7], ['deposit', 8]])
    // Abdullah's cash from the week before the last Monday (see 2).
    if (d.lead === 'demo-a' && d.date < lastMonday && d.date >= addDays(lastMonday, -7)) method = 'cash'
    const balanceMethod = method === 'deposit' ? (r() < 0.7 ? 'cash' : 'online') : null

    // ~3% are returning customers checking another car.
    let customer: { name: string; phone: string }
    if (!d.alpha && customers.length > 20 && r() < 0.03) customer = pick(r, customers)
    else if (d.alpha) customer = { name: 'Alpha Worldwide', phone: ALPHA_PHONE }
    else {
      let phone = ''
      for (let h = n * 7919 + 104729; !phone || usedPhones.has(phone); h += 7) {
        const digits = String(1_000_000 + ((h * 48271) % 9_000_000))
        phone = `+971 5${pick(r, ['0', '2', '4', '5', '6', '8'])} ${digits.slice(0, 3)} ${digits.slice(3)}`
      }
      usedPhones.add(phone)
      const [firsts, lasts] = weighted(r, NAMES.map(([w, f, l]): [[string[], string[]], number] => [[f, l], w]))
      customer = { name: `${pick(r, firsts)} ${pick(r, lasts)}`, phone }
      customers.push(customer)
    }

    const luxury = pkg === 'premium' && r() < 0.65
    const pool = CARS.filter((c) => c[2] === luxury)
    const [make, model, , engine, fuel] = pick(r, pool)
    // Used cars: one to twelve years old, mostly recent.
    const age = 1 + Math.min(11, Math.floor(r() * r() * 12))
    const carYear = String(Number(year) - age)
    const [area, emirate] = weighted(r, (d.alpha ? ALPHA_AREAS : AREAS).map(([a, e, w]): [[string, HistoryJob['emirate']], number] => [[a, e], w]))

    let vin = ''
    let x = (n * 104729 + 7) >>> 0
    for (let k = 0; k < 17; k++) {
      vin += VIN_CHARS[x % VIN_CHARS.length]
      x = (x * 31 + 17 + k * 13) % 1_000_003
    }
    const plateNo = String(10_000 + Math.floor(r() * 89_999))
    const plate = emirate === 'Sharjah' ? `Sharjah ${1 + Math.floor(r() * 3)} ${plateNo}` : `Dubai ${pick(r, ['A', 'B', 'C', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'M', 'N', 'P', 'R', 'S', 'T', 'Z'])} ${plateNo}`

    // Booked 0–3 days ahead; same-day bookings are made in the morning.
    const ahead = Math.floor(r() * r() * 4)
    const hour = ahead === 0 ? 7 + Math.floor(r() * Math.max(1, Math.floor(minutes(d.slot) / 60) - 8)) : 9 + Math.floor(r() * 12)
    const createdAt = new Date(`${addDays(d.date, -ahead)}T${String(hour).padStart(2, '0')}:${String(Math.floor(r() * 60)).padStart(2, '0')}:00+04:00`).toISOString()

    const roll = r()
    jobs.push({
      n,
      bookingId: id,
      reportId: `demo-h-${String(n).padStart(4, '0')}`,
      ref: `CCR-${year}-${String(seq).padStart(4, '0')}`,
      date: d.date,
      slot: d.slot,
      createdAt,
      lead: d.lead,
      shadow: d.lead === 'demo-k' && !d.alpha && r() < (SHADOW[back] ?? 0),
      pkg,
      alpha: d.alpha,
      account: d.alpha ? 'alpha' : null,
      price: pkg === 'premium' ? 399 : 299,
      source,
      attribution,
      method,
      balanceMethod,
      customer: customer.name,
      phone: customer.phone,
      car: [carYear, make, model],
      engine,
      fuel,
      colour: pick(r, COLOURS),
      specs: weighted(r, [['GCC', 82], ['American', 10], ['Japanese', 4], ['European', 4]]),
      area,
      emirate,
      vin,
      plate,
      odometer: Math.max(4_000, Math.round((age * 17_500 + r() * 15_000) / 100) * 100),
      profile: roll < 0.36 ? 'clean' : roll < 0.78 ? 'wear' : roll < 0.94 ? 'issues' : 'avoid',
    })
  })

  // A trainee can't shadow Khalid on a day he is out on his own jobs.
  const soloDays = new Set(jobs.filter((j) => j.lead === 'demo-a').map((j) => j.date))
  for (const j of jobs) if (j.shadow && soloDays.has(j.date)) j.shadow = false

  // The second B2B account: every other Alpha job from CASHCARS_FROM is Cash & Cars'.
  // Re-labelled after the build — no extra random draws — so every total (revenue,
  // cars, margin) and every other job stays exactly as before; only the B2B split moves.
  let b2b = 0
  for (const j of jobs) {
    if (!j.alpha || j.date < CASHCARS_FROM || b2b++ % 2 === 0) continue
    j.account = 'cashandcars'
    j.source = 'cashandcars'
    j.customer = 'Cash and Cars Auctions LLC'
    j.phone = CASHCARS_PHONE
    // The car's location stays: moving it would change the drives, and with them fuel and profit.
  }
  return jobs
}

/** When the demo's Cash & Cars work starts (the real account joined on 2026-10-30). */
const CASHCARS_FROM = '2026-08-01'
export const CASHCARS_PHONE = '+971 50 933 4067'

// Built once per server process (dev: survives hot reloads). Bump on changes —
// every store built from the history (historyStore) rebuilds with it.
export const HISTORY_VERSION = 'v8'

const slots = globalThis as unknown as Record<string, { v: string; state: unknown } | undefined>

/**
 * A demo store built from the history, held on globalThis under `name` so a
 * dev session keeps its changes across hot reloads — and rebuilt whenever the
 * history's version changes, so no store keeps jobs the others no longer have.
 */
export function historyStore<T>(name: string, build: () => T, onBuild?: () => void): T {
  const slot = slots[name]
  if (slot?.v === HISTORY_VERSION) return slot.state as T
  const state = build()
  slots[name] = { v: HISTORY_VERSION, state }
  onBuild?.()
  return state
}

/** Every demo job from the first month of the story to yesterday, oldest first. */
export function historyJobs(): HistoryJob[] {
  return historyStore('__crescentHistoryDemo', () => build(dubaiToday()))
}

/** YYYY-MM of the first month of the story. */
export function historyFirstMonth(): string {
  return shiftMonth(dubaiToday().slice(0, 7), -(PACE.length - 1))
}

/** YYYY-MM `back` months before the current one. */
export function historyMonth(back: number): string {
  return shiftMonth(dubaiToday().slice(0, 7), -back)
}

/**
 * Every report filed on the history's cars as { inspector, VIN, day } — the
 * lead's, plus Abdullah's own on the cars he shadowed. The shape of
 * lib/operating-costs-demo.ts DemoInspection, so the running-costs demo can
 * count the same jobs (and drive the same days) as Payroll and P&L.
 */
export function historyInspections(): { inspector_id: string; vin: string; inspection_date: string }[] {
  return historyJobs().flatMap((j) => [
    { inspector_id: j.lead, vin: j.vin, inspection_date: j.date },
    ...(j.shadow ? [{ inspector_id: 'demo-a', vin: j.vin, inspection_date: j.date }] : []),
  ])
}
