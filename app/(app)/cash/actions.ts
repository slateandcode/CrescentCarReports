'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { isMissingSchema } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser, isCeo } from '@/lib/auth'
import { cashMonthLabel, dubaiToday, finalizeBlocker, getCashBook, isCashMonth } from '@/lib/cash'
import { MAX_CASH_AED, toCents } from '@/lib/cash-batch'
import { isFinalized, setMonthClose, type CashSnapshot } from '@/lib/month-close'
import { syncCloseTasks } from '@/lib/tasks-db'
import { syncCashStep } from '@/lib/routines-db'

export interface CashResult {
  ok: boolean
  error?: string
}

const BOOKING_ID = /^[A-Za-z0-9-]{3,40}$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

function revalidateCash() {
  revalidatePath('/cash')
}

/**
 * The cash gate's "Mark collected": the assigned inspector confirms the
 * customer paid cash on site. Goes through the confirm_cash_collected RPC (026)
 * because inspectors can't UPDATE bookings directly; the RPC re-checks
 * assignment. My Jobs runs the same RPC when a cash job's report is started.
 */
export async function markCashCollected(bookingId: string): Promise<CashResult> {
  const session = await getSessionUser()
  if (!session) return { ok: false, error: 'Sign in again to record collection.' }
  if (!BOOKING_ID.test(bookingId)) return { ok: false, error: 'Unknown booking.' }

  if (IS_DEMO) {
    const [{ cashDemoState }, { demoBookingsState }] = await Promise.all([import('@/lib/cash-demo'), import('@/lib/bookings-demo')])
    // Jobs to collect live in the bookings demo; the seeded history in the cash demo.
    const live = demoBookingsState().bookings.find((x) => x.id === bookingId)
    const seeded = cashDemoState().bookings.find((x) => x.id === bookingId)
    const b = live ?? seeded
    if (!b) return { ok: false, error: 'Unknown booking.' }
    // As the RPC (026): only the job's assigned inspector, or an admin (the CEO / Khalid) on their behalf.
    if (session.profile.role !== 'admin' && b.assigned_inspector !== session.id) return { ok: false, error: 'Only the assigned inspector can confirm this cash.' }
    if (b.payment_method !== 'cash') return { ok: false, error: 'This booking isn’t a cash job.' }
    if (b.cash_collected_at) return { ok: false, error: 'Cash for this booking is already recorded as collected.' }
    if (b.inspection_date > dubaiToday()) return { ok: false, error: 'This inspection hasn’t happened yet.' }
    if (await isFinalized('cash', b.inspection_date.slice(0, 7))) return { ok: false, error: lockedMessage(b.inspection_date.slice(0, 7)) }
    // Recorded by an admin on the inspector's behalf, the cash still belongs to the inspector on site.
    b.cash_collected_at = new Date().toISOString()
    b.cash_collected_by = b.assigned_inspector || session.id
    b.cash_collected_amount = b.total_price
    revalidateCash()
    return { ok: true }
  }

  const supabase = await createClient()
  const { error } = await supabase.rpc('confirm_cash_collected', { p_booking_id: bookingId })
  if (error) {
    const m = error.message ?? ''
    // A retry whose first tap committed but whose reply was lost (weak signal):
    // the cash is recorded, which is what was asked — same as the cash gate.
    if (m.includes('ALREADY_COLLECTED')) {
      revalidateCash()
      return { ok: true }
    }
    if (m.includes('FORBIDDEN')) return { ok: false, error: 'Only the assigned inspector can confirm this cash.' }
    if (m.includes('NOT_CASH')) return { ok: false, error: 'This booking isn’t a cash job.' }
    if (m.includes('CANCELLED')) return { ok: false, error: 'This booking was cancelled.' }
    if (m.includes('NOT_FOUND')) return { ok: false, error: 'Unknown booking.' }
    if (m.includes('NOT_YET')) return { ok: false, error: 'This inspection hasn’t happened yet.' }
    if (m.includes('MONTH_FINALIZED')) return { ok: false, error: 'This month’s cash is already finalized. Reopen it first.' }
    return { ok: false, error: 'Could not record the collection. Try again.' }
  }
  revalidateCash()
  return { ok: true }
}

