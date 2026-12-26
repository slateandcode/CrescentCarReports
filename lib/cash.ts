import { createClient } from '@/lib/supabase/server'
import { fetchAll, isMissingSchema } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { MON, lotHoldings, weekdayOf, type CustodyMove, type Stage } from '@/lib/cash-batch'

export { DAY_NAMES, dayLabel, weekdayOf } from '@/lib/cash-batch'

/**
 * Business → Cash control server data (route /cash). The page reads the cash
 * book further down (getCashBook — client mockup v591: each person answers to
 * the CEO). getCashData is the open-lot read Home, P&L and the book's
 * "other months" line use; it still speaks the two-stage custody of v456
 * (lib/cash-batch.ts; schema: supabase/migrations/035_cash_custody.sql),
 * whose tables the receipts are stored in.
 *
 * A LOT is any booking with cash_collected_at — a cash job (its price) or a
 * deposit booking whose balance was paid in cash (cash_collected_amount; NULL
 * on older rows = total_price). Its cash moves:
 *   to collect → a cash job not collected yet (payment_method = 'cash')
 *   held       → with the collector; stage 1 (weekly) moves it to the manager,
 *                stage 2 (month-end) from the manager to the CEO
 *   reconciled → it all reached the CEO (bookings.cash_reconciled_at), or it
 *                went through the old single-stage handover (026)
 *
 * The CEO and the manager see the whole team; an inspector sees their own
 * cash (RLS limits what they can read — the filters here make it explicit).
 * Without migration 035 everything still reads: cash sits with whoever
 * collected it, and recording a handover asks for the migration.
 */

// ── Time helpers (Asia/Dubai, UTC+4, no DST) ──────────────────────────────────

export function dubaiToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
}

/** "15 Oct" (months spelled by hand: ICU's en-GB short September is "Sept"). */
export function shortDay(day: string): string {
  return `${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1]}`
}

/** "2026-09-15" — the Dubai calendar day of a timestamp. */
const DUBAI_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' })
export function dubaiDayOf(iso: string): string {
  return DUBAI_DAY.format(new Date(iso))
}

/** "27 Sep, 15:35" in Dubai time. */
export function dubaiDateTime(iso: string): string {
  const time = new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Dubai' })
  return `${shortDay(dubaiDayOf(iso))}, ${time}`
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export const addDays = (day: string, n: number) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** The first `weekday` on or after `day` — cash collected on handover day goes that night. */
export const nextWeekly = (day: string, weekday: number) => addDays(day, (weekday - weekdayOf(day) + 7) % 7)

/** Last calendar day of the month of a YYYY-MM or YYYY-MM-DD. */
export const monthEnd = (ymOrDay: string) => {
  const [y, m] = ymOrDay.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

export const isCashMonth = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)
export const addMonths = (ym: string, n: number) => {
  const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}
/** "October 2026" */
export const cashMonthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
/** "October" */
export const cashMonthName = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1]

/** ?m= when it is a valid month up to the current one; else the current month. */
export function parseCashMonth(v: string | undefined | null, today: string = dubaiToday()): string {
  const current = today.slice(0, 7)
  return isCashMonth(v) && v <= current ? v : current
}

/** Weekly handover day when none is saved (or 035 isn't applied): Monday, as agreed with the client. */
export const DEFAULT_WEEKLY_DAY = 1

// ── Types ────────────────────────────────────────────────────────────────────

export interface CashPerson {
  id: string
  /** First name, as shown across the page. */
  name: string
}

/** Where a person sits in the custody chain. */
export type Custody = 'inspector' | 'manager' | 'ceo'

export interface CashJob {
  /** Booking reference (CCB-…). */
  id: string
  inspectionDate: string
  /** 'HH:mm' start of the job (Dubai). */
  slotTime: string | null
  customer: string
  car: string
  /**
   * AED. To collect: the price due. Held: what `holderId` holds of this
   * booking's cash (a partial handover splits one booking across holders).
   */
  amount: number
  inspectorId: string | null
  inspectorName: string | null
  collectedAt: string | null
  /** Who took the cash on site. */
  collectorId: string | null
  collectorName: string | null
  /** AED taken on site for the whole booking (0 while still to collect). */
  collected: number
  /** Deposit booking: this cash is the balance (reconciled = paid in full). */
  deposit: boolean
  /** Who holds this cash now (to collect: null). */
  holderId: string | null
  holderName: string | null
  /** The handover it goes through next: 1 weekly to the manager, 2 month-end to the CEO. */
  stage: Stage | null
  /** Day the holder got it (collection day, or the weekly handover day for the manager). */
  heldSince: string | null
  /** A handover of it can't be dated before this day. */
  availableFrom: string | null
  /** When the holder is due to hand it over (YYYY-MM-DD). */
  dueDate: string | null
  /** Nothing of it has been handed over yet: "Undo collection" is still possible. */
  untouched: boolean
  /** Booking cancelled after the cash was collected — the money still has to come in (or be refunded). */
  cancelled: boolean
}

/** A single-stage handover from before two-stage custody (026), read as completed history. */
export interface CashHandover {
  id: string
  bookingId: string
  collectorId: string | null
  collectorName: string | null
  receivedById: string | null
  receivedByName: string | null
  expected: number
  received: number
  /** received − expected; negative = short. */
  difference: number
  handedOverAt: string
  note: string | null
  jobDate?: string | null
  jobTime?: string | null
  collectedAt?: string | null
}

export interface CashTransferItem {
  bookingId: string
  customer: string
  car: string
  jobDate: string | null
  jobTime: string | null
  collectedAt: string | null
  collectorId: string | null
  collectorName: string | null
  deposit: boolean
  /** All of this booking's cash has reached the CEO (a deposit booking: paid in full). */
  reconciled: boolean
  sent: number
  received: number
}

/** One handover: stage 1 inspector → manager, stage 2 manager → CEO. */
export interface CashTransfer {
  id: string
  stage: Stage
  fromId: string | null
  fromName: string | null
  toId: string | null
  toName: string | null
  /** Dubai day the cash changed hands. */
  date: string
  sent: number
  received: number
  /** received − sent: 0, or negative when short. */
  difference: number
  note: string | null
  recordedById: string | null
  recordedByName: string | null
  createdAt: string
  /** The bookings it covered, oldest collection first. */
  items: CashTransferItem[]
}

export interface CustodyMember extends CashPerson {
  custody: Custody
  /** Weekly day off (0 = Sunday), null = none / unknown. */
  dayOff: number | null
}

export interface CashMonth {
  /** YYYY-MM */
  month: string
  label: string
  isCurrent: boolean
  prev: string | null
  next: string | null
  min: string
  max: string
}

export interface CashData {
  /** Cash jobs not yet collected, by inspection date. */
  toCollect: CashJob[]
  /** Cash held now, one row per booking and holder, oldest collection first. */
  held: CashJob[]
  /** Single-stage (026) handovers in the month shown — completed history. */
  handovers: CashHandover[]
  /** People who hand over weekly (team view; empty for an inspector). */
  inspectors: CashPerson[]
  /** Who receives handovers: the manager, then the CEO. */
  receivers: CashPerson[]
  /** The single-stage list hit its row cap — the CSV export has every row. */
  handoversCapped: boolean
  /** Migration 035 is applied (or preview mode): handovers can be recorded. */
  custodyReady: boolean
  /** Weekly (stage-1) handover day, 0 = Sunday. */
  weeklyDay: number
  /** Weekday → first names of active inspectors who have it off. */
  daysOff: Record<number, string[]>
  /** Card order: the weekly inspectors, then the manager, then anyone else holding cash. */
  team: CustodyMember[]
  /** Stage-1 receiver. */
  manager: CashPerson | null
  /** Stage-2 receiver. */
  ceo: CashPerson | null
  /** The month the page shows; null when the caller didn't ask for history. */
  month: CashMonth | null
  /** Handovers in that month, newest first. */
  transfers: CashTransfer[]
  /** Latest handover each person made (any month). */
  lastHandover: Record<string, { date: string; received: number }>
}

/** Legacy history filter (30 / 90 days / all) — still accepted by /cash/export. */
export type HandoverRange = '30' | '90' | 'all'
export const parseHandoverRange = (v: string | undefined | null): HandoverRange => (v === '30' || v === 'all' ? v : '90')

/** First Dubai day the range includes (null = all time). */
export function handoverRangeStart(range: HandoverRange, today: string = dubaiToday()): string | null {
  if (range === 'all') return null
  return addDays(today, -Number(range) + 1)
}

