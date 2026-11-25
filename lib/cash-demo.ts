import { DEMO_PROFILE } from './demo'
import { demoBookingsState } from './bookings-demo'
import { historyJobs, historyStore } from './history-demo'
import { lotOutstanding, toCents, fromCents, type CustodyMove, type Stage } from './cash-batch'

/**
 * Preview-mode (IS_DEMO) cash (client mockup v591): every inspector — Khalid
 * too — keeps the cash they collect until Ronit records receiving it. There
 * are no inspector-to-inspector handovers any more.
 *
 * Every cash job is a booking in the bookings demo (lib/bookings-demo.ts): the
 * year's history (lib/history-demo.ts) plus today's and upcoming jobs, so a
 * cash job collected at the My Jobs cash gate — or a deposit balance taken in
 * cash — shows up in Cash control, and P&L counts the same money. This store
 * holds what reached Ronit.
 *
 * A receipt is stored like the old month-end handover (a stage-2 transfer from
 * the inspector to the CEO, one line per job it covered), so the live tables
 * (035) can hold the same shape later and Home / P&L keep reading it.
 *
 * The seed, relative to today:
 *  - before two months back: the old single-stage 1st / 15th handovers (026),
 *    one of them AED 20 short — already reconciled history;
 *  - two months back and last month: two weekly-chain handovers to Khalid and
 *    his month-end handover to Ronit (two months back, the old model), then
 *    last month Ronit received from each inspector at month-end — except the
 *    end of Abdullah's month, which he still holds (overdue);
 *  - this month: Khalid's cash received up to a few days ago, Fahad's received
 *    in part (one job part-received), Abdullah's not received yet.
 * Held on globalThis so the server actions can change it during a dev session;
 * it resets when the server restarts.
 */

export interface DemoPerson {
  id: string
  name: string
  role: 'admin' | 'inspector'
  manager?: boolean
}

export interface DemoCashBooking {
  id: string
  inspection_date: string
  slot_time: string
  customer_name: string
  car: string
  total_price: number
  payment_method: 'cash' | 'deposit'
  deposit_aed: number | null
  assigned_inspector: string
  cash_collected_at: string | null
  cash_collected_by: string | null
  cash_collected_amount: number | null
}

/** A single-stage handover (026), kept as completed history. */
export interface DemoHandover {
  id: string
  booking_id: string
  collector_id: string
  expected_aed: number
  received_aed: number
  received_by: string
  handed_over_at: string
  note: string | null
}

export interface DemoTransfer {
  id: string
  stage: Stage
  from_id: string
  to_id: string
  transfer_date: string
  sent_aed: number
  received_aed: number
  note: string | null
  recorded_by: string
  created_at: string
  /** Migration 047: 'receipt' = v591 "Receive from" (inspector → CEO); 'handover' = the old two-stage chain. */
  kind?: 'handover' | 'receipt'
}

export interface DemoTransferItem {
  transfer_id: string
  booking_id: string
  sent_aed: number
  received_aed: number
}

interface DemoCashState {
  people: DemoPerson[]
  bookings: DemoCashBooking[]
  handovers: DemoHandover[]
  transfers: DemoTransfer[]
  items: DemoTransferItem[]
  /** booking id → when its cash reached the CEO in full. */
  reconciledAt: Record<string, string>
  /**
   * The old weekly handover day. There is no weekly handover any more (v591);
   * -1 so Settings' "day off can't be the handover day" check never fires.
   */
  weeklyDay: number
  /** Receipt ids, for unique ids after an undo. */
  seq: number
}

export const DEMO_MANAGER_ID = 'demo-k'
export const DEMO_CEO_ID = 'demo-r'

/** The CEO preview session is the generic demo admin; in the cash books it is Ronit. */
export const demoCustodyId = (sessionId: string) => (sessionId === DEMO_PROFILE.id ? DEMO_CEO_ID : sessionId)

// ── Dates (Asia/Dubai, UTC+4, no DST) ─────────────────────────────────────────

const dubaiDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(d)
const shiftDay = (day: string, n: number) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
const at = (day: string, time: string) => new Date(`${day}T${time}:00+04:00`).toISOString()
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay()
const monthStart = (day: string, back: number) => {
  const [y, m] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 10)
}
const lastDayOf = (day: string) => {
  const [y, m] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}
const addMinutes = (hm: string, n: number) => {
  const t = Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5)) + n
  return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

// ── Seed ─────────────────────────────────────────────────────────────────────

