import 'server-only'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser, isCeo } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { isMissingSchema } from '@/lib/supabase/fetch-all'
import type { HomeDetail } from '@/lib/home-types'
import { getHomeDetail } from '@/lib/pnl'
import { getFirstActivityMonth, parsePeriod } from '@/lib/overview'
import { dubaiToday, readRoutine, saveRoutine, toStep } from '@/lib/routines-db'
import { addDays, dateStep, dropStep, isFinished, nextReminder, roundOf, tickStep, type Reminder, type Repeats, type Routine, type RoutineResult, type Step } from '@/lib/routines'

/**
 * Saving routines and reminders (057): everyone changes only their own (RLS too).
 * Called through app/api/routines rather than as Server Actions: an action makes
 * Next render the page it was called from again, and the CEO's Home takes seconds.
 * The browser shows a change at once with the rules of lib/routines.ts; these
 * apply the same rule to what is saved, for the round the person was looking at.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/
const isDay = (d: unknown): d is string => typeof d === 'string' && DAY.test(d) && !Number.isNaN(Date.parse(d))
const isId = (d: unknown): d is string => typeof d === 'string' && /^[0-9a-f-]{36}$/i.test(d)
const FAILED = 'Could not save. Try again.'
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '')

async function change(id: string, round: string, apply: (r: Routine, today: string) => Routine): Promise<RoutineResult> {
  if (!(await getSessionUser())) return { ok: false, error: 'Sign in again.' }
  if (IS_DEMO) return { ok: true }
  if (!isId(id) || !isDay(round)) return { ok: false, error: FAILED }
  const today = dubaiToday()
  const now = await readRoutine(id)
  if (!now) return { ok: false, error: 'This list is not there any more. Refresh the page.' }
  // Another tab, or midnight, moved it on: don't tick the wrong round.
  if (roundOf(now, today) !== round) return { ok: false, error: 'This list has moved to its next date. It is up to date now.', routine: now }
  return (await saveRoutine(now, apply(now, today))) ? { ok: true } : { ok: false, error: FAILED, routine: (await readRoutine(id)) ?? now }
}

export async function setStepDone(routineId: string, round: string, stepId: string, done: boolean): Promise<RoutineResult> {
  return change(routineId, round, (r, today) => tickStep(r, stepId, done === true, today))
}

export async function setStepDate(routineId: string, round: string, stepId: string, day: string): Promise<RoutineResult> {
  if (!isDay(day)) return { ok: false, error: 'Pick a date.' }
  return change(routineId, round, (r, today) => dateStep(r, stepId, day, today))
}

export async function removeStep(routineId: string, round: string, stepId: string): Promise<RoutineResult> {
  return change(routineId, round, (r, today) => dropStep(r, stepId, today))
}

export async function addStep(routineId: string, heading: string, title: string): Promise<{ ok: true; step: Step } | { ok: false; error: string }> {
  if (!(await getSessionUser())) return { ok: false, error: 'Sign in again.' }
  const head = clean(heading, 30)
  const text = clean(title, 80)
  if (!head) return { ok: false, error: 'Type the heading name.' }
  if (!text) return { ok: false, error: 'Type the step.' }
  if (IS_DEMO) return { ok: true, step: { id: globalThis.crypto.randomUUID(), key: null, heading: head, title: text, doneFor: null, keptOpen: null, dueOn: null, dueFor: null } }
  if (!isId(routineId)) return { ok: false, error: FAILED }
  const r = await readRoutine(routineId)
  if (!r) return { ok: false, error: 'This list is not there any more. Refresh the page.' }
  if (r.steps.length >= 60) return { ok: false, error: 'This list is full. Remove a step first.' }
  const supabase = await createClient()
  const { data: last } = await supabase.from('routine_steps').select('sort').eq('routine_id', routineId).order('sort', { ascending: false }).limit(1).maybeSingle()
  const { data, error } = await supabase
    .from('routine_steps')
    // Added to a round already finished: it starts with the next one.
    .insert({ routine_id: routineId, heading: head, title: text, sort: ((last as { sort: number } | null)?.sort ?? -1) + 1, done_for: isFinished(r, dubaiToday()) ? r.prevDue : null })
    .select('id, key, heading, title, sort, done_for, kept_open, due_on, due_for')
    .single()
  return error || !data ? { ok: false, error: FAILED } : { ok: true, step: toStep(data) }
}

// ── Reminders ────────────────────────────────────────────────────────────────

export async function addReminder(input: { title: string; due: string; repeats: Repeats }): Promise<{ ok: true; reminder: Reminder } | { ok: false; error: string }> {
  const session = await getSessionUser()
  if (!session) return { ok: false, error: 'Sign in again.' }
  const title = clean(input?.title, 80)
  if (!title) return { ok: false, error: 'Type what to remember.' }
  if (!isDay(input.due) || input.due < dubaiToday()) return { ok: false, error: 'Pick a date from today on.' }
  if (!['once', 'weekly', 'monthly'].includes(input.repeats)) return { ok: false, error: 'Choose how often it repeats.' }
  const monthDay = input.repeats === 'monthly' ? Number(input.due.slice(8)) : null
  if (IS_DEMO) return { ok: true, reminder: { id: globalThis.crypto.randomUUID(), title, due: input.due, repeats: input.repeats, monthDay } }
  const supabase = await createClient()
  const { data, error } = await supabase.from('routine_reminders').insert({ user_id: session.id, title, due: input.due, repeats: input.repeats, month_day: monthDay }).select('id').single()
  return error || !data ? { ok: false, error: FAILED } : { ok: true, reminder: { id: (data as { id: string }).id, title, due: input.due, repeats: input.repeats, monthDay } }
}

/** Ticks a reminder: a one-off is over, a repeating one moves to its next day. `due`: the day the person saw. */
export async function doneReminder(id: string, due: string): Promise<{ ok: boolean; error?: string }> {
  if (!(await getSessionUser())) return { ok: false, error: 'Sign in again.' }
  if (IS_DEMO) return { ok: true }
  if (!isId(id) || !isDay(due)) return { ok: false, error: FAILED }
  const supabase = await createClient()
  const { data } = await supabase.from('routine_reminders').select('due, repeats, month_day').eq('id', id).is('done_at', null).maybeSingle()
  const row = data as { due: string; repeats: Repeats; month_day: number | null } | null
  // Already ticked elsewhere: nothing left to do.
  if (!row || row.due !== due) return { ok: true }
  const next = nextReminder({ due: row.due, repeats: row.repeats, monthDay: row.month_day }, dubaiToday())
  const { error } = await supabase.from('routine_reminders').update(next ? { due: next } : { done_at: new Date().toISOString() }).eq('id', id).eq('due', due)
  return error ? { ok: false, error: FAILED } : { ok: true }
}