/**
 * The CEO's undo for a mistaken "Mark collected": clears cash_collected_at /
 * _by / _amount so the job goes back to "Cash to collect". Only while none of
 * the cash has been received (or handed over before v591) — after that the
 * receipts are the record (035 also refuses it in the database: CASH_IN_CUSTODY).
 */
export async function undoCashCollected(bookingId: string): Promise<CashResult> {
  const session = await getSessionUser()
  if (!isCeo(session)) return { ok: false, error: 'Only the CEO can undo a collection.' }
  if (!BOOKING_ID.test(bookingId)) return { ok: false, error: 'Unknown booking.' }
  const handedOver = 'Some of this cash was already received or handed over, so the collection can’t be undone.'

  if (IS_DEMO) {
    const [{ cashDemoState }, { demoBookingsState }] = await Promise.all([import('@/lib/cash-demo'), import('@/lib/bookings-demo')])
    const s = cashDemoState()
    const b = demoBookingsState().bookings.find((x) => x.id === bookingId) ?? s.bookings.find((x) => x.id === bookingId)
    if (!b) return { ok: false, error: 'Unknown booking.' }
    if (!b.cash_collected_at) return { ok: false, error: 'This cash isn’t recorded as collected.' }
    if (s.items.some((i) => i.booking_id === bookingId) || s.handovers.some((h) => h.booking_id === bookingId)) return { ok: false, error: handedOver }
    if (await isFinalized('cash', b.inspection_date.slice(0, 7))) return { ok: false, error: lockedMessage(b.inspection_date.slice(0, 7)) }
    b.cash_collected_at = null
    b.cash_collected_by = null
    b.cash_collected_amount = null
    if ('balance_method' in b && b.balance_method === 'cash') {
      // A deposit balance taken in cash: the balance is owed again.
      b.balance_method = null
      b.balance_paid_at = null
    }
    revalidateCash()
    return { ok: true }
  }

  const supabase = await createClient()
  {
    const { error } = await supabase.rpc('undo_cash_collected', { p_booking_id: bookingId })
    if (!error) {
      revalidateCash()
      return { ok: true }
    }
    if (!needsMigration(error)) {
      if (error.message.includes('CASH_IN_CUSTODY')) return { ok: false, error: handedOver }
      if (error.message.includes('NOT_COLLECTED')) return { ok: false, error: 'This cash isn’t recorded as collected.' }
      if (error.message.includes('NOT_FOUND')) return { ok: false, error: 'Unknown booking.' }
      if (error.message.includes('MONTH_FINALIZED')) return { ok: false, error: 'That month is finalized — reopen it first.' }
      return { ok: false, error: 'Could not undo the collection. Try again.' }
    }
    // Before migration 047: the direct update below.
  }
  const [{ data: booking }, { data: handover, error: handoverError }, items] = await Promise.all([
    supabase.from('bookings').select('id, cash_collected_at, cash_collected_by').eq('id', bookingId).maybeSingle(),
    supabase.from('cash_handovers').select('id').eq('booking_id', bookingId).maybeSingle(),
    supabase.from('cash_transfer_items').select('transfer_id').eq('booking_id', bookingId).limit(1),
  ])
  const b = booking as { id: string; cash_collected_at: string | null; cash_collected_by: string | null } | null
  if (!b) return { ok: false, error: 'Unknown booking.' }
  if (!b.cash_collected_at) return { ok: false, error: 'This cash isn’t recorded as collected.' }
  // No cash_transfer_items table = 035 not applied, so nothing went through two-stage custody.
  if (handoverError || (items.error && !isMissingSchema(items.error))) return { ok: false, error: 'Could not check this job. Try again.' }
  if (handover || (items.data ?? []).length) return { ok: false, error: handedOver }

  // Admins may UPDATE bookings directly (RLS bookings_update_admin, 006).
  const { error, count } = await supabase
    .from('bookings')
    .update({ cash_collected_at: null, cash_collected_by: null }, { count: 'exact' })
    .eq('id', bookingId)
    .not('cash_collected_at', 'is', null)
  if (error) {
    if (error.message.includes('CASH_IN_CUSTODY')) return { ok: false, error: handedOver }
    return { ok: false, error: 'Could not undo the collection. Try again.' }
  }
  if (!count) return { ok: false, error: 'This job just changed. Refresh and try again.' }
  // 033 columns, cleared separately (on a database without 033 they don't exist): the amount, and a
  // deposit balance recorded as paid in cash is owed again.
  await Promise.all([
    supabase.from('bookings').update({ cash_collected_amount: null }).eq('id', bookingId).is('cash_collected_at', null),
    supabase.from('bookings').update({ balance_paid_at: null, balance_method: null }).eq('id', bookingId).eq('balance_method', 'cash').is('cash_collected_at', null),
  ])

  // Before 035 there is no database guard: a single-stage handover saved in the
  // same instant would now point at an uncollected job — put it back.
  const { data: raced } = await supabase.from('cash_handovers').select('id').eq('booking_id', bookingId).maybeSingle()
  if (raced) {
    await supabase.from('bookings').update({ cash_collected_at: b.cash_collected_at, cash_collected_by: b.cash_collected_by }).eq('id', bookingId)
    return { ok: false, error: handedOver }
  }
  revalidateCash()
  return { ok: true }
}