/** Dubai midnight of `day`, as an ISO instant for timestamptz filters. */
const dayStartISO = (day: string) => new Date(`${day}T00:00:00+04:00`).toISOString()

/** Single-stage rows shown per month; the CSV export has no cap. */
const HANDOVER_LIMIT = 200
const firstName = (full: string | null | undefined) => (full ? full.trim().split(/\s+/)[0] : null)
const round2 = (n: number) => Math.round(n * 100) / 100
const carOf = (b: { car_make?: string | null; car_model?: string | null; car_year?: string | null }) => [b.car_make, b.car_model, b.car_year].filter(Boolean).join(' ')

// ── What both readers (live + preview) produce ───────────────────────────────

interface RawLot {
  id: string
  inspectionDate: string
  slotTime: string | null
  customer: string
  car: string
  assignedId: string | null
  collectedAt: string
  collectorId: string | null
  collected: number
  deposit: boolean
  cancelled: boolean
}

interface RawCollect {
  id: string
  inspectionDate: string
  slotTime: string | null
  customer: string
  car: string
  amount: number
  assignedId: string | null
}

interface RawPerson {
  id: string
  fullName: string
  role: string
  active: boolean
  manager: boolean
  dayOff: number | null
}

interface RawItemBooking {
  customer: string
  car: string
  jobDate: string | null
  jobTime: string | null
  collectedAt: string | null
  collectorId: string | null
  deposit: boolean
  reconciled: boolean
}

interface RawTransfer {
  id: string
  stage: Stage
  fromId: string | null
  toId: string | null
  date: string
  sent: number
  received: number
  note: string | null
  recordedBy: string | null
  createdAt: string
  items: { bookingId: string; sent: number; received: number; booking: RawItemBooking | null }[]
  /** Migration 047; undefined when read without it (before 047, or a read that doesn't need it). */
  kind?: 'handover' | 'receipt'
}

interface Raw {
  lots: RawLot[]
  moves: Map<string, CustodyMove[]>
  toCollect: RawCollect[]
  people: RawPerson[]
  weeklyDay: number
  custodyReady: boolean
  transfers: RawTransfer[]
  legacy: CashHandover[]
  legacyCapped: boolean
  minMonth: string | null
  lastHandover: { fromId: string; date: string; received: number }[]
}

// ── Reads ────────────────────────────────────────────────────────────────────

/**
 * Everything Cash control renders. `inspectorId` scopes to one person's cash
 * ("My cash", and Home's held total); omit it for the whole team. `month`
 * (YYYY-MM) adds that month's handover history — callers that only need the
 * totals (Home, P&L) leave it out and skip those reads.
 */
export async function getCashData(opts: { inspectorId?: string; range?: HandoverRange; month?: string } = {}): Promise<CashData> {
  const today = dubaiToday()
  const month = opts.month ? parseCashMonth(opts.month, today) : null
  const raw = IS_DEMO ? await readDemo(month) : await readLive({ team: !opts.inspectorId, me: opts.inspectorId ?? null, month })
  // Handed on to a colleague (059): that person holds it now.
  const passed = await import('./cash-passes').then((m) => m.getPassedHolders()).catch(() => null)
  return build(raw, { inspectorId: opts.inspectorId, month, today, passed })
}