/** The history's cash jobs (lib/history-demo.ts) as cash rows: cash on site, or a deposit balance taken in cash. */
function historyCashRows(): DemoCashBooking[] {
  return historyJobs()
    .filter((j) => j.method === 'cash' || (j.method === 'deposit' && j.balanceMethod === 'cash'))
    .map((j) => {
      const collected = at(j.date, addMinutes(j.slot, 100))
      return {
        id: j.bookingId,
        inspection_date: j.date,
        slot_time: j.slot,
        customer_name: j.customer,
        car: `${j.car[1]} ${j.car[2]} ${j.car[0]}`,
        total_price: j.price,
        payment_method: j.method === 'deposit' ? 'deposit' : 'cash',
        deposit_aed: j.method === 'deposit' ? 100 : null,
        assigned_inspector: j.lead,
        cash_collected_at: collected,
        cash_collected_by: j.lead,
        cash_collected_amount: j.method === 'deposit' ? j.price - 100 : j.price,
      }
    })
}

type Row = Pick<DemoCashBooking, 'id' | 'inspection_date' | 'slot_time' | 'cash_collected_at' | 'cash_collected_by' | 'assigned_inspector' | 'cash_collected_amount' | 'total_price' | 'payment_method' | 'deposit_aed'>

/** Who answers for a row's cash: whoever took it on site. */
const collectorOf = (b: Pick<Row, 'cash_collected_by' | 'assigned_inspector'>) => b.cash_collected_by || b.assigned_inspector || null