// ── Receiving cash (client mockup v591: each person answers to the CEO) ─────────

const lockedMessage = (month: string) => `${cashMonthLabel(month)} is finalized — reopen it first.`
const NOT_YET_LIVE = 'Recording cash received needs the database update first (migration 047).'
/** A database call that needs a migration this database doesn't have yet. */
const needsMigration = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === 'PGRST202' || e.code === '42883' || /does not exist|schema cache/i.test(e.message ?? ''))

export interface ReceiveInput {
  /** Who the cash is received from (they have it now). */
  personId: string
  /** The cash month (YYYY-MM) whose jobs it pays off, oldest first. */
  month: string
  /** AED received (partial allowed). */
  amount: number
  /** Dubai day received (YYYY-MM-DD, today or earlier). */
  date: string
  note?: string
  /** What the page showed them owing — a mismatch means it changed meanwhile. */
  expectedOwed: number
  /** "Record as received" on one job: only that job. */
  bookingId?: string
}

const RECEIVE_ERRORS: Record<string, string> = {
  BAD_FROM: 'Cash is received from the person who has it.',
  BAD_AMOUNT: 'Enter the amount actually received.',
  BALANCE_CHANGED: 'Their balance changed meanwhile. Close this and open it again.',
  EXCEEDS_OWED: 'That’s more than they should have for this month.',
  NOT_COLLECTED_BY_DATE: 'Some of that cash was only collected after this date. Pick a later date or a smaller amount.',
}

/**
 * The CEO records cash received from one person: applied to their oldest owed
 * cash jobs of the month first (or to one job), so a job can be part-received.
 * Live: record_cash_receipt (migration 047) does the allocation and every check
 * in one transaction, under the same lock as the older handovers.
 */
export async function receiveCash(input: ReceiveInput): Promise<CashResult> {
  const session = await getSessionUser()
  if (!isCeo(session)) return { ok: false, error: 'Only the CEO can record cash received.' }
  if (typeof input.personId !== 'string' || !input.personId) return { ok: false, error: RECEIVE_ERRORS.BAD_FROM }
  if (!isCashMonth(input.month)) return { ok: false, error: 'Pick a month.' }
  const amount = Number(input.amount)
  const expectedOwed = Number(input.expectedOwed)
  if (![amount, expectedOwed].every(Number.isFinite) || toCents(amount) <= 0 || amount > MAX_CASH_AED) return { ok: false, error: RECEIVE_ERRORS.BAD_AMOUNT }
  const today = dubaiToday()
  const date = String(input.date ?? '')
  if (!DAY.test(date) || Number.isNaN(Date.parse(`${date}T12:00:00Z`)) || new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) !== date || date > today)
    return { ok: false, error: 'Pick the day you received it: today or earlier.' }
  if (input.bookingId !== undefined && !BOOKING_ID.test(input.bookingId)) return { ok: false, error: 'Unknown booking.' }
  if (await isFinalized('cash', input.month)) return { ok: false, error: lockedMessage(input.month) }
  const note = String(input.note ?? '').trim().slice(0, 250) || null

  if (!IS_DEMO) {
    const supabase = await createClient()
    const { error } = await supabase.rpc('record_cash_receipt', {
      p_from: input.personId,
      p_month: input.month,
      p_amount: toCents(amount) / 100,
      p_date: date,
      p_note: note,
      p_expected_owed: expectedOwed,
      p_booking_id: input.bookingId ?? null,
    })
    if (error) {
      if (needsMigration(error)) return { ok: false, error: NOT_YET_LIVE }
      if (error.message.includes('MONTH_FINALIZED')) return { ok: false, error: lockedMessage(input.month) }
      if (error.message.includes('BAD_DATE')) return { ok: false, error: 'Pick the day you received it: today or earlier.' }
      const code = Object.keys(RECEIVE_ERRORS).find((c) => error.message.includes(c))
      return { ok: false, error: code ? RECEIVE_ERRORS[code] : 'Could not save. Try again.' }
    }
    revalidateCash()
    return { ok: true }
  }
  const { demoReceiveCash } = await import('@/lib/cash-demo')
  const r = demoReceiveCash({ from: input.personId, month: input.month, date, amount: toCents(amount) / 100, note, expectedOwed, bookingId: input.bookingId })
  if (!r.ok) return { ok: false, error: RECEIVE_ERRORS[r.code] ?? 'Could not save. Try again.' }
  revalidateCash()
  return { ok: true }
}