function build(raw: Raw, opts: { inspectorId?: string; month: string | null; today: string; passed?: Map<string, { id: string; name: string }> | null }): CashData {
  const byId = new Map(raw.people.map((p) => [p.id, p]))
  const nameOf = (id: string | null) => {
    if (!id) return null
    const p = byId.get(id)
    return p ? (firstName(p.fullName) ?? p.fullName) : null
  }
  const custodyOf = (id: string | null): Custody => {
    const p = id ? byId.get(id) : undefined
    if (!p) return 'inspector'
    if (p.role === 'admin' || p.role === 'developer') return 'ceo'
    return p.manager ? 'manager' : 'inspector'
  }

  const managerP = raw.people.find((p) => p.active && p.role === 'inspector' && p.manager) ?? null
  const ceoP = raw.people.find((p) => p.active && p.role === 'admin') ?? raw.people.find((p) => p.active && p.role === 'developer') ?? null
  const manager = managerP ? { id: managerP.id, name: nameOf(managerP.id) ?? managerP.fullName } : null
  const ceo = ceoP ? { id: ceoP.id, name: nameOf(ceoP.id) ?? ceoP.fullName } : null

  let held: CashJob[] = []
  for (const lot of raw.lots) {
    const moves = raw.moves.get(lot.id) ?? []
    const collectorId = lot.collectorId ?? 'unknown'
    const now = opts.passed?.get(lot.id)
    for (const lh of lotHoldings(collectorId, lot.collected, dubaiDayOf(lot.collectedAt), moves)) {
      const h = now ? { ...lh, personId: now.id } : lh
      const stage: Stage = custodyOf(h.personId) === 'inspector' ? 1 : 2
      held.push({
        id: lot.id,
        inspectionDate: lot.inspectionDate,
        slotTime: lot.slotTime,
        customer: lot.customer,
        car: lot.car,
        amount: h.amount,
        inspectorId: lot.assignedId,
        inspectorName: nameOf(lot.assignedId),
        collectedAt: lot.collectedAt,
        collectorId: lot.collectorId,
        collectorName: nameOf(lot.collectorId),
        collected: lot.collected,
        deposit: lot.deposit,
        holderId: h.personId,
        holderName: nameOf(h.personId) ?? now?.name ?? (h.personId === 'unknown' ? 'Unassigned' : 'Unknown'),
        stage,
        heldSince: h.since,
        availableFrom: h.availableFrom,
        dueDate: stage === 1 ? nextWeekly(h.since, raw.weeklyDay) : monthEnd(h.since),
        untouched: moves.length === 0,
        cancelled: lot.cancelled,
      })
    }
  }
  held.sort((a, b) => (a.collectedAt ?? '').localeCompare(b.collectedAt ?? '') || a.id.localeCompare(b.id))

  let toCollect: CashJob[] = raw.toCollect
    .map((c) => ({
      id: c.id,
      inspectionDate: c.inspectionDate,
      slotTime: c.slotTime,
      customer: c.customer,
      car: c.car,
      amount: c.amount,
      inspectorId: c.assignedId,
      inspectorName: nameOf(c.assignedId),
      collectedAt: null,
      collectorId: null,
      collectorName: null,
      collected: 0,
      deposit: false,
      holderId: null,
      holderName: null,
      stage: null,
      heldSince: null,
      availableFrom: null,
      dueDate: null,
      untouched: true,
      cancelled: false,
    }))
    .sort((a, b) => a.inspectionDate.localeCompare(b.inspectionDate) || (a.slotTime ?? '').localeCompare(b.slotTime ?? ''))

  let transfers: CashTransfer[] = raw.transfers
    .map((t) => ({
      id: t.id,
      stage: t.stage,
      fromId: t.fromId,
      fromName: nameOf(t.fromId),
      toId: t.toId,
      toName: nameOf(t.toId),
      date: t.date,
      sent: t.sent,
      received: t.received,
      difference: round2(t.received - t.sent),
      note: t.note,
      recordedById: t.recordedBy,
      recordedByName: nameOf(t.recordedBy),
      createdAt: t.createdAt,
      items: t.items
        .map((i) => ({
          bookingId: i.bookingId,
          customer: i.booking?.customer ?? '',
          car: i.booking?.car ?? '',
          jobDate: i.booking?.jobDate ?? null,
          jobTime: i.booking?.jobTime ?? null,
          collectedAt: i.booking?.collectedAt ?? null,
          collectorId: i.booking?.collectorId ?? null,
          collectorName: nameOf(i.booking?.collectorId ?? null),
          deposit: i.booking?.deposit ?? false,
          reconciled: i.booking?.reconciled ?? false,
          sent: i.sent,
          received: i.received,
        }))
        .sort((a, b) => (a.collectedAt ?? '').localeCompare(b.collectedAt ?? '') || a.bookingId.localeCompare(b.bookingId)),
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))

  let handovers = raw.legacy

  // The team: everyone active who inspects, plus anyone else holding cash.
  const holderIds = new Set(held.map((h) => h.holderId ?? ''))
  const rank: Record<Custody, number> = { inspector: 0, manager: 1, ceo: 2 }
  let team: CustodyMember[] = raw.people
    .filter((p) => (p.active && p.role === 'inspector') || holderIds.has(p.id))
    .map((p) => ({ id: p.id, name: nameOf(p.id) ?? p.fullName, custody: custodyOf(p.id), dayOff: p.dayOff }))
  for (const id of holderIds) {
    if (id && !team.some((m) => m.id === id)) team.push({ id, name: nameOf(id) ?? (id === 'unknown' ? 'Unassigned' : 'Unknown'), custody: 'inspector', dayOff: null })
  }
  team.sort((a, b) => rank[a.custody] - rank[b.custody] || a.name.localeCompare(b.name))

  const daysOff: Record<number, string[]> = {}
  for (const p of raw.people) {
    if (!p.active || p.role !== 'inspector' || p.dayOff === null) continue
    ;(daysOff[p.dayOff] ??= []).push(nameOf(p.id) ?? p.fullName)
  }

  const lastHandover: CashData['lastHandover'] = {}
  for (const l of raw.lastHandover) if (!lastHandover[l.fromId]) lastHandover[l.fromId] = { date: l.date, received: l.received }

  if (opts.inspectorId) {
    const me = opts.inspectorId
    toCollect = toCollect.filter((j) => j.inspectorId === me)
    held = held.filter((j) => j.holderId === me)
    transfers = transfers.filter((t) => t.fromId === me)
    handovers = handovers.filter((h) => h.collectorId === me)
    team = team.filter((m) => m.id === me)
  }

  let month: CashMonth | null = null
  if (opts.month) {
    const max = opts.today.slice(0, 7)
    const min = [raw.minMonth ?? max, opts.month, max].sort()[0]
    month = {
      month: opts.month,
      label: cashMonthLabel(opts.month),
      isCurrent: opts.month === max,
      prev: opts.month > min ? addMonths(opts.month, -1) : null,
      next: opts.month < max ? addMonths(opts.month, 1) : null,
      min,
      max,
    }
  }

  return {
    toCollect,
    held,
    handovers,
    inspectors: opts.inspectorId ? [] : team.filter((m) => m.custody === 'inspector').map(({ id, name }) => ({ id, name })),
    receivers: [manager, ceo].filter((p): p is CashPerson => p !== null),
    handoversCapped: raw.legacyCapped,
    custodyReady: raw.custodyReady,
    weeklyDay: raw.weeklyDay,
    daysOff,
    team,
    manager,
    ceo,
    month,
    transfers,
    lastHandover,
  }
}

// ── Preview mode ─────────────────────────────────────────────────────────────

async function readDemo(month: string | null): Promise<Raw> {
  const d = await import('./cash-demo')
  const s = d.cashDemoState()
  const rows = d.demoCashRows()
  const rowById = new Map(rows.map((r) => [r.id, r]))
  const legacyIds = new Set(s.handovers.map((h) => h.booking_id))
  const daysOff = d.demoDaysOff()

  const lots: RawLot[] = rows
    .filter((b) => b.cash_collected_at && !s.reconciledAt[b.id] && !legacyIds.has(b.id))
    .map((b) => ({
      id: b.id,
      inspectionDate: b.inspection_date,
      slotTime: b.slot_time,
      customer: b.customer_name,
      car: b.car,
      assignedId: b.assigned_inspector || null,
      collectedAt: b.cash_collected_at!,
      collectorId: b.cash_collected_by || b.assigned_inspector || null,
      collected: d.demoCashAmount(b),
      deposit: b.payment_method === 'deposit',
      cancelled: b.booking_status === 'cancelled',
    }))
  const toCollect: RawCollect[] = rows
    .filter((b) => !b.cash_collected_at && b.payment_method === 'cash' && b.booking_status !== 'cancelled' && b.booking_status !== 'pending_payment')
    .map((b) => ({ id: b.id, inspectionDate: b.inspection_date, slotTime: b.slot_time, customer: b.customer_name, car: b.car, amount: b.total_price, assignedId: b.assigned_inspector || null }))
  const people: RawPerson[] = s.people.map((p) => ({ id: p.id, fullName: p.name, role: p.role, active: true, manager: !!p.manager, dayOff: daysOff.get(p.id) ?? null }))

  const itemBooking = (id: string): RawItemBooking | null => {
    const b = rowById.get(id)
    return b
      ? {
          customer: b.customer_name,
          car: b.car,
          jobDate: b.inspection_date,
          jobTime: b.slot_time,
          collectedAt: b.cash_collected_at,
          collectorId: b.cash_collected_by || b.assigned_inspector || null,
          deposit: b.payment_method === 'deposit',
          reconciled: Boolean(s.reconciledAt[id]) || legacyIds.has(id),
        }
      : null
  }
  const transfers: RawTransfer[] = month
    ? s.transfers
        .filter((t) => t.transfer_date.startsWith(month))
        .map((t) => ({
          id: t.id,
          stage: t.stage,
          fromId: t.from_id,
          toId: t.to_id,
          date: t.transfer_date,
          sent: t.sent_aed,
          received: t.received_aed,
          note: t.note,
          recordedBy: t.recorded_by,
          createdAt: t.created_at,
          items: s.items
            .filter((i) => i.transfer_id === t.id)
            .map((i) => ({ bookingId: i.booking_id, sent: i.sent_aed, received: i.received_aed, booking: itemBooking(i.booking_id) })),
        }))
    : []
  const name = (id: string | null) => (id ? firstName(s.people.find((p) => p.id === id)?.name) : null)
  const legacy: CashHandover[] = month
    ? s.handovers
        .filter((h) => dubaiDayOf(h.handed_over_at).startsWith(month))
        .map((h) => {
          const b = rowById.get(h.booking_id)
          return {
            id: h.id,
            bookingId: h.booking_id,
            collectorId: h.collector_id,
            collectorName: name(h.collector_id),
            receivedById: h.received_by,
            receivedByName: name(h.received_by),
            expected: h.expected_aed,
            received: h.received_aed,
            difference: round2(h.received_aed - h.expected_aed),
            handedOverAt: h.handed_over_at,
            note: h.note,
            jobDate: b?.inspection_date ?? null,
            jobTime: b?.slot_time ?? null,
            collectedAt: b?.cash_collected_at ?? null,
          }
        })
        .sort((a, b) => b.handedOverAt.localeCompare(a.handedOverAt))
    : []
  const months = [...s.transfers.map((t) => t.transfer_date.slice(0, 7)), ...s.handovers.map((h) => dubaiDayOf(h.handed_over_at).slice(0, 7))].sort()

  return {
    lots,
    moves: d.demoMoves(s),
    toCollect,
    people,
    weeklyDay: s.weeklyDay,
    custodyReady: true,
    transfers,
    legacy,
    legacyCapped: false,
    minMonth: months[0] ?? null,
    lastHandover: [...s.transfers]
      .sort((a, b) => b.transfer_date.localeCompare(a.transfer_date) || b.created_at.localeCompare(a.created_at))
      .map((t) => ({ fromId: t.from_id, date: t.transfer_date, received: t.received_aed })),
  }
}

// ── Live ─────────────────────────────────────────────────────────────────────

type Db = Awaited<ReturnType<typeof createClient>>
type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null }>

interface LiveLotRow {
  id: string
  inspection_date: string
  slot_time: string | null
  customer_name: string
  car_make: string | null
  car_model: string | null
  car_year: string | null
  total_price: number | string | null
  payment_method?: string | null
  deposit_aed?: number | null
  cash_collected_amount?: number | null
  assigned_inspector: string | null
  cash_collected_at: string
  cash_collected_by: string | null
  booking_status: string
}

const LOT_COLS_026 =
  'id, inspection_date, slot_time, customer_name, car_make, car_model, car_year, total_price, assigned_inspector, cash_collected_at, cash_collected_by, booking_status'
const LOT_COLS = `${LOT_COLS_026}, payment_method, deposit_aed, cash_collected_amount`

const cashAmount = (b: Pick<LiveLotRow, 'cash_collected_amount' | 'total_price' | 'payment_method' | 'deposit_aed'>) =>
  b.cash_collected_amount != null
    ? Number(b.cash_collected_amount)
    : b.payment_method === 'deposit'
      ? Number(b.total_price ?? 0) - Number(b.deposit_aed ?? 0)
      : Number(b.total_price ?? 0)

/**
 * Open lots: collected, not reconciled, not handed over under 026. Falls back
 * step by step while migrations are missing (035 → 033 → 026 → 024); only a
 * missing table / column falls back — a real error surfaces.
 */
