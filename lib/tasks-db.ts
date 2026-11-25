import 'server-only'
import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import {
  dubaiToday,
  firstOnOrAfter,
  getCeoTasks as getDemoCeoTasks,
  nextOccurrence,
  syncCloseTasks as syncDemoCloseTasks,
  toView,
  type Task,
  type TaskRepeat,
  type TaskView,
} from '@/lib/tasks'
import type { CloseArea } from '@/lib/month-close'

/**
 * Home tasks on the database (migration 045, ceo_tasks — CEO-only RLS). The
 * recurrence maths stays in lib/tasks.ts; this module only reads and writes the
 * rows. Kept apart from lib/tasks.ts because that file also reaches the browser.
 * Every write is conditional on the state the CEO saw, so a double tap or a
 * stale tab can't skip or undo an occurrence twice.
 */

export interface TaskRow {
  id: string
  title: string
  repeat_kind: 'none' | 'weekly' | 'monthly' | 'month-end' | 'last-working-day'
  repeat_weekday: number | null
  repeat_day: number | null
  opens: string | null
  due: string
  done_at: string | null
  closes: CloseArea | null
  close_ticked: string[] | null
  reopened: Record<string, string> | null
  created_at: string
}

export const TASK_COLUMNS = 'id, title, repeat_kind, repeat_weekday, repeat_day, opens, due, done_at, closes, close_ticked, reopened, created_at'

export function repeatOf(r: TaskRow): TaskRepeat {
  if (r.repeat_kind === 'weekly') return { kind: 'weekly', weekday: r.repeat_weekday ?? 0 }
  if (r.repeat_kind === 'monthly') return { kind: 'monthly', day: r.repeat_day ?? 1 }
  return { kind: r.repeat_kind } as TaskRepeat
}

export function toTask(r: TaskRow): Task {
  return {
    id: r.id,
    title: r.title,
    repeat: repeatOf(r),
    opens: (r.opens as Task['opens']) ?? null,
    due: r.due,
    doneAt: r.done_at,
    createdAt: r.created_at,
    ...(r.closes ? { closes: r.closes } : {}),
    closeTicked: r.close_ticked ?? [],
    reopened: r.reopened ?? {},
  }
}

/** The row's repeat columns for a TaskRepeat. */
export function repeatColumns(repeat: TaskRepeat): Pick<TaskRow, 'repeat_kind' | 'repeat_weekday' | 'repeat_day'> {
  return {
    repeat_kind: repeat.kind,
    repeat_weekday: repeat.kind === 'weekly' ? repeat.weekday : null,
    repeat_day: repeat.kind === 'monthly' ? repeat.day : null,
  }
}

/** Open tasks, soonest first; null when there's no tasks table yet (before 045) — Home hides the panel. */
export async function getCeoTasks(): Promise<{ today: string; tasks: TaskView[] } | null> {
  if (IS_DEMO) return getDemoCeoTasks()
  const supabase = await createClient()
  const { data, error } = await supabase.from('ceo_tasks').select(TASK_COLUMNS).is('done_at', null).order('due').order('created_at')
  if (error || !data) return null
  const today = dubaiToday()
  return { today, tasks: (data as TaskRow[]).map((r) => toView(toTask(r), today)) }
}

/**
 * Finalize month ↔ its Home task: the same rules as the preview's
 * syncCloseTasks (lib/tasks.ts) — tick the month's occurrence, roll over
 * further finalized months, and on reopen un-tick only what finalizing ticked.
 * Best effort: a failure leaves the task as it was (it can be ticked by hand).
 */
export async function syncCloseTasks(
  area: CloseArea,
  month: string,
  finalized: boolean,
  isFinalized: (area: CloseArea, month: string) => Promise<boolean>,
): Promise<void> {
  if (IS_DEMO) return syncDemoCloseTasks(area, month, finalized, isFinalized)
  try {
    const supabase = await createClient()
    const { data } = await supabase.from('ceo_tasks').select(TASK_COLUMNS).eq('closes', area).is('done_at', null)
    for (const row of (data ?? []) as TaskRow[]) {
      const t = toTask(row)
      if (t.repeat.kind === 'none' || t.repeat.kind === 'weekly') continue
      const before = t.due
      const occ = firstOnOrAfter(t.repeat, `${month}-01`)
      if (finalized) {
        if (t.due !== occ) continue
        for (let ym = month; t.due.slice(0, 7) === ym && (await isFinalized(area, ym)); ym = t.due.slice(0, 7)) {
          const back = t.reopened?.[ym]
          if (t.reopened) delete t.reopened[ym]
          t.closeTicked = [...(t.closeTicked ?? []).filter((m) => m !== ym), ym]
          t.due = back && back > t.due ? back : nextOccurrence(t.repeat, t.due)!
        }
      } else if (t.closeTicked?.includes(month)) {
        t.closeTicked = t.closeTicked.filter((m) => m !== month)
        if (t.due > occ) {
          t.reopened = { ...t.reopened, [month]: t.due }
          t.due = occ
        }
      } else continue
      await supabase
        .from('ceo_tasks')
        .update({ due: t.due, close_ticked: t.closeTicked ?? [], reopened: t.reopened ?? {} })
        .eq('id', t.id)
        .eq('due', before)
    }
  } catch (e) {
    console.error('[tasks] finalize ↔ task sync failed', e instanceof Error ? e.message : e)
  }
}