/** The CEO takes back a receipt recorded by mistake: its jobs are owed again. Not in a finalized month. */
export async function undoCashReceipt(receiptId: string, month: string): Promise<CashResult> {
  const session = await getSessionUser()
  if (!isCeo(session)) return { ok: false, error: 'Only the CEO can undo a receipt.' }
  if (typeof receiptId !== 'string' || !/^[A-Za-z0-9-]{3,80}$/.test(receiptId) || !isCashMonth(month)) return { ok: false, error: 'Unknown receipt.' }
  if (await isFinalized('cash', month)) return { ok: false, error: lockedMessage(month) }
  if (!IS_DEMO) {
    // Live: undo_cash_receipt (047) checks it's a receipt, refuses a finalized month and keeps an audit copy.
    const supabase = await createClient()
    const { error } = await supabase.rpc('undo_cash_receipt', { p_transfer_id: receiptId })
    if (error) {
      if (needsMigration(error)) return { ok: false, error: NOT_YET_LIVE }
      if (error.message.includes('MONTH_FINALIZED')) return { ok: false, error: lockedMessage(month) }
      if (error.message.includes('NOT_FOUND')) return { ok: false, error: 'This receipt was already undone.' }
      if (error.message.includes('NOT_A_RECEIPT')) return { ok: false, error: 'Only a receipt recorded here can be undone.' }
      return { ok: false, error: 'Could not undo. Try again.' }
    }
    revalidateCash()
    return { ok: true }
  }
  const { demoIsReceipt, demoUndoReceipt, cashDemoState, demoCashRows } = await import('@/lib/cash-demo')
  // The receipt's jobs may sit in another month (a receipt only ever covers one month's jobs, but check).
  const s = cashDemoState()
  const rows = new Map(demoCashRows().map((r) => [r.id, r]))
  const months = new Set(s.items.filter((i) => i.transfer_id === receiptId).map((i) => rows.get(i.booking_id)?.inspection_date.slice(0, 7)))
  for (const m of months) if (m && (await isFinalized('cash', m))) return { ok: false, error: lockedMessage(m) }
  if (!demoIsReceipt(receiptId)) return { ok: false, error: 'Only a receipt recorded here can be undone.' }
  const r = demoUndoReceipt(receiptId)
  if (!r.ok) return { ok: false, error: r.code === 'NOT_FOUND' ? 'This receipt was already undone.' : 'Only a receipt recorded here can be undone.' }
  revalidateCash()
  return { ok: true }
}

// ── Handing cash on (client brief, 22 Dec 2026; migration 059) ──────────────────

const PASS_ID = /^[0-9a-f-]{36}$/i
const PASS_ERRORS: Record<string, string> = {
  BAD_RECEIVER: 'That person can’t be handed cash. Refresh and pick again.',
  NO_JOBS: 'Tick the jobs you are handing over.',
  NOT_HELD: 'One of these jobs just changed. Refresh and tick them again.',
  BALANCE_CHANGED: 'The amount just changed. Refresh and try again.',
  MIXED_MONTHS: 'Hand over one month’s jobs at a time.',
  MONTH_FINALIZED: 'This month’s cash is already finalized. The CEO can reopen it.',
  ALREADY_RECEIVED: 'It was already marked received, so it can’t be cancelled.',
  CANCELLED: 'This handover was cancelled.',
  NOT_FOUND: 'This handover is no longer there. Refresh the page.',
  FORBIDDEN: 'Only the team can hand over cash.',
}