function seed(): DemoCashState {
  const now = new Date()
  const today = dubaiDay(now)
  const people: DemoPerson[] = [
    { id: 'demo-k', name: 'Khalid Rahman', role: 'inspector', manager: true },
    { id: 'demo-f', name: 'Fahad Baber', role: 'inspector' },
    { id: 'demo-a', name: 'Abdullah Saeed', role: 'inspector' },
    { id: DEMO_CEO_ID, name: 'Ronit Grewal', role: 'admin' },
  ]
  const s: DemoCashState = { people, bookings: [], handovers: [], transfers: [], items: [], reconciledAt: {}, weeklyDay: -1, seq: 0 }

  // 1. Cash collected on site: the history's cash jobs (they live in the bookings demo, as revenue).
  const rows = historyCashRows()
  const legacyFrom = monthStart(today, 3)
  const chainMonth = monthStart(today, 2).slice(0, 7)
  const lastMonth = monthStart(today, 1).slice(0, 7)
  const thisMonth = today.slice(0, 7)
  // Today: a deposit balance Fahad took in cash a couple of hours ago (this store's own row).
  const recent = new Date(now.getTime() - 2 * 3600_000)
  s.bookings.push({
    id: 'CCB-RS7Q4D',
    inspection_date: dubaiDay(recent),
    slot_time: '10:30',
    customer_name: 'Reem Al Shamsi',
    car: 'Nissan Patrol 2020',
    total_price: 499,
    payment_method: 'deposit',
    deposit_aed: 100,
    assigned_inspector: 'demo-f',
    cash_collected_at: recent.toISOString(),
    cash_collected_by: 'demo-f',
    cash_collected_amount: 399,
  })

  // 2. Before two-stage custody: single-stage handovers to the CEO on the 15th and the 1st (026).
  const mid = `${legacyFrom.slice(0, 7)}-15`
  let shortDone = false
  for (const b of rows) {
    const day = b.inspection_date
    if (day >= `${chainMonth}-01`) continue
    const handedDay = Number(day.slice(8, 10)) < 15 ? `${day.slice(0, 7)}-15` : monthStart(shiftDay(lastDayOf(day), 1), 0)
    const expected = b.cash_collected_amount ?? b.total_price
    // One handover three months back was AED 20 short.
    const short = !shortDone && b.cash_collected_by === 'demo-f' && handedDay === mid
    if (short) shortDone = true
    s.handovers.push({
      id: `demo-ho-${b.id}`,
      booking_id: b.id,
      collector_id: b.cash_collected_by!,
      expected_aed: expected,
      received_aed: short ? expected - 20 : expected,
      received_by: DEMO_CEO_ID,
      handed_over_at: at(handedDay, '18:00'),
      note: short ? 'Customer paid AED 20 less — discount agreed on site.' : null,
    })
  }

  // 3. Two months back, the old chain: Fahad and Abdullah to Khalid on Mondays, Khalid to Ronit at month-end.
  //    Ronit's receipts read through to whoever collected (Fahad's cash "received via Khalid").
  const chainRows = rows.filter((b) => b.inspection_date.startsWith(chainMonth))
  const chainEnd = lastDayOf(`${chainMonth}-01`)
  for (let day = `${chainMonth}-01`; day <= chainEnd && day < today; day = shiftDay(day, 1)) {
    if (weekday(day) !== 1) continue
    for (const from of ['demo-f', 'demo-a']) {
      const lots = chainRows.filter((b) => collectorOf(b) === from && b.inspection_date < day && !s.items.some((i) => i.booking_id === b.id))
      const total = fromCents(lots.reduce((a, b) => a + toCents(cashOf(b)), 0))
      if (total <= 0) continue
      pushTransfer(s, { stage: 1, from, to: DEMO_MANAGER_ID, date: day, note: null, createdAt: at(day, from === 'demo-f' ? '21:20' : '21:40') }, lots.map((b) => ({ id: b.id, amount: cashOf(b) })), rows)
    }
  }
  if (chainEnd < today) {
    const lines = chainRows.map((b) => ({ id: b.id, amount: cashOf(b) }))
    if (lines.length) pushTransfer(s, { stage: 2, from: DEMO_MANAGER_ID, to: DEMO_CEO_ID, date: chainEnd, note: null, createdAt: at(chainEnd, '22:15') }, lines, rows)
  }

  // 4. Last month: Ronit received from each person at month-end — Abdullah kept his last two jobs (overdue now).
  const lastEnd = lastDayOf(`${lastMonth}-01`)
  for (const who of ['demo-k', 'demo-f', 'demo-a']) {
    const lots = rows.filter((b) => collectorOf(b) === who && b.inspection_date.startsWith(lastMonth)).sort(oldestFirst)
    const take = who === 'demo-a' ? lots.slice(0, Math.max(0, lots.length - 2)) : lots
    const amount = take.reduce((a, b) => a + cashOf(b), 0)
    if (amount > 0) receive(s, { from: who, month: lastMonth, date: lastEnd, amount, note: who === 'demo-a' ? 'Rest next week.' : null, createdAt: at(lastEnd, '20:00') }, rows)
  }

  // 5. This month: Khalid's cash received up to five days ago, Fahad's in part, Abdullah's not yet.
  const receiptDay = shiftDay(today, -4)
  if (receiptDay.startsWith(thisMonth)) {
    const mine = (who: string) => rows.filter((b) => collectorOf(b) === who && b.inspection_date.startsWith(thisMonth) && b.inspection_date < receiptDay).sort(oldestFirst)
    const k = mine('demo-k').reduce((a, b) => a + cashOf(b), 0)
    if (k > 0) receive(s, { from: 'demo-k', month: thisMonth, date: receiptDay, amount: k, note: null, createdAt: at(receiptDay, '19:30') }, rows)
    // Fahad: everything but his last two jobs, plus AED 200 of the older one of them — it shows as part-received.
    const f = mine('demo-f')
    if (f.length >= 2) {
      const amount = f.slice(0, -2).reduce((a, b) => a + cashOf(b), 0) + Math.min(200, cashOf(f[f.length - 2]) - 1)
      receive(s, { from: 'demo-f', month: thisMonth, date: receiptDay, amount, note: 'Short of change — rest at the next meeting.', createdAt: at(receiptDay, '19:45') }, rows)
    }
  }
  return s
}

const cashOf = (b: Pick<Row, 'cash_collected_amount' | 'total_price' | 'payment_method' | 'deposit_aed'>) => demoCashAmount(b)
const oldestFirst = (a: Row, b: Row) => a.inspection_date.localeCompare(b.inspection_date) || (a.slot_time ?? '').localeCompare(b.slot_time ?? '') || a.id.localeCompare(b.id)

export function cashDemoState(): DemoCashState {
  return historyStore('__crescentCashDemoV591', seed)
}

// ── Both demo stores as one set of cash bookings ─────────────────────────────

export interface DemoLotRow extends DemoCashBooking {
  booking_status: string
  /** Which store owns the row (for collect / undo). */
  store: 'cash' | 'bookings'
}