async function readLots(supabase: Db): Promise<LiveLotRow[]> {
  const variants: { cols: string; reconciled: boolean; anti: boolean }[] = [
    { cols: LOT_COLS, reconciled: true, anti: true },
    { cols: LOT_COLS, reconciled: false, anti: true },
    { cols: LOT_COLS_026, reconciled: false, anti: true },
    { cols: LOT_COLS_026, reconciled: false, anti: false },
  ]
  for (const v of variants) {
    const { data, error } = await fetchAll<LiveLotRow>((from, to) => {
      let q = supabase
        .from('bookings')
        .select(v.anti ? `${v.cols}, cash_handovers(id)` : v.cols)
        .not('cash_collected_at', 'is', null)
      if (v.reconciled) q = q.is('cash_reconciled_at', null)
      if (v.anti) q = q.is('cash_handovers', null)
      return q.order('cash_collected_at', { ascending: true }).order('id').range(from, to) as unknown as Page<LiveLotRow>
    })
    if (!error) return data
    if (!isMissingSchema(error)) throw new Error(`Cash held: ${error.message}`)
  }
  return []
}

async function readToCollect(supabase: Db): Promise<RawCollect[]> {
  type Row = Pick<LiveLotRow, 'id' | 'inspection_date' | 'slot_time' | 'customer_name' | 'car_make' | 'car_model' | 'car_year' | 'total_price' | 'assigned_inspector'>
  const { data, error } = await fetchAll<Row>(
    (from, to) =>
      supabase
        .from('bookings')
        .select('id, inspection_date, slot_time, customer_name, car_make, car_model, car_year, total_price, assigned_inspector')
        .eq('payment_method', 'cash')
        .is('cash_collected_at', null)
        .not('booking_status', 'in', '(cancelled,pending_payment)')
        .order('inspection_date', { ascending: true })
        .order('id')
        .range(from, to) as unknown as Page<Row>,
  )
  // Missing cash columns (024 not applied) = no cash jobs yet; anything else is a real failure.
  if (error && !isMissingSchema(error)) throw new Error(`Cash jobs: ${error.message}`)
  return data.map((b) => ({
    id: b.id,
    inspectionDate: b.inspection_date,
    slotTime: b.slot_time,
    customer: b.customer_name,
    car: carOf(b),
    amount: Number(b.total_price ?? 0),
    assignedId: b.assigned_inspector,
  }))
}

interface LivePersonRow {
  id: string
  full_name: string
  role: string
  status: string
  is_manager?: boolean | null
  day_off?: number | null
}

const PEOPLE_COLS = ['id, full_name, role, status, is_manager, day_off', 'id, full_name, role, status, day_off', 'id, full_name, role, status']

const toPerson = (p: LivePersonRow): RawPerson => ({
  id: p.id,
  fullName: p.full_name,
  role: p.role,
  active: p.status === 'active',
  manager: Boolean(p.is_manager),
  dayOff: p.day_off ?? null,
})

/** CEO / manager: the whole team (suspended people too — they may still hold cash or appear in history). */
async function readTeam(supabase: Db): Promise<RawPerson[]> {
  for (const cols of PEOPLE_COLS) {
    const { data, error } = await supabase.from('inspector_profiles').select(cols).order('full_name', { ascending: true })
    if (!error) return ((data as unknown as LivePersonRow[]) ?? []).map(toPerson)
    if (!isMissingSchema(error)) throw new Error(`Team: ${error.message}`)
  }
  return []
}

/** An inspector reads only their own profile (RLS); who they hand over to comes from cash_custody_contacts() (035). */
async function readSelf(supabase: Db, me: string | null): Promise<RawPerson[]> {
  const self = async (): Promise<RawPerson[]> => {
    if (!me) return []
    for (const cols of PEOPLE_COLS) {
      const { data, error } = await supabase.from('inspector_profiles').select(cols).eq('id', me).maybeSingle()
      if (!error) return data ? [toPerson(data as unknown as LivePersonRow)] : []
      if (!isMissingSchema(error)) throw new Error(`Profile: ${error.message}`)
    }
    return []
  }
  const contacts = async (): Promise<RawPerson[]> => {
    const { data, error } = await supabase.rpc('cash_custody_contacts')
    // Not applied yet: the page says "the manager" instead of a name.
    if (error) return []
    return ((data as { id: string; name: string; manager: boolean; ceo: boolean }[] | null) ?? []).map((c) => ({
      id: c.id,
      fullName: c.name,
      role: c.ceo ? 'admin' : 'inspector',
      active: true,
      manager: c.manager,
      dayOff: null,
    }))
  }
  const [mine, others] = await Promise.all([self(), contacts()])
  return [...mine, ...others.filter((o) => !mine.some((m) => m.id === o.id))]
}

/** The weekly day (035 app_settings). `ready` = migration 035 is applied. */
async function readWeeklyDay(supabase: Db): Promise<{ ready: boolean; day: number }> {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', 'cash_weekly_day').maybeSingle()
  if (error) {
    if (isMissingSchema(error)) return { ready: false, day: DEFAULT_WEEKLY_DAY }
    throw new Error(`Cash settings: ${error.message}`)
  }
  const v = Number((data as { value: unknown } | null)?.value)
  return { ready: true, day: Number.isInteger(v) && v >= 0 && v <= 6 ? v : DEFAULT_WEEKLY_DAY }
}

interface LiveMoveRow {
  booking_id: string
  sent_aed: number | string
  received_aed: number | string
  transfer: { stage: number; from_id: string | null; to_id: string | null; transfer_date: string; created_at: string } | null
}

/** Every handover line of the open lots (ids in chunks, so the URL stays short). */
async function readMoves(supabase: Db, ids: string[]): Promise<Map<string, CustodyMove[]>> {
  const out = new Map<string, CustodyMove[]>()
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150))
  const results = await Promise.all(
    chunks.map((c) =>
      supabase
        .from('cash_transfer_items')
        .select('booking_id, sent_aed, received_aed, transfer:cash_transfers(stage, from_id, to_id, transfer_date, created_at)')
        .in('booking_id', c),
    ),
  )
  for (const r of results) {
    if (r.error) {
      if (isMissingSchema(r.error)) continue
      throw new Error(`Cash handovers: ${r.error.message}`)
    }
    for (const m of (r.data as unknown as LiveMoveRow[]) ?? []) {
      if (!m.transfer) continue
      const list = out.get(m.booking_id) ?? []
      list.push({
        stage: m.transfer.stage === 2 ? 2 : 1,
        fromId: m.transfer.from_id,
        toId: m.transfer.to_id,
        date: m.transfer.transfer_date,
        at: m.transfer.created_at,
        sent: Number(m.sent_aed),
        received: Number(m.received_aed),
      })
      out.set(m.booking_id, list)
    }
  }
  return out
}

interface LiveItemBooking {
  customer_name: string
  car_make: string | null
  car_model: string | null
  car_year: string | null
  inspection_date: string
  slot_time: string | null
  cash_collected_at: string | null
  cash_collected_by: string | null
  assigned_inspector: string | null
  payment_method: string | null
  cash_reconciled_at?: string | null
}

interface LiveTransferRow {
  id: string
  stage: number
  from_id: string | null
  to_id: string | null
  transfer_date: string
  sent_aed: number | string
  received_aed: number | string
  note: string | null
  recorded_by: string | null
  created_at: string
  items: { booking_id: string; sent_aed: number | string; received_aed: number | string; booking: LiveItemBooking | null }[] | null
  kind?: string | null
}

const TRANSFER_COLS =
  'id, stage, from_id, to_id, transfer_date, sent_aed, received_aed, note, recorded_by, created_at, ' +
  'items:cash_transfer_items(booking_id, sent_aed, received_aed, booking:bookings(customer_name, car_make, car_model, car_year, inspection_date, slot_time, cash_collected_at, cash_collected_by, assigned_inspector, payment_method, cash_reconciled_at))'

const toRawTransfer = (t: LiveTransferRow): RawTransfer => ({
  id: t.id,
  stage: t.stage === 2 ? 2 : 1,
  fromId: t.from_id,
  toId: t.to_id,
  date: t.transfer_date,
  sent: Number(t.sent_aed),
  received: Number(t.received_aed),
  note: t.note,
  recordedBy: t.recorded_by,
  createdAt: t.created_at,
  kind: t.kind === 'receipt' || t.kind === 'handover' ? t.kind : undefined,
  items: (t.items ?? []).map((i) => ({
    bookingId: i.booking_id,
    sent: Number(i.sent_aed),
    received: Number(i.received_aed),
    booking: i.booking
      ? {
          customer: i.booking.customer_name,
          car: carOf(i.booking),
          jobDate: i.booking.inspection_date,
          jobTime: i.booking.slot_time,
          collectedAt: i.booking.cash_collected_at,
          collectorId: i.booking.cash_collected_by ?? i.booking.assigned_inspector,
          deposit: i.booking.payment_method === 'deposit',
          reconciled: Boolean(i.booking.cash_reconciled_at),
        }
      : null,
  })),
})