async function passCall(fn: 'create_cash_pass' | 'cancel_cash_pass' | 'receive_cash_pass', args: Record<string, unknown>): Promise<CashResult> {
  if (!(await getSessionUser())) return { ok: false, error: 'Sign in again to hand over cash.' }
  if (IS_DEMO) return { ok: false, error: 'Handing over cash isn’t available in the preview.' }
  const supabase = await createClient()
  const { error } = await supabase.rpc(fn, args)
  if (error) {
    if (needsMigration(error)) return { ok: false, error: 'Handing over cash needs the database update first (migration 059).' }
    const code = Object.keys(PASS_ERRORS).find((c) => error.message.includes(c))
    return { ok: false, error: code ? PASS_ERRORS[code] : 'Could not save. Try again.' }
  }
  revalidateCash()
  return { ok: true }
}

/** The giver hands the ticked jobs to a colleague or the CEO. The cash stays theirs until that person marks it received. */
export async function handOverCash(input: { toId: string; bookingIds: string[]; expected: number }): Promise<CashResult> {
  const ids = Array.isArray(input.bookingIds) ? [...new Set(input.bookingIds.map(String))] : []
  if (!PASS_ID.test(String(input.toId))) return { ok: false, error: PASS_ERRORS.BAD_RECEIVER }
  if (!ids.length || ids.length > 300 || !ids.every((id) => BOOKING_ID.test(id))) return { ok: false, error: PASS_ERRORS.NO_JOBS }
  const expected = Number(input.expected)
  if (!Number.isFinite(expected)) return { ok: false, error: PASS_ERRORS.BALANCE_CHANGED }
  return passCall('create_cash_pass', { p_to: input.toId, p_booking_ids: ids, p_expected: expected })
}

/** The giver takes a handover back, only while it is still waiting. */
export async function cancelCashPass(id: string): Promise<CashResult> {
  if (!PASS_ID.test(String(id))) return { ok: false, error: PASS_ERRORS.NOT_FOUND }
  return passCall('cancel_cash_pass', { p_id: id })
}

/** The receiver has the cash. For the CEO this also records each of its jobs as received. */
export async function receiveCashPass(id: string): Promise<CashResult> {
  if (!PASS_ID.test(String(id))) return { ok: false, error: PASS_ERRORS.NOT_FOUND }
  return passCall('receive_cash_pass', { p_id: id })
}

/**
 * Finalize (or reopen) a cash month. Finalizing needs every cash job of the
 * month collected and received; a finalized month refuses receipts, undos and
 * collection changes until reopened. CEO only; lib/month-close.ts holds the
 * state (preview mode only for now — the live app needs a month_close table).
 */
export async function setCashMonthClose(month: string, finalized: boolean): Promise<CashResult> {
  const session = await getSessionUser()
  if (!isCeo(session)) return { ok: false, error: 'Only the CEO can finalize or reopen a month.' }
  if (!isCashMonth(month)) return { ok: false, error: 'Pick a month.' }
  const was = await isFinalized('cash', month)
  let snapshot: CashSnapshot | null = null
  if (finalized && !was) {
    const book = await getCashBook({ month })
    const block = finalizeBlocker(book.totals)
    if (block) return { ok: false, error: `Can’t finalize ${cashMonthLabel(month)} yet: ${block}.` }
    // The month-end count, frozen with the close (a month already finalized keeps its first one).
    const t = book.totals
    snapshot = {
      collected: t.collected,
      received: t.received,
      shouldHave: t.shouldHave,
      jobs: t.jobs,
      people: book.people.map((p) => ({ id: p.id, name: p.name, collected: p.collected, received: p.received, shouldHave: p.shouldHave })),
    }
  }
  const r = await setMonthClose('cash', month, finalized, session!.profile.full_name, snapshot)
  if (!r.ok) return { ok: false, error: r.error }
  // v591: finalizing ticks the month's "Reconcile cash" task on Home; reopening un-ticks it.
  if (was !== finalized) {
    await syncCloseTasks('cash', month, finalized, isFinalized)
    await syncCashStep(session!.id, month, finalized)
  }
  revalidateCash()
  revalidatePath('/dashboard')
  revalidatePath('/pnl')
  return { ok: true }
}