/** Every demo booking that is or was cash: the seeded history plus the bookings demo's jobs. */
export function demoCashRows(): DemoLotRow[] {
  const s = cashDemoState()
  const rows: DemoLotRow[] = s.bookings.map((b) => ({ ...b, booking_status: 'completed', store: 'cash' }))
  let live: ReturnType<typeof demoBookingsState>['bookings'] = []
  try {
    live = demoBookingsState().bookings
  } catch {
    live = []
  }
  for (const b of live) {
    const collected = Boolean(b.cash_collected_at)
    if (!collected && b.payment_method !== 'cash') continue
    rows.push({
      id: b.id,
      inspection_date: b.inspection_date,
      slot_time: b.slot_time,
      customer_name: b.customer_name,
      car: [b.car_make, b.car_model, b.car_year].filter(Boolean).join(' '),
      total_price: b.total_price,
      payment_method: b.payment_method === 'deposit' ? 'deposit' : 'cash',
      deposit_aed: b.deposit_aed ?? null,
      assigned_inspector: b.assigned_inspector ?? '',
      cash_collected_at: b.cash_collected_at ?? null,
      cash_collected_by: b.cash_collected_by ?? null,
      cash_collected_amount: b.cash_collected_amount ?? null,
      booking_status: b.booking_status,
      store: 'bookings',
    })
  }
  return rows
}

/** AED taken on site for a row (NULL amount on older rows = the price; a deposit's balance otherwise). */
export const demoCashAmount = (b: Pick<DemoCashBooking, 'cash_collected_amount' | 'total_price' | 'payment_method' | 'deposit_aed'>) =>
  b.cash_collected_amount ?? (b.payment_method === 'deposit' ? b.total_price - (b.deposit_aed ?? 0) : b.total_price)

/** Handover / receipt lines per booking, as custody moves. */
export function demoMoves(s: DemoCashState = cashDemoState()): Map<string, CustodyMove[]> {
  const byId = new Map(s.transfers.map((t) => [t.id, t]))
  const out = new Map<string, CustodyMove[]>()
  for (const i of s.items) {
    const t = byId.get(i.transfer_id)
    if (!t) continue
    const list = out.get(i.booking_id) ?? []
    list.push({ stage: t.stage, fromId: t.from_id, toId: t.to_id, date: t.transfer_date, at: t.created_at, sent: i.sent_aed, received: i.received_aed })
    out.set(i.booking_id, list)
  }
  return out
}

/** Append a transfer and its lines (each line received in full); a receipt stamps the jobs it clears. */
function pushTransfer(
  s: DemoCashState,
  t: { stage: Stage; from: string; to: string; date: string; note: string | null; createdAt: string; kind?: 'handover' | 'receipt' },
  lines: { id: string; amount: number }[],
  rows: Row[],
): string {
  s.seq += 1
  const id = `demo-tr-${s.seq}-${t.date}`
  const total = fromCents(lines.reduce((a, l) => a + toCents(l.amount), 0))
  s.transfers.push({ id, stage: t.stage, from_id: t.from, to_id: t.to, transfer_date: t.date, sent_aed: total, received_aed: total, note: t.note, recorded_by: t.to, created_at: t.createdAt, kind: t.kind ?? 'handover' })
  for (const l of lines) s.items.push({ transfer_id: id, booking_id: l.id, sent_aed: l.amount, received_aed: l.amount })
  if (t.stage === 2) {
    // All of a job's cash has reached the CEO: reconciled (Home / P&L read the stamp).
    const moves = demoMoves(s)
    const byId = new Map(rows.map((r) => [r.id, r]))
    for (const l of lines) {
      const b = byId.get(l.id)
      if (b && lotOutstanding(demoCashAmount(b), moves.get(l.id) ?? []) <= 0) s.reconciledAt[l.id] = t.createdAt
    }
  }
  return id
}

/**
 * What `personId` still owes of the month's cash jobs, oldest job first
 * (inspection date, then time). A lot's owed amount = collected − what
 * reached the CEO − any old shortfall.
 */
export function demoOwedLots(personId: string, month: string, rows: Row[] = demoCashRows(), s: DemoCashState = cashDemoState()): { id: string; owed: number; collectedDay: string }[] {
  const legacy = new Set(s.handovers.map((h) => h.booking_id))
  const moves = demoMoves(s)
  return rows
    .filter((b) => b.cash_collected_at && collectorOf(b) === personId && b.inspection_date.startsWith(month) && !legacy.has(b.id) && !s.reconciledAt[b.id])
    .sort(oldestFirst)
    .map((b) => ({ id: b.id, owed: lotOutstanding(demoCashAmount(b), moves.get(b.id) ?? []), collectedDay: dubaiDay(new Date(b.cash_collected_at!)) }))
    .filter((l) => l.owed > 0)
}

