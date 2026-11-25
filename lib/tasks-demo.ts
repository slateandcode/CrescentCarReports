import { addDays, dubaiToday, firstOnOrAfter, nextOccurrence, type Task, type TaskPage, type TaskRepeat } from './tasks'
import type { CloseArea } from './month-close'

/**
 * Preview-mode (IS_DEMO) CEO tasks — the client mockups' (v515, v591) recurring
 * business admin, seeded relative to today so the list always shows a mix:
 * one item overdue, one due today, a few coming up, and the rest already done
 * for this cycle (rolled to their next date).
 *
 * Held on globalThis so the server actions can change it during a dev session;
 * it resets when the server restarts.
 */

const g = globalThis as unknown as { __crescentCeoTasksDemoV6?: Task[] }

/** The latest occurrence on or before `today` (the one this cycle is about). */
function current(r: TaskRepeat, today: string): string {
  let d = firstOnOrAfter(r, addDays(today, -40))
  for (let n = nextOccurrence(r, d); n && n <= today; n = nextOccurrence(r, d)) d = n
  return d
}

function seed(): Task[] {
  const today = dubaiToday()
  const created = `${addDays(today, -60)}T09:00:00.000Z`
  /**
   * `done`: this cycle's occurrence is ticked, the row waits for the next one;
   * `open`: this cycle's occurrence is still open (overdue unless it's today);
   * `upcoming`: the next occurrence from today.
   */
  const recurring = (id: string, title: string, repeat: TaskRepeat, state: 'done' | 'open' | 'upcoming', opens: TaskPage | null, closes?: CloseArea): Task => {
    const cur = current(repeat, today)
    const due = state === 'done' ? nextOccurrence(repeat, cur)! : state === 'open' ? cur : firstOnOrAfter(repeat, today)
    return { id, title, repeat, opens, due, doneAt: null, createdAt: created, ...(closes ? { closes } : {}) }
  }
  const day = Number(today.slice(8, 10))
  return [
    // Bill Alpha's second half: open (overdue once the 15th has passed).
    recurring('demo-task-alpha-1', 'Bill Alpha', { kind: 'monthly', day: 1 }, 'done', 'alpha'),
    recurring('demo-task-alpha-15', 'Bill Alpha', { kind: 'monthly', day: 15 }, day < 15 ? 'done' : 'open', 'alpha'),
    // Cash & Cars bills on the same 1st / 15th cycle (lib/b2b-accounts.ts).
    recurring('demo-task-cashandcars-1', 'Bill Cash & Cars', { kind: 'monthly', day: 1 }, 'done', 'cashandcars'),
    recurring('demo-task-cashandcars-15', 'Bill Cash & Cars', { kind: 'monthly', day: 15 }, day < 15 ? 'done' : 'open', 'cashandcars'),
    // Due today in the demo, whatever today is.
    { id: 'demo-task-agency', title: 'Pay marketing agency', repeat: { kind: 'monthly', day }, opens: 'marketing-spend', due: today, doneAt: null, createdAt: created },
    recurring('demo-task-ads', 'Check Google & TikTok ads are running', { kind: 'weekly', weekday: 1 }, 'upcoming', 'google'),
    recurring('demo-task-salaries', 'Pay salaries', { kind: 'last-working-day' }, 'upcoming', 'payroll'),
    recurring('demo-task-marketing', 'Review marketing', { kind: 'month-end' }, 'upcoming', 'marketing'),
    // Month-end close (v591): the inputs P&L needs, then the cash count. Cash goes straight to the CEO, so no handover task.
    // Finalizing the area for a month ticks that month's row; reopening un-ticks it (lib/tasks.ts syncCloseTasks).
    recurring('demo-task-ad-spend', 'Upload ad spend', { kind: 'month-end' }, 'upcoming', 'marketing-spend', 'marketing'),
    recurring('demo-task-alaan', 'Upload Alaan totals (Salik + parking)', { kind: 'month-end' }, 'upcoming', 'operating-costs', 'costs'),
    // Last month's cash isn't finalized yet in the demo: open (overdue) until Cash finalizes it.
    recurring('demo-task-cash', 'Reconcile cash', { kind: 'month-end' }, 'open', 'cash', 'cash'),
  ]
}

export function demoTasks(): Task[] {
  if (!g.__crescentCeoTasksDemoV6) g.__crescentCeoTasksDemoV6 = seed()
  return g.__crescentCeoTasksDemoV6
}