export async function removeReminder(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!(await getSessionUser())) return { ok: false, error: 'Sign in again.' }
  if (IS_DEMO) return { ok: true }
  if (!isId(id)) return { ok: false, error: FAILED }
  const supabase = await createClient()
  const { error } = await supabase.from('routine_reminders').delete().eq('id', id)
  return error ? { ok: false, error: FAILED } : { ok: true }
}

// ── The CEO's invoices and day pop-ups ───────────────────────────────────────

/** One WhatsApp chase, today; the follow-up is 3 days later. */
export async function logChase(id: string): Promise<{ ok: boolean; error?: string }> {
  const session = await getSessionUser()
  if (!isCeo(session)) return { ok: false, error: 'Only the CEO chases invoices here.' }
  if (IS_DEMO) return { ok: true }
  if (!isId(id)) return { ok: false, error: 'Invoice not found.' }
  const today = dubaiToday()
  const supabase = await createClient()
  const { data: same } = await supabase.from('invoice_chases').select('id').eq('invoice_id', id).eq('chased_on', today).limit(1)
  // A second tap on the same day is the same chase.
  if (same?.length) return { ok: true }
  const { error } = await supabase.from('invoice_chases').insert({ invoice_id: id, chased_on: today, next_on: addDays(today, 3), created_by: session!.id })
  if (!error) return { ok: true }
  return { ok: false, error: isMissingSchema(error) ? 'Chasing needs the database update (057) first.' : 'Could not save the chase. Try again.' }
}

/** What Home's day pop-ups show, loaded when the first one is opened. */
export async function loadHomeDetail(period: string, anchor: string): Promise<{ ok: true; detail: HomeDetail } | { ok: false; error: string }> {
  if (!isCeo(await getSessionUser())) return { ok: false, error: 'Only the CEO can open this.' }
  try {
    return { ok: true, detail: await getHomeDetail(parsePeriod({ period: String(period), m: String(anchor) }, await getFirstActivityMonth())) }
  } catch (e) {
    console.error('[home] detail', e instanceof Error ? e.message : e)
    return { ok: false, error: 'Could not load these figures. Try again.' }
  }
}