/** Ronit receives `amount` from a person: applied to their oldest owed jobs of `month` first (or to one job). */
function receive(
  s: DemoCashState,
  input: { from: string; month: string; date: string; amount: number; note: string | null; createdAt: string; bookingId?: string },
  rows: Row[],
): string | null {
  let left = toCents(input.amount)
  const lines: { id: string; amount: number }[] = []
  for (const l of demoOwedLots(input.from, input.month, rows, s)) {
    if (left <= 0) break
    if (input.bookingId && l.id !== input.bookingId) continue
    if (l.collectedDay > input.date) continue
    const take = Math.min(left, toCents(l.owed))
    lines.push({ id: l.id, amount: fromCents(take) })
    left -= take
  }
  if (!lines.length) return null
  return pushTransfer(s, { stage: 2, from: input.from, to: DEMO_CEO_ID, date: input.date, note: input.note, createdAt: input.createdAt, kind: 'receipt' }, lines, rows)
}

export type DemoReceiveError = 'BAD_FROM' | 'BAD_AMOUNT' | 'BALANCE_CHANGED' | 'EXCEEDS_OWED' | 'NOT_COLLECTED_BY_DATE'

/** The CEO records cash received from one person (the server action checks the role, month and lock). */
export function demoReceiveCash(input: {
  from: string
  month: string
  date: string
  amount: number
  note: string | null
  /** What the dialog showed them owing — a mismatch means it changed meanwhile. */
  expectedOwed: number
  bookingId?: string
}): { ok: true } | { ok: false; code: DemoReceiveError } {
  const s = cashDemoState()
  const from = s.people.find((p) => p.id === input.from)
  if (!from || from.role !== 'inspector') return { ok: false, code: 'BAD_FROM' }
  const amount = toCents(input.amount)
  if (amount <= 0) return { ok: false, code: 'BAD_AMOUNT' }
  const rows = demoCashRows()
  const lots = demoOwedLots(input.from, input.month, rows, s).filter((l) => !input.bookingId || l.id === input.bookingId)
  const owed = lots.reduce((a, l) => a + toCents(l.owed), 0)
  if (toCents(input.expectedOwed) !== owed) return { ok: false, code: 'BALANCE_CHANGED' }
  if (amount > owed) return { ok: false, code: 'EXCEEDS_OWED' }
  const byDate = lots.filter((l) => l.collectedDay <= input.date).reduce((a, l) => a + toCents(l.owed), 0)
  if (amount > byDate) return { ok: false, code: 'NOT_COLLECTED_BY_DATE' }
  receive(s, { ...input, createdAt: new Date().toISOString() }, rows)
  return { ok: true }
}

/**
 * A receipt: Ronit receiving a person's own cash (a stage-2 transfer whose
 * every job that person collected). The old chain's month-end handover from
 * Khalid carried the team's cash — that is history, not undoable.
 */
export function demoIsReceipt(transferId: string, rows: Row[] = demoCashRows(), s: DemoCashState = cashDemoState()): boolean {
  const t = s.transfers.find((x) => x.id === transferId)
  if (!t || t.stage !== 2) return false
  const byId = new Map(rows.map((r) => [r.id, r]))
  return s.items.filter((i) => i.transfer_id === t.id).every((i) => {
    const b = byId.get(i.booking_id)
    return b && collectorOf(b) === t.from_id
  })
}

/** Undo one receipt: the jobs it covered are owed again. Returns the months (YYYY-MM) of those jobs. */
export function demoUndoReceipt(transferId: string): { ok: true; months: string[] } | { ok: false; code: 'NOT_FOUND' | 'NOT_A_RECEIPT' } {
  const s = cashDemoState()
  const rows = demoCashRows()
  const t = s.transfers.find((x) => x.id === transferId)
  if (!t) return { ok: false, code: 'NOT_FOUND' }
  if (!demoIsReceipt(transferId, rows, s)) return { ok: false, code: 'NOT_A_RECEIPT' }
  const byId = new Map(rows.map((r) => [r.id, r]))
  const ids = s.items.filter((i) => i.transfer_id === t.id).map((i) => i.booking_id)
  s.transfers = s.transfers.filter((x) => x.id !== t.id)
  s.items = s.items.filter((i) => i.transfer_id !== t.id)
  for (const id of ids) delete s.reconciledAt[id]
  return { ok: true, months: [...new Set(ids.map((id) => byId.get(id)?.inspection_date.slice(0, 7)).filter((m): m is string => Boolean(m)))] }
}

/** Active team day offs (from the bookings demo, which Settings edits). */
export function demoDaysOff(): Map<string, number | null> {
  try {
    return new Map(demoBookingsState().inspectors.map((i) => [i.id, i.day_off]))
  } catch {
    return new Map()
  }
}