interface LiveHandoverRow {
  id: string
  booking_id: string
  collector_id: string | null
  received_by: string | null
  expected_aed: number | string
  received_aed: number | string
  handed_over_at: string
  note: string | null
  collector: { full_name: string } | null
  receiver: { full_name: string } | null
  booking: (Pick<LiveItemBooking, 'customer_name' | 'car_make' | 'car_model' | 'car_year' | 'inspection_date' | 'slot_time' | 'cash_collected_at'>) | null
}

const HANDOVER_COLS =
  'id, booking_id, collector_id, received_by, expected_aed, received_aed, handed_over_at, note, ' +
  'collector:inspector_profiles!collector_id(full_name), receiver:inspector_profiles!received_by(full_name), ' +
  'booking:bookings!booking_id(customer_name, car_make, car_model, car_year, inspection_date, slot_time, cash_collected_at)'

function toHandover(h: LiveHandoverRow): CashHandover {
  const expected = Number(h.expected_aed)
  const received = Number(h.received_aed)
  return {
    id: h.id,
    bookingId: h.booking_id,
    collectorId: h.collector_id,
    collectorName: firstName(h.collector?.full_name),
    receivedById: h.received_by,
    receivedByName: firstName(h.receiver?.full_name),
    expected,
    received,
    difference: round2(received - expected),
    handedOverAt: h.handed_over_at,
    note: h.note,
    jobDate: h.booking?.inspection_date ?? null,
    jobTime: h.booking?.slot_time ?? null,
    collectedAt: h.booking?.cash_collected_at ?? null,
  }
}

async function readHistory(
  supabase: Db,
  month: string,
  custody: boolean,
): Promise<Pick<Raw, 'transfers' | 'legacy' | 'legacyCapped' | 'minMonth' | 'lastHandover'>> {
  const start = `${month}-01`
  const end = monthEnd(month)
  const none = Promise.resolve({ data: [] as never[], error: null })
  const [tr, legacy, firstTr, firstLegacy, last] = await Promise.all([
    custody
      ? fetchAll<LiveTransferRow>(
          (from, to) =>
            supabase
              .from('cash_transfers')
              .select(TRANSFER_COLS)
              .gte('transfer_date', start)
              .lte('transfer_date', end)
              .order('transfer_date', { ascending: false })
              .order('created_at', { ascending: false })
              .range(from, to) as unknown as Page<LiveTransferRow>,
        )
      : none,
    supabase
      .from('cash_handovers')
      .select(HANDOVER_COLS)
      .gte('handed_over_at', dayStartISO(start))
      .lt('handed_over_at', dayStartISO(addDays(end, 1)))
      .order('handed_over_at', { ascending: false })
      .limit(HANDOVER_LIMIT + 1),
    custody ? supabase.from('cash_transfers').select('transfer_date').order('transfer_date', { ascending: true }).limit(1) : none,
    supabase.from('cash_handovers').select('handed_over_at').order('handed_over_at', { ascending: true }).limit(1),
    custody
      ? supabase
          .from('cash_transfers')
          .select('from_id, transfer_date, received_aed, created_at')
          .order('transfer_date', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(60)
      : none,
  ])
  const check = (label: string, error: { message: string; code?: string } | null) => {
    if (error && !isMissingSchema(error)) throw new Error(`${label}: ${error.message}`)
  }
  check('Cash handovers', tr.error)
  check('Earlier cash handovers', legacy.error)
  check('Cash months', firstTr.error)
  check('Cash months', firstLegacy.error)
  check('Cash handovers', last.error)

  const legacyRows = (legacy.data as unknown as LiveHandoverRow[] | null) ?? []
  const firstMonths = [
    ((firstTr.data as { transfer_date: string }[] | null) ?? [])[0]?.transfer_date?.slice(0, 7),
    ((firstLegacy.data as { handed_over_at: string }[] | null) ?? []).map((h) => dubaiDayOf(h.handed_over_at).slice(0, 7))[0],
  ].filter((m): m is string => Boolean(m))

  return {
    transfers: ((tr.data as LiveTransferRow[] | null) ?? []).map(toRawTransfer),
    legacy: legacyRows.slice(0, HANDOVER_LIMIT).map(toHandover),
    legacyCapped: legacyRows.length > HANDOVER_LIMIT,
    minMonth: firstMonths.sort()[0] ?? null,
    lastHandover: ((last.data as { from_id: string | null; transfer_date: string; received_aed: number | string }[] | null) ?? [])
      .filter((l) => l.from_id)
      .map((l) => ({ fromId: l.from_id!, date: l.transfer_date, received: Number(l.received_aed) })),
  }
}

async function readLive(scope: { team: boolean; me: string | null; month: string | null }): Promise<Raw> {
  const supabase = await createClient()
  const [rows, toCollect, people, settings] = await Promise.all([
    readLots(supabase),
    readToCollect(supabase),
    scope.team ? readTeam(supabase) : readSelf(supabase, scope.me),
    readWeeklyDay(supabase),
  ])
  const lots: RawLot[] = rows.map((b) => ({
    id: b.id,
    inspectionDate: b.inspection_date,
    slotTime: b.slot_time,
    customer: b.customer_name,
    car: carOf(b),
    assignedId: b.assigned_inspector,
    collectedAt: b.cash_collected_at,
    collectorId: b.cash_collected_by ?? b.assigned_inspector,
    collected: cashAmount(b),
    deposit: b.payment_method === 'deposit',
    cancelled: b.booking_status === 'cancelled',
  }))
  const [moves, history] = await Promise.all([
    settings.ready && lots.length ? readMoves(supabase, lots.map((l) => l.id)) : Promise.resolve(new Map<string, CustodyMove[]>()),
    scope.month
      ? readHistory(supabase, scope.month, settings.ready)
      : Promise.resolve({ transfers: [], legacy: [], legacyCapped: false, minMonth: null, lastHandover: [] }),
  ])
  return { lots, moves, toCollect, people, weeklyDay: settings.day, custodyReady: settings.ready, ...history }
}

// ── Cash book (client mockup v591): each person answers to the CEO ──────────

/**
 * v591's model, which Cash control renders: every inspector — the admin too —
 * keeps responsibility for the cash they collect until the CEO records
 * receiving it. No inspector-to-inspector handovers. One month at a time, by
 * the job's inspection date:
 *   collected     = cash taken on site for the month's jobs
 *   received      = what reached the CEO (receipts; old chain handovers and
 *                   single-stage handovers count too — they ended with the CEO)
 *   should have   = collected − received − old shortfalls, per person
 * A receipt is applied to the person's oldest owed jobs first, so one job can
 * be part-received ("AED 150 of 299"). Receipts are stored as stage-2 lines
 * (inspector → CEO) in the 035 tables' shape; the live record_cash_transfer
 * only accepts them from the manager, so recording is preview-only for now.
 */

/** A job's cash counts as overdue after this many days with the inspector. */
export const OVERDUE_DAYS = 7

export type BookStatus = 'received' | 'part' | 'owed' | 'to-collect' | 'upcoming'

export interface BookJob {
  id: string
  date: string
  slotTime: string | null
  customer: string
  car: string
  personId: string
  /** AED taken on site (to collect / upcoming: the price due). */
  amount: number
  received: number
  /** Old handovers counted short — written off, not owed. */
  short: number
  /** Still with the person. */
  owed: number
  status: BookStatus
  collectedAt: string | null
  deposit: boolean
  cancelled: boolean
  /** Days the owed cash has been with them (from collection), null when nothing is owed. */
  ageDays: number | null
  overdue: boolean
}

export interface BookReceipt {
  /** The transfer (or single-stage handover) id. */
  id: string
  /** Dubai day the CEO received it. */
  date: string
  createdAt: string
  personId: string
  /** AED of this person's cash in it. */
  amount: number
  note: string | null
  /** Who brought it when it wasn't the collector (the old weekly chain: Khalid). */
  via: string | null
  /** The jobs it was applied to, oldest first. */
  jobs: { id: string; amount: number }[]
  /** A receipt recorded in this model (not old chain / single-stage history): it can be undone. */
  direct: boolean
}

export interface BookPerson {
  id: string
  name: string
  manager: boolean
  jobs: BookJob[]
  receipts: BookReceipt[]
  collected: number
  received: number
  short: number
  shouldHave: number
  overdue: number
  overdueJobs: number
  /** Cash jobs on or before today not marked collected yet. */
  toCollect: number
  toCollectJobs: number
  upcomingJobs: number
}

export interface CashBook {
  month: CashMonth
  people: BookPerson[]
  totals: Pick<BookPerson, 'collected' | 'received' | 'short' | 'shouldHave' | 'overdue' | 'overdueJobs' | 'toCollect' | 'toCollectJobs' | 'upcomingJobs'> & { jobs: number; receipts: number }
  /** Other months whose cash is still out (oldest first). */
  elsewhere: { month: string; label: string; amount: number }[]
  /** Receipts can be recorded / undone (preview mode — see above). */
  receiving: boolean
  ceoName: string
}

interface BookLotRaw {
  id: string
  date: string
  slotTime: string | null
  customer: string
  car: string
  assignedId: string | null
  collectorId: string | null
  collectedAt: string | null
  /** Collected AED, or the price due while still to collect. */
  amount: number
  deposit: boolean
  cancelled: boolean
  /** Reconciled without receipt lines (cash_reconciled_at only): received in full. */
  reconciled: boolean
}

interface BookLineRaw {
  bookingId: string
  transferId: string
  stage: Stage
  fromId: string | null
  toId: string | null
  date: string
  createdAt: string
  note: string | null
  sent: number
  received: number
}

interface BookLegacyRaw {
  id: string
  bookingId: string
  at: string
  expected: number
  received: number
  note: string | null
}

interface BookRaw {
  lots: BookLotRaw[]
  lines: BookLineRaw[]
  legacy: BookLegacyRaw[]
  people: RawPerson[]
  minMonth: string | null
  receiving: boolean
}

const nfAed = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 2 })
const jobsWord = (n: number) => `${n} cash job${n === 1 ? '' : 's'}`

