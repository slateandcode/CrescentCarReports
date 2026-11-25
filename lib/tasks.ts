import { IS_DEMO } from '@/lib/env'
import { monthHref, periodHref } from '@/lib/period-href'
import type { CloseArea } from '@/lib/month-close'

/**
 * CEO "Tasks & reminders" (client mockup v515, Home): recurring business admin
 * (bill Alpha on the 1st and 15th, salaries, month-end uploads…) plus one-off
 * to-dos. A recurring task is one row whose `due` is its next open occurrence:
 * ticking it completes that occurrence and rolls `due` forward; ticking a
 * one-off marks it done.
 *
 * Storage: preview mode only (lib/tasks-demo.ts). Real mode has no tasks table
 * yet, so getCeoTasks() returns null and Home hides the panel.
 *
 * Dates are Dubai calendar days (YYYY-MM-DD); the working week is Mon–Fri.
 */

export type TaskRepeat =
  | { kind: 'none' }
  /** 0 = Sunday … 6 = Saturday. */
  | { kind: 'weekly'; weekday: number }
  /** Day of the month; a short month uses its last day (31 → 30 Nov). */
  | { kind: 'monthly'; day: number }
  | { kind: 'month-end' }
  | { kind: 'last-working-day' }

/**
 * Where a task is done — its row's "Open →" goes there. Month pages open on
 * the task's month (never past this month: the pages can't show the future).
 */
export const TASK_PAGES = {
  bookings: { label: 'Bookings', href: () => '/bookings' },
  alpha: { label: 'Alpha invoice', href: () => '/alpha' },
  cashandcars: { label: 'Cash & Cars invoice', href: () => '/alpha?account=cashandcars' },
  cash: { label: 'Cash', href: (m: string) => monthHref(m, '/cash') },
  payroll: { label: 'Payroll', href: (m: string) => monthHref(m, '/payroll') },
  pnl: { label: 'P&L', href: (m: string) => periodHref('month', m, '/pnl') },
  'operating-costs': { label: 'Operating costs', href: (m: string) => periodHref('month', m, '/operating-costs') },
  marketing: { label: 'Marketing', href: (m: string) => periodHref('month', m, '/marketing') },
  'marketing-spend': { label: 'Marketing spend', href: (m: string) => periodHref('month', m, '/marketing/spend') },
  google: { label: 'Google channel', href: () => '/marketing/channel/google' },
  reports: { label: 'Reports', href: () => '/reports' },
} as const satisfies Record<string, { label: string; href: (m: string) => string }>

export type TaskPage = keyof typeof TASK_PAGES
export const isTaskPage = (v: unknown): v is TaskPage => typeof v === 'string' && Object.prototype.hasOwnProperty.call(TASK_PAGES, v)

export interface Task {
  id: string
  title: string
  repeat: TaskRepeat
  /** The page the task is done on; null = no "Open" button. */
  opens: TaskPage | null
  /** The open occurrence's date (a one-off's due date). */
  due: string
  /** One-off only: when it was ticked (then it leaves the list). */
  doneAt: string | null
  createdAt: string
  /**
   * A month-end task that Finalize month completes (v591: Cash → "Reconcile
   * cash"): finalizing that area for a month ticks the month's occurrence,
   * reopening it un-ticks it. See syncCloseTasks.
   */
  closes?: CloseArea
  /** Months (YYYY-MM) whose occurrence Finalize ticked — only those does Reopen un-tick. */
  closeTicked?: string[]
  /** Reopen's un-tick: month (YYYY-MM) → the due date it moved back from, restored on re-finalize. */
  reopened?: Record<string, string>
}

