'use server'

import { revalidatePath } from 'next/cache'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { isTaskPage, nextOccurrence, type TaskPage, type TaskRepeat } from '@/lib/tasks'
import { TASK_COLUMNS, repeatColumns, toTask, type TaskRow } from '@/lib/tasks-db'

/**
 * CEO Tasks & reminders (Home). Preview: the in-memory list. Live: ceo_tasks
 * (migration 045, CEO-only), every write conditional on what the CEO saw.
 */

export interface TaskResult {
  ok: boolean
  error?: string
}

/** What a tick changed, so Undo can put it back. */
export interface TaskUndo {
  id: string
  due: string
  doneAt: string | null
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const UNAVAILABLE = 'Tasks need the database update first (migration 045).'
const FAILED = 'Could not save. Try again.'

async function ceo() {
  const session = await getSessionUser()
  return session && session.access === 'ceo' ? session : null
}

async function store() {
  if (!(await ceo())) return { error: 'Only the CEO has tasks.' as const }
  const { demoTasks } = await import('@/lib/tasks-demo')
  return { tasks: demoTasks() }
}

/** A missing table / column (before 045) vs a real failure. */
const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|schema cache/i.test(e.message ?? ''))

const done = () => revalidatePath('/dashboard')

export interface NewTask {
  title: string
  due: string
  /** Weekly repeats on the due date's weekday, monthly on its day of the month. */
  repeat: 'none' | 'weekly' | 'monthly'
  /** The page its "Open →" goes to; null = none. */
  opens: TaskPage | null
}

export async function addTask(input: NewTask): Promise<TaskResult> {
  const session = await ceo()
  if (!session) return { ok: false, error: 'Only the CEO has tasks.' }
  const title = typeof input.title === 'string' ? input.title.trim().replace(/\s+/g, ' ').slice(0, 80) : ''
  if (!title) return { ok: false, error: 'Say what needs doing.' }
  if (typeof input.due !== 'string' || !DAY.test(input.due) || Number.isNaN(Date.parse(input.due))) return { ok: false, error: 'Pick the date.' }
  if (!['none', 'weekly', 'monthly'].includes(input.repeat)) return { ok: false, error: 'Choose how often it repeats.' }
  if (input.opens !== null && !isTaskPage(input.opens)) return { ok: false, error: 'Pick the page it opens, or None.' }
  const d = new Date(`${input.due}T12:00:00Z`)
  const repeat: TaskRepeat =
    input.repeat === 'weekly' ? { kind: 'weekly', weekday: d.getUTCDay() } : input.repeat === 'monthly' ? { kind: 'monthly', day: d.getUTCDate() } : { kind: 'none' }
  if (IS_DEMO) {
    const s = await store()
    if ('error' in s) return { ok: false, error: s.error }
    s.tasks.push({ id: globalThis.crypto.randomUUID(), title, repeat, opens: input.opens, due: input.due, doneAt: null, createdAt: new Date().toISOString() })
  } else {
    const supabase = await createClient()
    const { error } = await supabase.from('ceo_tasks').insert({ title, ...repeatColumns(repeat), opens: input.opens, due: input.due, created_by: session.id })
    if (error) return { ok: false, error: missing(error) ? UNAVAILABLE : FAILED }
  }
  done()
  return { ok: true }
}

/**
 * Tick: a recurring task rolls to its next occurrence, a one-off is done.
 * `due` is the occurrence the CEO saw — a second tap (or a retry after a lost
 * reply) on an occurrence already completed changes nothing.
 */
export async function completeTask(id: string, due: string): Promise<TaskResult & { undo?: TaskUndo; next?: string | null }> {
  if (!IS_DEMO) {
    if (!(await ceo())) return { ok: false, error: 'Only the CEO has tasks.' }
    if (typeof id !== 'string' || typeof due !== 'string' || !DAY.test(due)) return { ok: false, error: 'That task no longer exists.' }
    const supabase = await createClient()
    const { data, error } = await supabase.from('ceo_tasks').select(TASK_COLUMNS).eq('id', id).maybeSingle()
    if (error) return { ok: false, error: missing(error) ? UNAVAILABLE : FAILED }
    if (!data) return { ok: false, error: 'That task no longer exists.' }
    const t = toTask(data as TaskRow)
    if (t.due !== due || t.doneAt) return { ok: true }
    const undo: TaskUndo = { id, due: t.due, doneAt: t.doneAt }
    const next = nextOccurrence(t.repeat, t.due)
    // Conditional on the occurrence the CEO saw: a second tap (or a retry after a lost reply) changes nothing.
    const { error: upErr } = await supabase
      .from('ceo_tasks')
      .update(next ? { due: next } : { done_at: new Date().toISOString() })
      .eq('id', id)
      .eq('due', due)
      .is('done_at', null)
    if (upErr) return { ok: false, error: FAILED }
    done()
    return { ok: true, undo, next }
  }
  const s = await store()
  if ('error' in s) return { ok: false, error: s.error }
  const t = s.tasks.find((x) => x.id === id)
  if (!t) return { ok: false, error: 'That task no longer exists.' }
  if (t.due !== due || t.doneAt) return { ok: true }
  const undo: TaskUndo = { id, due: t.due, doneAt: t.doneAt }
  const next = nextOccurrence(t.repeat, t.due)
  if (next) t.due = next
  else t.doneAt = new Date().toISOString()
  done()
  return { ok: true, undo, next }
}

export async function undoTask(undo: TaskUndo): Promise<TaskResult> {
  if (!IS_DEMO) {
    if (!(await ceo())) return { ok: false, error: 'Only the CEO has tasks.' }
    if (!undo || typeof undo.id !== 'string' || typeof undo.due !== 'string' || !DAY.test(undo.due)) return { ok: false, error: 'Could not undo.' }
    const supabase = await createClient()
    // Never back past a later change: only a row still at or after the restored due moves back.
    const { error } = await supabase
      .from('ceo_tasks')
      .update({ due: undo.due, done_at: undo.doneAt ?? null })
      .eq('id', undo.id)
      .gte('due', undo.due)
    if (error) return { ok: false, error: FAILED }
    done()
    return { ok: true }
  }
  const s = await store()
  if ('error' in s) return { ok: false, error: s.error }
  const t = s.tasks.find((x) => x.id === undo.id)
  if (!t) return { ok: false, error: 'That task no longer exists.' }
  if (typeof undo.due !== 'string' || !DAY.test(undo.due)) return { ok: false, error: 'Could not undo.' }
  t.due = undo.due
  t.doneAt = undo.doneAt ?? null
  done()
  return { ok: true }
}

export async function deleteTask(id: string): Promise<TaskResult> {
  if (!IS_DEMO) {
    if (!(await ceo())) return { ok: false, error: 'Only the CEO has tasks.' }
    const supabase = await createClient()
    const { error } = await supabase.from('ceo_tasks').delete().eq('id', id)
    if (error) return { ok: false, error: missing(error) ? UNAVAILABLE : FAILED }
    done()
    return { ok: true }
  }
  const s = await store()
  if ('error' in s) return { ok: false, error: s.error }
  const i = s.tasks.findIndex((x) => x.id === id)
  if (i >= 0) s.tasks.splice(i, 1)
  done()
  return { ok: true }
}