/**
 * Why a month can't be finalized yet (null = it can): every cash job of the
 * month must be collected and received. The page's Finalize button and the
 * server action read the same answer.
 */
export function finalizeBlocker(t: Pick<CashBook['totals'], 'shouldHave' | 'toCollectJobs' | 'upcomingJobs'>): string | null {
  const why: string[] = []
  if (t.shouldHave > 0) why.push(`AED ${nfAed.format(t.shouldHave)} not received yet`)
  if (t.toCollectJobs > 0) why.push(`${jobsWord(t.toCollectJobs)} not marked collected`)
  if (t.upcomingJobs > 0) why.push(`${jobsWord(t.upcomingJobs)} still to come this month`)
  return why.length ? why.join(' · ') : null
}

/** Whole Dubai days since `iso` (never negative). */
export const daysSince = (iso: string, today: string) => Math.max(0, daysBetween(dubaiDayOf(iso), today))

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000)

/**
 * One month's cash book. `personId` scopes it to one person (My cash); omit it
 * for the whole team (the CEO).
 */
export async function getCashBook(opts: { month: string; personId?: string }): Promise<CashBook> {
  const today = dubaiToday()
  const month = parseCashMonth(opts.month, today)
  const me = opts.personId ?? null
  const [raw, open] = await Promise.all([
    IS_DEMO ? readDemoBook(month) : readLiveBook(month, me),
    // Other months still out: the open lots (same rules, all months).
    getCashData().catch(() => null),
  ])
  const book = buildBook(raw, { month, today, me })
  if (open) {
    const by = new Map<string, number>()
    for (const j of open.held) {
      const who = j.collectorId ?? j.holderId
      const m = j.inspectionDate.slice(0, 7)
      if (m === month || (me && who !== me)) continue
      by.set(m, round2((by.get(m) ?? 0) + j.amount))
    }
    book.elsewhere = [...by.entries()]
      .filter(([, v]) => v > 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([m, amount]) => ({ month: m, label: cashMonthLabel(m), amount }))
  }
  return book
}

function buildBook(raw: BookRaw, opts: { month: string; today: string; me: string | null }): CashBook {
  const { month, today, me } = opts
  const byId = new Map(raw.people.map((p) => [p.id, p]))
  const nameOf = (id: string | null) => {
    const p = id ? byId.get(id) : undefined
    return p ? (firstName(p.fullName) ?? p.fullName) : id === 'unknown' ? 'Unassigned' : 'Unknown'
  }
  const isCeo = (id: string | null) => {
    const p = id ? byId.get(id) : undefined
    return Boolean(p && (p.role === 'admin' || p.role === 'developer'))
  }
  const ceoP = raw.people.find((p) => p.active && p.role === 'admin') ?? null

  const linesOf = new Map<string, BookLineRaw[]>()
  for (const l of raw.lines) linesOf.set(l.bookingId, [...(linesOf.get(l.bookingId) ?? []), l])
  const legacyOf = new Map(raw.legacy.map((h) => [h.bookingId, h]))

  const jobs: BookJob[] = []
  const receipts = new Map<string, BookReceipt>()
  for (const lot of raw.lots) {
    const personId = lot.collectorId ?? lot.assignedId ?? 'unknown'
    const base = {
      id: lot.id,
      date: lot.date,
      slotTime: lot.slotTime,
      customer: lot.customer,
      car: lot.car,
      personId,
      collectedAt: lot.collectedAt,
      deposit: lot.deposit,
      cancelled: lot.cancelled,
    }
    if (!lot.collectedAt) {
      if (lot.cancelled) continue
      const upcoming = lot.date > today
      jobs.push({ ...base, amount: lot.amount, received: 0, short: 0, owed: 0, status: upcoming ? 'upcoming' : 'to-collect', ageDays: null, overdue: false })
      continue
    }
    let received = 0
    let short = 0
    const legacy = legacyOf.get(lot.id)
    if (legacy) {
      received = legacy.received
      short = Math.max(0, round2(legacy.expected - legacy.received))
      receipts.set(`${legacy.id}|${personId}`, {
        id: legacy.id,
        date: dubaiDayOf(legacy.at),
        createdAt: legacy.at,
        personId,
        amount: legacy.received,
        note: legacy.note,
        via: null,
        jobs: [{ id: lot.id, amount: legacy.received }],
        direct: false,
      })
    } else if (isCeo(personId) || (lot.reconciled && !(linesOf.get(lot.id) ?? []).some((l) => l.stage === 2))) {
      received = lot.amount
    } else {
      for (const l of linesOf.get(lot.id) ?? []) {
        short = round2(short + Math.max(0, l.sent - l.received))
        if (l.stage !== 2) continue
        received = round2(received + l.received)
        const key = `${l.transferId}|${personId}`
        const r = receipts.get(key) ?? {
          id: l.transferId,
          date: l.date,
          createdAt: l.createdAt,
          personId,
          amount: 0,
          note: l.note,
          via: l.fromId && l.fromId !== personId ? nameOf(l.fromId) : null,
          jobs: [],
          direct: l.fromId === personId,
        }
        r.amount = round2(r.amount + l.received)
        r.jobs.push({ id: lot.id, amount: l.received })
        receipts.set(key, r)
      }
    }
    const owed = Math.max(0, round2(lot.amount - received - short))
    const ageDays = owed > 0 ? daysSince(lot.collectedAt, today) : null
    jobs.push({
      ...base,
      amount: lot.amount,
      received,
      short,
      owed,
      status: owed <= 0 ? 'received' : received > 0 ? 'part' : 'owed',
      ageDays,
      overdue: ageDays !== null && ageDays > OVERDUE_DAYS,
    })
  }
  jobs.sort((a, b) => a.date.localeCompare(b.date) || (a.slotTime ?? '').localeCompare(b.slotTime ?? '') || a.id.localeCompare(b.id))

  // Everyone active who inspects, plus anyone with cash jobs this month; the CEO's own jobs need no receipt.
  const ids = new Set(jobs.map((j) => j.personId).filter((id) => !isCeo(id)))
  for (const p of raw.people) if (p.active && p.role === 'inspector') ids.add(p.id)
  let people: BookPerson[] = [...ids].map((id) => {
    const mine = jobs.filter((j) => j.personId === id)
    const done = mine.filter((j) => j.collectedAt)
    const sum = (list: BookJob[], f: (j: BookJob) => number) => round2(list.reduce((a, j) => a + f(j), 0))
    const late = done.filter((j) => j.overdue)
    const toCollect = mine.filter((j) => j.status === 'to-collect')
    return {
      id,
      name: nameOf(id),
      manager: Boolean(byId.get(id)?.manager),
      jobs: mine,
      receipts: [...receipts.values()].filter((r) => r.personId === id).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
      collected: sum(done, (j) => j.amount),
      received: sum(done, (j) => j.received),
      short: sum(done, (j) => j.short),
      shouldHave: sum(done, (j) => j.owed),
      overdue: sum(late, (j) => j.owed),
      overdueJobs: late.length,
      toCollect: sum(toCollect, (j) => j.amount),
      toCollectJobs: toCollect.length,
      upcomingJobs: mine.filter((j) => j.status === 'upcoming').length,
    }
  })
  if (me) people = people.filter((p) => p.id === me)
  people.sort((a, b) => a.name.localeCompare(b.name))

  const total = (f: (p: BookPerson) => number) => round2(people.reduce((a, p) => a + f(p), 0))
  const max = today.slice(0, 7)
  const min = [raw.minMonth ?? max, month, max].sort()[0]
  return {
    month: { month, label: cashMonthLabel(month), isCurrent: month === max, prev: month > min ? addMonths(month, -1) : null, next: month < max ? addMonths(month, 1) : null, min, max },
    people,
    totals: {
      collected: total((p) => p.collected),
      received: total((p) => p.received),
      short: total((p) => p.short),
      shouldHave: total((p) => p.shouldHave),
      overdue: total((p) => p.overdue),
      overdueJobs: total((p) => p.overdueJobs),
      toCollect: total((p) => p.toCollect),
      toCollectJobs: total((p) => p.toCollectJobs),
      upcomingJobs: total((p) => p.upcomingJobs),
      jobs: total((p) => p.jobs.filter((j) => j.collectedAt).length),
      receipts: total((p) => p.receipts.length),
    },
    elsewhere: [],
    receiving: raw.receiving,
    ceoName: ceoP ? (firstName(ceoP.fullName) ?? ceoP.fullName) : 'the CEO',
  }
}