/** A row as Home shows it. */
export interface TaskView {
  id: string
  title: string
  due: string
  cadence: string
  badge: { text: string; tone: 'overdue' | 'soon' | 'later' }
  recurring: boolean
  /** "Open →" target, with the task's month where the page takes one. */
  href: string | null
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const pad = (n: number) => String(n).padStart(2, '0')
const utc = (day: string) => new Date(`${day}T12:00:00Z`)
const iso = (d: Date) => d.toISOString().slice(0, 10)
export const addDays = (day: string, n: number) => {
  const d = utc(day)
  d.setUTCDate(d.getUTCDate() + n)
  return iso(d)
}
const daysBetween = (a: string, b: string) => Math.round((utc(b).getTime() - utc(a).getTime()) / 86_400_000)
const weekday = (day: string) => utc(day).getUTCDay()
const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate() // m: 1–12

export const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

/** "1st", "2nd", "22nd", "31st". */
export function ordinal(n: number): string {
  const t = n % 100
  if (t >= 11 && t <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

/** The occurrence a monthly-style rule falls on in month y-m (1–12). */
function inMonth(r: TaskRepeat, y: number, m: number): string | null {
  const last = lastDayOf(y, m)
  if (r.kind === 'monthly') return `${y}-${pad(m)}-${pad(Math.min(r.day, last))}`
  if (r.kind === 'month-end') return `${y}-${pad(m)}-${pad(last)}`
  if (r.kind === 'last-working-day') {
    let d = `${y}-${pad(m)}-${pad(last)}`
    while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, -1)
    return d
  }
  return null
}

/** First occurrence strictly after `day`; null for a one-off. */
export function nextOccurrence(r: TaskRepeat, day: string): string | null {
  if (r.kind === 'none') return null
  if (r.kind === 'weekly') {
    const gap = (r.weekday - weekday(day) + 7) % 7 || 7
    return addDays(day, gap)
  }
  const y = Number(day.slice(0, 4))
  const m = Number(day.slice(5, 7))
  const here = inMonth(r, y, m)!
  if (here > day) return here
  return inMonth(r, m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1)
}

/** First occurrence on or after `day`. */
export const firstOnOrAfter = (r: TaskRepeat, day: string) => (r.kind === 'none' ? day : nextOccurrence(r, addDays(day, -1))!)

export function cadenceLabel(r: TaskRepeat): string {
  switch (r.kind) {
    case 'none':
      return 'One-off'
    case 'weekly':
      return `Every ${WEEKDAYS[r.weekday]}`
    case 'monthly':
      return `${ordinal(r.day)} of each month`
    case 'month-end':
      return 'End of each month'
    case 'last-working-day':
      return 'Last working day of each month'
  }
}

/** "7d overdue" / "Due today" / "Tomorrow" / "In 3 days" / "31 Oct". */
export function dueBadge(due: string, today: string): TaskView['badge'] {
  const n = daysBetween(today, due)
  if (n < 0) return { text: `${-n}d overdue`, tone: 'overdue' }
  if (n === 0) return { text: 'Due today', tone: 'soon' }
  if (n === 1) return { text: 'Tomorrow', tone: 'soon' }
  if (n <= 3) return { text: `In ${n} days`, tone: 'soon' }
  const d = utc(due)
  const text = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(due.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}), timeZone: 'UTC' })
  return { text, tone: 'later' }
}

export function toView(t: Task, today: string): TaskView {
  const month = (t.due < today ? t.due : today).slice(0, 7)
  return {
    id: t.id,
    title: t.title,
    due: t.due,
    cadence: cadenceLabel(t.repeat),
    badge: dueBadge(t.due, today),
    recurring: t.repeat.kind !== 'none',
    href: t.opens && isTaskPage(t.opens) ? TASK_PAGES[t.opens].href(month) : null,
  }
}

/** Open tasks, soonest (most overdue) first; null when tasks aren't available (real mode). */
export async function getCeoTasks(): Promise<{ today: string; tasks: TaskView[] } | null> {
  if (!IS_DEMO) return null
  const { demoTasks } = await import('@/lib/tasks-demo')
  const today = dubaiToday()
  const tasks = demoTasks()
    .filter((t) => !t.doneAt)
    .sort((a, b) => a.due.localeCompare(b.due) || a.createdAt.localeCompare(b.createdAt))
    .map((t) => toView(t, today))
  return { today, tasks }
}

/**
 * Finalize month ↔ its Home task (v591). Finalizing `area` for `month` ticks
 * that month's occurrence of every task that `closes` it — the row rolls on
 * past any further months already finalized — and reopening un-ticks what
 * finalizing ticked: the row is due on that month's occurrence again (a month
 * ticked by hand stays ticked). An earlier month still open is left as it is
 * (its own finalize rolls it). Preview mode only, like the tasks.
 */
export async function syncCloseTasks(
  area: CloseArea,
  month: string,
  finalized: boolean,
  /** lib/month-close.ts isFinalized — passed in: that module is server-only and this one reaches the browser. */
  isFinalized: (area: CloseArea, month: string) => Promise<boolean>,
): Promise<void> {
  if (!IS_DEMO) return
  const { demoTasks } = await import('@/lib/tasks-demo')
  for (const t of demoTasks()) {
    if (t.closes !== area || t.doneAt || t.repeat.kind === 'none' || t.repeat.kind === 'weekly') continue
    const occ = firstOnOrAfter(t.repeat, `${month}-01`)
    if (finalized) {
      if (t.due !== occ) continue
      // Roll forward over consecutive finalized months (back to where Reopen found it, when it did).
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
    }
  }
}