async function readDemoBook(month: string): Promise<BookRaw> {
  const d = await import('./cash-demo')
  const s = d.cashDemoState()
  const rows = d.demoCashRows()
  const inMonth = rows.filter((b) => b.inspection_date.startsWith(month) && b.booking_status !== 'pending_payment' && (b.cash_collected_at || b.payment_method === 'cash'))
  const ids = new Set(inMonth.map((b) => b.id))
  const byTransfer = new Map(s.transfers.map((t) => [t.id, t]))
  return {
    lots: inMonth.map((b) => ({
      id: b.id,
      date: b.inspection_date,
      slotTime: b.slot_time,
      customer: b.customer_name,
      car: b.car,
      assignedId: b.assigned_inspector || null,
      collectorId: b.cash_collected_at ? b.cash_collected_by || b.assigned_inspector || null : b.assigned_inspector || null,
      collectedAt: b.cash_collected_at,
      amount: b.cash_collected_at ? d.demoCashAmount(b) : b.total_price,
      deposit: b.payment_method === 'deposit',
      cancelled: b.booking_status === 'cancelled',
      reconciled: false,
    })),
    lines: s.items
      .filter((i) => ids.has(i.booking_id))
      .flatMap((i) => {
        const t = byTransfer.get(i.transfer_id)
        return t
          ? [{ bookingId: i.booking_id, transferId: t.id, stage: t.stage, fromId: t.from_id, toId: t.to_id, date: t.transfer_date, createdAt: t.created_at, note: t.note, sent: i.sent_aed, received: i.received_aed }]
          : []
      }),
    legacy: s.handovers
      .filter((h) => ids.has(h.booking_id))
      .map((h) => ({ id: h.id, bookingId: h.booking_id, at: h.handed_over_at, expected: h.expected_aed, received: h.received_aed, note: h.note })),
    people: s.people.map((p) => ({ id: p.id, fullName: p.name, role: p.role, active: true, manager: !!p.manager, dayOff: null })),
    minMonth: rows.map((r) => r.inspection_date.slice(0, 7)).sort()[0] ?? null,
    receiving: true,
  }
}

interface LiveBookRow extends Omit<LiveLotRow, 'cash_collected_at'> {
  cash_collected_at: string | null
  cash_reconciled_at?: string | null
}

/** The month's cash bookings (collected, or cash still to collect), falling back while migrations are missing. */
async function readLiveBookRows(supabase: Db, month: string): Promise<LiveBookRow[]> {
  const start = `${month}-01`
  const end = monthEnd(month)
  const variants = [`${LOT_COLS}, cash_reconciled_at`, LOT_COLS, `${LOT_COLS_026}, payment_method`]
  for (const cols of variants) {
    const { data, error } = await fetchAll<LiveBookRow>(
      (from, to) =>
        supabase
          .from('bookings')
          .select(cols)
          .gte('inspection_date', start)
          .lte('inspection_date', end)
          .neq('booking_status', 'pending_payment')
          .or('payment_method.eq.cash,cash_collected_at.not.is.null')
          .order('inspection_date', { ascending: true })
          .order('id')
          .range(from, to) as unknown as Page<LiveBookRow>,
    )
    if (!error) return data
    if (!isMissingSchema(error)) throw new Error(`Cash jobs: ${error.message}`)
  }
  return []
}

interface LiveBookLine {
  booking_id: string
  sent_aed: number | string
  received_aed: number | string
  transfer: { id: string; stage: number; from_id: string | null; to_id: string | null; transfer_date: string; note: string | null; created_at: string } | null
}

async function readLiveBook(month: string, me: string | null): Promise<BookRaw> {
  const supabase = await createClient()
  const [rows, people, first, receipts] = await Promise.all([
    readLiveBookRows(supabase, month),
    me ? readSelf(supabase, me) : readTeam(supabase),
    supabase.from('bookings').select('inspection_date').not('cash_collected_at', 'is', null).order('inspection_date', { ascending: true }).limit(1),
    // Migration 047 (direct receipts) is in: cash_transfers has its `kind` column.
    supabase.from('cash_transfers').select('kind').limit(1),
  ])
  // RLS already limits an inspector to their own bookings; this keeps it explicit.
  const mine = me ? rows.filter((b) => (b.cash_collected_by ?? b.assigned_inspector) === me) : rows
  const ids = mine.map((b) => b.id)
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150))
  const [lineRes, legacyRes] = await Promise.all([
    Promise.all(
      chunks.map((c) =>
        supabase
          .from('cash_transfer_items')
          .select('booking_id, sent_aed, received_aed, transfer:cash_transfers(id, stage, from_id, to_id, transfer_date, note, created_at)')
          .in('booking_id', c),
      ),
    ),
    Promise.all(chunks.map((c) => supabase.from('cash_handovers').select('id, booking_id, expected_aed, received_aed, handed_over_at, note').in('booking_id', c))),
  ])
  const lines: BookLineRaw[] = []
  for (const r of lineRes) {
    if (r.error) {
      if (isMissingSchema(r.error)) continue
      throw new Error(`Cash receipts: ${r.error.message}`)
    }
    for (const l of (r.data as unknown as LiveBookLine[]) ?? []) {
      if (!l.transfer) continue
      lines.push({
        bookingId: l.booking_id,
        transferId: l.transfer.id,
        stage: l.transfer.stage === 2 ? 2 : 1,
        fromId: l.transfer.from_id,
        toId: l.transfer.to_id,
        date: l.transfer.transfer_date,
        createdAt: l.transfer.created_at,
        note: l.transfer.note,
        sent: Number(l.sent_aed),
        received: Number(l.received_aed),
      })
    }
  }
  const legacy: BookLegacyRaw[] = []
  for (const r of legacyRes) {
    if (r.error) {
      if (isMissingSchema(r.error)) continue
      throw new Error(`Earlier cash handovers: ${r.error.message}`)
    }
    for (const h of (r.data as { id: string; booking_id: string; expected_aed: number | string; received_aed: number | string; handed_over_at: string; note: string | null }[]) ?? [])
      legacy.push({ id: h.id, bookingId: h.booking_id, at: h.handed_over_at, expected: Number(h.expected_aed), received: Number(h.received_aed), note: h.note })
  }
  return {
    lots: mine.map((b) => ({
      id: b.id,
      date: b.inspection_date,
      slotTime: b.slot_time,
      customer: b.customer_name,
      car: carOf(b),
      assignedId: b.assigned_inspector,
      collectorId: b.cash_collected_at ? (b.cash_collected_by ?? b.assigned_inspector) : b.assigned_inspector,
      collectedAt: b.cash_collected_at,
      amount: b.cash_collected_at ? cashAmount(b) : Number(b.total_price ?? 0),
      deposit: b.payment_method === 'deposit',
      cancelled: b.booking_status === 'cancelled',
      reconciled: Boolean(b.cash_reconciled_at),
    })),
    lines,
    legacy,
    people,
    minMonth: ((first.data as { inspection_date: string }[] | null) ?? [])[0]?.inspection_date?.slice(0, 7) ?? null,
    // Receiving needs record_cash_receipt (047); before it, the page says so.
    receiving: !receipts.error,
  }
}

export const sumAmount = (jobs: CashJob[]) => round2(jobs.reduce((a, j) => a + j.amount, 0))

// ── CSV export ───────────────────────────────────────────────────────────────

export interface CashExportRow {
  /** Dubai day the cash changed hands. */
  date: string
  /** 'Received by CEO', 'Admin to CEO (before v591)', 'Weekly to admin (before v591)' or 'Single-stage (before 035)'. */
  stage: string
  from: string
  to: string
  recordedBy: string
  bookingId: string
  customer: string
  car: string
  jobDate: string
  jobTime: string
  collectedAt: string | null
  collector: string
  /** Deposit balance paid in cash. */
  deposit: boolean
  sent: number
  received: number
  note: string
}

/**
 * Every handover line in a month (`m`) or a rolling range (`h`), newest first:
 * one row per booking per handover, both stages plus the single-stage history.
 * Admin-only by RLS; the export route checks the role as well.
 */
export async function getCashExportRows(scope: { month: string } | { range: HandoverRange }): Promise<CashExportRow[]> {
  const today = dubaiToday()
  const from = 'month' in scope ? `${scope.month}-01` : handoverRangeStart(scope.range, today)
  const to = 'month' in scope ? monthEnd(scope.month) : today
  const inRange = (day: string) => (!from || day >= from) && day <= to

  let transfers: RawTransfer[] = []
  let legacy: CashHandover[] = []
  let people: RawPerson[] = []
  let legacyMeta = new Map<string, { customer: string; car: string }>()

  if (IS_DEMO) {
    const d = await import('./cash-demo')
    const s = d.cashDemoState()
    const rows = new Map(d.demoCashRows().map((r) => [r.id, r]))
    people = s.people.map((p) => ({ id: p.id, fullName: p.name, role: p.role, active: true, manager: !!p.manager, dayOff: null }))
    transfers = s.transfers
      .filter((t) => inRange(t.transfer_date))
      .map((t) => ({
        id: t.id,
        stage: t.stage,
        fromId: t.from_id,
        toId: t.to_id,
        date: t.transfer_date,
        sent: t.sent_aed,
        received: t.received_aed,
        note: t.note,
        recordedBy: t.recorded_by,
        createdAt: t.created_at,
        kind: t.kind,
        items: s.items
          .filter((i) => i.transfer_id === t.id)
          .map((i) => {
            const b = rows.get(i.booking_id)
            return {
              bookingId: i.booking_id,
              sent: i.sent_aed,
              received: i.received_aed,
              booking: b
                ? {
                    customer: b.customer_name,
                    car: b.car,
                    jobDate: b.inspection_date,
                    jobTime: b.slot_time,
                    collectedAt: b.cash_collected_at,
                    collectorId: b.cash_collected_by,
                    deposit: b.payment_method === 'deposit',
                    reconciled: Boolean(s.reconciledAt[b.id]),
                  }
                : null,
            }
          }),
      }))
    const name = (id: string | null) => (id ? firstName(s.people.find((p) => p.id === id)?.name) : null)
    legacy = s.handovers
      .filter((h) => inRange(dubaiDayOf(h.handed_over_at)))
      .map((h) => {
        const b = rows.get(h.booking_id)
        legacyMeta.set(h.id, { customer: b?.customer_name ?? '', car: b?.car ?? '' })
        return {
          id: h.id,
          bookingId: h.booking_id,
          collectorId: h.collector_id,
          collectorName: name(h.collector_id),
          receivedById: h.received_by,
          receivedByName: name(h.received_by),
          expected: h.expected_aed,
          received: h.received_aed,
          difference: round2(h.received_aed - h.expected_aed),
          handedOverAt: h.handed_over_at,
          note: h.note,
          jobDate: b?.inspection_date ?? null,
          jobTime: b?.slot_time ?? null,
          collectedAt: b?.cash_collected_at ?? null,
        }
      })
  } else {
    const supabase = await createClient()
    const readTransfers = (cols: string) =>
      fetchAll<LiveTransferRow>((a, b) => {
        let q = supabase.from('cash_transfers').select(cols).lte('transfer_date', to)
        if (from) q = q.gte('transfer_date', from)
        return q.order('transfer_date', { ascending: false }).order('created_at', { ascending: false }).order('id').range(a, b) as unknown as Page<LiveTransferRow>
      })
    const [trKind, ho, team] = await Promise.all([
      // With `kind` (047) the export tells a direct receipt from the old admin → CEO handover.
      readTransfers(`${TRANSFER_COLS}, kind`),
      fetchAll<LiveHandoverRow>((a, b) => {
        let q = supabase.from('cash_handovers').select(HANDOVER_COLS).lt('handed_over_at', dayStartISO(addDays(to, 1)))
        if (from) q = q.gte('handed_over_at', dayStartISO(from))
        return q.order('handed_over_at', { ascending: false }).order('id').range(a, b) as unknown as Page<LiveHandoverRow>
      }),
      readTeam(supabase),
    ])
    // Before 047 there's no `kind` column — read without it.
    const tr = trKind.error && isMissingSchema(trKind.error) ? await readTransfers(TRANSFER_COLS) : trKind
    if (tr.error && !isMissingSchema(tr.error)) throw new Error(`Cash handovers: ${tr.error.message}`)
    if (ho.error && !isMissingSchema(ho.error)) throw new Error(`Earlier cash handovers: ${ho.error.message}`)
    transfers = tr.data.map(toRawTransfer)
    legacy = ho.data.map(toHandover)
    legacyMeta = new Map(ho.data.map((h) => [h.id, { customer: h.booking?.customer_name ?? '', car: h.booking ? carOf(h.booking) : '' }]))
    people = team
  }

  const nameOf = (id: string | null) => {
    if (!id) return ''
    const p = people.find((x) => x.id === id)
    return p ? (firstName(p.fullName) ?? p.fullName) : ''
  }
  // kind 'receipt' (047) = v591 "Receive from": the inspector's cash straight to the CEO.
  // The old two-stage chain: stage 1 weekly to the admin, stage 2 the admin's handover to the CEO.
  // Read without `kind` (before 047) every stage-2 row is "Received by CEO", as before.
  const stageLabel = (t: RawTransfer) =>
    t.stage === 1 ? 'Weekly to admin (before v591)' : t.kind === 'handover' ? 'Admin to CEO (before v591)' : 'Received by CEO'

  const out: (CashExportRow & { order: string })[] = []
  for (const t of transfers) {
    const lines = t.items.length ? t.items : [{ bookingId: '', sent: t.sent, received: t.received, booking: null }]
    for (const i of lines) {
      out.push({
        order: `${t.date} ${t.createdAt}`,
        date: t.date,
        stage: stageLabel(t),
        from: nameOf(t.fromId),
        to: nameOf(t.toId),
        recordedBy: nameOf(t.recordedBy),
        bookingId: i.bookingId,
        customer: i.booking?.customer ?? '',
        car: i.booking?.car ?? '',
        jobDate: i.booking?.jobDate ?? '',
        jobTime: i.booking?.jobTime ?? '',
        collectedAt: i.booking?.collectedAt ?? null,
        collector: nameOf(i.booking?.collectorId ?? null),
        deposit: i.booking?.deposit ?? false,
        sent: i.sent,
        received: i.received,
        note: t.note ?? '',
      })
    }
  }
  for (const h of legacy) {
    const meta = legacyMeta.get(h.id)
    out.push({
      order: `${dubaiDayOf(h.handedOverAt)} ${h.handedOverAt}`,
      date: dubaiDayOf(h.handedOverAt),
      stage: 'Single-stage (before 035)',
      from: h.collectorName ?? '',
      to: h.receivedByName ?? '',
      recordedBy: h.receivedByName ?? '',
      bookingId: h.bookingId,
      customer: meta?.customer ?? '',
      car: meta?.car ?? '',
      jobDate: h.jobDate ?? '',
      jobTime: h.jobTime ?? '',
      collectedAt: h.collectedAt ?? null,
      collector: h.collectorName ?? '',
      deposit: false,
      sent: h.expected,
      received: h.received,
      note: h.note ?? '',
    })
  }
  return out.sort((a, b) => b.order.localeCompare(a.order)).map(({ order: _order, ...row }) => row)
}
