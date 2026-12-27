import { halfName, type HalfLine } from './marketing-halves'
import type { Access } from './auth'

/**
 * Routines (057): everyone's repeating to-do lists. The CEO's sit on Home, the
 * admin's and each inspector's on To do. One list has one open round: the day,
 * the week (from its Monday), a half month, or the agency payment. Ticking the
 * last step finishes the round and moves `due` to the next one; un-ticking a
 * step before that day arrives goes back. Client + server safe; days are
 * YYYY-MM-DD in Dubai.
 */

export type RoutineKind = 'day' | 'week' | 'mid' | 'end' | 'ag'
export type StepKind =
  /** Tick only. */
  | 'plain'
  /** A page to open. */
  | 'open'
  /** The half month's ad spend / Alaan spend, typed in a pop-up. */
  | 'ads'
  | 'alaan'
  /** A B2B client's invoice page, and its unpaid invoices. */
  | 'bill'
  | 'owed'

export interface StepDef {
  key: string
  title: string
  heading: string
  kind: StepKind
  note?: string
  href?: string
  /** alaan: which figures. */
  part?: 'fuel' | 'extras'
  /** owed: whose invoices. */
  client?: 'alpha' | 'cashandcars'
  /** week: days after Monday it is due. */
  off?: number
}

export interface Step {
  id: string
  key: string | null
  heading: string
  title: string
  /** The round it was ticked for. */
  doneFor: string | null
  /** The round it was un-ticked for by hand (nothing ticks it again by itself). */
  keptOpen: string | null
  /** A date picked by hand, for the round in `dueFor`. */
  dueOn: string | null
  dueFor: string | null
}

export interface Routine {
  id: string
  kind: RoutineKind
  /** The round still open, or the next one when the last is finished. */
  due: string
  /** The round just finished. */
  prevDue: string | null
  steps: Step[]
}

export type Repeats = 'once' | 'weekly' | 'monthly'
export interface Reminder {
  id: string
  title: string
  due: string
  repeats: Repeats
  monthDay: number | null
}

export const ROUTINES: Record<RoutineKind, { name: string; color: string; every: string }> = {
  day: { name: 'Daily tasks', color: '#0f7b6c', every: 'Every day' },
  week: { name: 'Weekly tasks', color: '#b83280', every: 'Every week' },
  mid: { name: 'Mid-month tasks', color: '#2b6cb0', every: '16th of each month' },
  end: { name: 'Month-end tasks', color: '#c2710c', every: '1st of each month' },
  ag: { name: 'Agency payment (bimonthly)', color: '#6b46c1', every: 'Every second month on the 11th' },
}
const ORDER: RoutineKind[] = ['day', 'week', 'mid', 'end', 'ag']

const step = (key: string, title: string, heading: string, kind: StepKind, more: Partial<StepDef> = {}): StepDef => ({ key, title, heading, kind, ...more })

const spend = (when: 'mid' | 'end', fuel: string, extras: string): StepDef[] => [
  step(`${when}-ads`, 'Enter ad spend', 'Enter spend', 'ads', { note: 'Google, TikTok and Meta totals' }),
  step(`${when}-fuel`, 'Enter Alaan spend for fuel', 'Enter spend', 'alaan', { part: 'fuel', note: fuel }),
  step(`${when}-extras`, 'Enter Alaan spend for Salik & parking', 'Enter spend', 'alaan', { part: 'extras', note: extras }),
]
const billing = (when: 'mid' | 'end'): StepDef[] => [
  step(`${when}-bill-alpha`, 'Bill Alpha', 'Billing', 'bill', { href: '/alpha' }),
  step(`${when}-bill-cc`, 'Bill Cash & Cars', 'Billing', 'bill', { href: '/alpha?account=cashandcars' }),
  step(`${when}-owed-alpha`, 'Mark Alpha payment received', 'Billing', 'owed', { client: 'alpha' }),
  step(`${when}-owed-cc`, 'Mark Cash & Cars payment received', 'Billing', 'owed', { client: 'cashandcars' }),
]
const reconcile = (when: 'mid' | 'end') => step(`${when}-cash`, 'Reconcile cash', 'Cash & review', 'open', { href: '/cash', note: 'Cash counted against what each inspector handed over' })
const ownCash = (when: 'mid' | 'end') =>
  step(`${when}-cash`, 'Count your cash and report it to Khalid and Ronit', 'Cash', 'open', { href: '/cash', note: 'Make sure it matches your My cash tab' })

const H1 = 'for 1–15, for each inspector'
const H2 = 'for 16 to month end, for each inspector'

/** Each role's lists as they start. After that, everyone edits their own. */
export const DEFAULTS: Record<Access, Partial<Record<RoutineKind, StepDef[]>>> = {
  ceo: {
    mid: [
      ...spend('mid', `Fuel card total ${H1}`, `Salik and parking ${H1}`),
      ...billing('mid'),
      step('mid-agency', 'Send the agency the report', 'Agency', 'open', { href: '/marketing', note: 'Download the Google PDF once ad spend is in' }),
      reconcile('mid'),
    ],
    end: [
      ...spend('end', `Fuel card total ${H2}`, `Salik and parking ${H2}`),
      ...billing('end'),
      step('end-agency', 'Send the agency the month-end report', 'Agency', 'open', { href: '/marketing', note: 'Download the Google PDF once ad spend is in' }),
      step('end-set-aside', 'Set aside AED 2,500 for the agency', 'Agency', 'plain', { note: 'Send it to your personal account for safekeeping' }),
      step('end-distance', 'Approve inspectors’ extra distance', 'Team & pay', 'open', { href: '/operating-costs#approvals', note: 'Odometer readings above the maps estimate' }),
      step('end-salaries', 'Pay salaries', 'Team & pay', 'open', { href: '/payroll', note: 'After commission is checked in Payroll' }),
      reconcile('end'),
      step('end-pnl', 'Review profit & loss', 'Cash & review', 'open', { href: '/pnl', note: 'Check the month before it is final' }),
    ],
    ag: [step('ag-pay', 'Pay marketing agency AED 5,000', 'Agency', 'open', { href: '/marketing', note: 'From the set-aside money' })],
  },
  manager: {
    day: [
      step('day-inquiry', 'Log every new inquiry', 'Leads', 'open', { href: '/marketing/inquiries', note: 'Name, number and where they found us' }),
      step('day-leads', 'Upload the daily lead report', 'Leads', 'open', { href: '/marketing/inquiries', note: 'Inquiries, bookings and cost per booking' }),
      step('day-follow-up', 'Follow up leads that have not booked', 'Leads', 'plain', { note: 'Anyone who asked yesterday and went quiet' }),
      step('day-reports', 'Make sure every report is sent to the customer on time', 'Reports', 'open', {
        href: '/reports',
        note: 'Check every inspection done so far has its report sent, and chase any that are late',
      }),
      step('day-whatsapp', 'Mark every lead properly', 'WhatsApp clean-up', 'plain', { note: 'Every chat has the right lead status before you finish' }),
    ],
    week: [
      step('week-ads', 'Manage ad campaigns', 'Marketing', 'plain', { off: 0, note: 'Check cost per booking, pause what is not working' }),
      step('week-videos', 'Make and post 3 videos', 'Marketing', 'plain', { off: 3 }),
      step('week-abdullah', 'Tell Abdullah which leads to follow up', 'Thursday night handover', 'plain', { off: 3, note: 'Every Thursday night' }),
      step('week-abdullah-9', 'Remind Abdullah to be up at 9 am to handle the phone', 'Thursday night handover', 'plain', { off: 3, note: 'Every Thursday night' }),
    ],
    mid: [
      ...spend('mid', `Fuel card total ${H1}`, `Salik and parking ${H1}`),
      step('mid-remind', 'Remind Ronit to send the agency the mid-month report', 'Reports', 'plain'),
      step('mid-count', 'Count the cash with each inspector', 'Cash', 'open', { href: '/cash', note: 'Ronit reconciles it after' }),
    ],
    end: [
      ...spend('end', `Fuel card total ${H2}`, `Salik and parking ${H2}`),
      step('end-remind', 'Remind Ronit to send the agency the month-end report', 'Reports', 'plain'),
      step('end-count', 'Count the cash with each inspector', 'Cash', 'open', { href: '/cash', note: 'Ronit reconciles it after' }),
    ],
  },
  inspector: {
    day: [
      step('day-journey', "Finish today's journey plan", 'Journey', 'open', { href: '/my-jobs', note: 'Every job done, morning and evening odometer entered' }),
      step('day-finish', 'Complete every report', 'Reports', 'open', { href: '/my-jobs' }),
      step('day-send', 'Send every report to the client on time', 'Reports', 'open', { href: '/reports' }),
      step('day-tomorrow', "Check tomorrow's jobs and route", 'Tomorrow', 'open', { href: '/my-jobs' }),
      step('day-tools', 'Check your tools are charged and packed for tomorrow', 'Tomorrow', 'plain'),
    ],
    week: [step('week-car', 'Check oil, water and tyre pressure', 'Car', 'plain', { off: 3 })],
    mid: [ownCash('mid')],
    end: [ownCash('end'), step('end-wash', 'Wash the car', 'Car', 'plain'), step('end-pay', 'Check your pay', 'Pay', 'open', { href: '/my-salary' })],
  },
}

const DEFS = new Map(Object.entries(DEFAULTS).flatMap(([role, lists]) => Object.values(lists).flatMap((l) => l.map((d) => [`${role}|${d.key}`, d] as const))))
/** What a built-in step does; a step typed by hand is a plain tick. */
export const defOf = (role: Access, s: Pick<Step, 'key' | 'title' | 'heading'>): StepDef =>
  (s.key && DEFS.get(`${role}|${s.key}`)) || { key: '', title: s.title, heading: s.heading, kind: 'plain' }

// ── Dates ────────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0')
const at = (day: string) => new Date(`${day}T12:00:00Z`)
export const addDays = (day: string, n: number) => new Date(at(day).getTime() + n * 86_400_000).toISOString().slice(0, 10)
/** Days from `a` to `b`. */
export const daysTo = (a: string, b: string) => Math.round((at(b).getTime() - at(a).getTime()) / 86_400_000)
const addMonths = (ym: string, n: number) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7)
const mondayOf = (day: string) => addDays(day, -((at(day).getUTCDay() + 6) % 7))
/** "Wed 16 Dec" */
export const dayText = (day: string) => at(day).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const shortDay = (day: string) => at(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/** The first agency payment on the new cycle, then every second month. */
const AGENCY_FROM = '2027-01'
const dayOf = (kind: 'mid' | 'end' | 'ag') => (kind === 'mid' ? 16 : kind === 'end' ? 1 : 11)

/** The first round on or after `day`: where a new list starts. */
export function firstRound(kind: RoutineKind, day: string): string {
  if (kind === 'day') return day
  if (kind === 'week') return mondayOf(addDays(day, 6))
  const on = pad(dayOf(kind))
  if (kind === 'ag') {
    let ym = AGENCY_FROM
    while (`${ym}-${on}` < day) ym = addMonths(ym, 2)
    return `${ym}-${on}`
  }
  const ym = day.slice(0, 7)
  return `${ym}-${on}` >= day ? `${ym}-${on}` : `${addMonths(ym, 1)}-${on}`
}

/**
 * The round after `due`, finished on `today`. A missed day or week isn't owed
 * twice: days go straight to tomorrow, weeks to the current one. Half months
 * follow one another, since each has its own figures.
 */
export function nextRound(kind: RoutineKind, due: string, today: string): string {
  if (kind === 'day') return addDays(due > today ? due : today, 1)
  if (kind === 'week') {
    const next = addDays(due, 7)
    const now = mondayOf(today)
    return next > now ? next : now
  }
  return `${addMonths(due.slice(0, 7), kind === 'ag' ? 2 : 1)}-${pad(dayOf(kind))}`
}

/** The round just finished is still the one on screen (the next hasn't come). */
export const isFinished = (r: Routine, today: string) => !!r.prevDue && today < r.due && r.steps.length > 0 && r.steps.every((s) => s.doneFor === r.prevDue)
/** The round on screen. */
export const roundOf = (r: Routine, today: string) => (isFinished(r, today) ? r.prevDue! : r.due)
export const stepDone = (s: Step, round: string) => s.doneFor === round
export const stepDue = (role: Access, r: Routine, s: Step, round: string) =>
  s.dueOn && s.dueFor === round ? s.dueOn : r.kind === 'week' ? addDays(round, defOf(role, s).off ?? 0) : round

/** The earliest day a step still open is due, else the round's own day. */
export function openDue(role: Access, r: Routine, today: string): string {
  const round = roundOf(r, today)
  const days = r.steps.filter((s) => !stepDone(s, round)).map((s) => stepDue(role, r, s, round))
  return days.sort()[0] ?? round
}
/** Days overdue; 0 when it isn't. */
export const daysOver = (role: Access, r: Routine, today: string) => (isFinished(r, today) || !r.steps.length ? 0 : Math.max(0, daysTo(openDue(role, r, today), today)))

/** The half month a round's spend is for. */
export function halfOf(kind: RoutineKind, round: string): { ym: string; line: HalfLine } | null {
  if (kind === 'mid') return { ym: round.slice(0, 7), line: 'ads_1' }
  if (kind === 'end') return { ym: addMonths(round.slice(0, 7), -1), line: 'ads_2' }
  return null
}
/** "1–15 December", "14 Dec – 20 Dec"; empty when the name says it all. */
export function periodText(kind: RoutineKind, round: string): string {
  const half = halfOf(kind, round)
  if (half) return halfName(half.ym, half.line)
  return kind === 'week' ? `${shortDay(round)} – ${shortDay(addDays(round, 6))}` : ''
}

// ── Changes (the browser shows them at once, the server saves the same) ──────

/** Every step ticked: the round is over. */
export function settle(r: Routine, today: string): Routine {
  if (isFinished(r, today) || !r.steps.length || !r.steps.every((s) => s.doneFor === r.due)) return r
  return { ...r, prevDue: r.due, due: nextRound(r.kind, r.due, today) }
}

export function tickStep(r: Routine, id: string, done: boolean, today: string): Routine {
  const round = roundOf(r, today)
  const steps = r.steps.map((s) => (s.id === id ? { ...s, doneFor: done ? round : null, keptOpen: done ? null : round } : s))
  if (done) return settle({ ...r, steps }, today)
  // Un-ticked before the next round came: the one just finished is open again.
  return isFinished(r, today) ? { ...r, due: r.prevDue!, prevDue: null, steps } : { ...r, steps }
}

export const dateStep = (r: Routine, id: string, day: string, today: string): Routine => {
  const round = roundOf(r, today)
  return { ...r, steps: r.steps.map((s) => (s.id === id ? { ...s, dueOn: day, dueFor: round } : s)) }
}
export const dropStep = (r: Routine, id: string, today: string): Routine => settle({ ...r, steps: r.steps.filter((s) => s.id !== id) }, today)

/** Most urgent first on Home; on To do, overdue lists first, then day, week, mid-month, month-end. */
export function sortRoutines(role: Access, list: Routine[], today: string): Routine[] {
  const rank = (r: Routine) => ORDER.indexOf(r.kind)
  return [...list].sort((a, b) =>
    role === 'ceo'
      ? (isFinished(a, today) ? a.due : openDue(role, a, today)).localeCompare(isFinished(b, today) ? b.due : openDue(role, b, today)) || rank(a) - rank(b)
      : Number(!daysOver(role, a, today)) - Number(!daysOver(role, b, today)) || rank(a) - rank(b),
  )
}

/** A repeating reminder's next day; a monthly one keeps its day of the month. */
export function nextReminder(r: Pick<Reminder, 'due' | 'repeats' | 'monthDay'>, today: string): string | null {
  if (r.repeats === 'once') return null
  let due = r.due
  do {
    if (r.repeats === 'weekly') due = addDays(due, 7)
    else {
      const ym = addMonths(due.slice(0, 7), 1)
      const last = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate()
      due = `${ym}-${pad(Math.min(r.monthDay ?? +r.due.slice(8), last))}`
    }
  } while (due <= today)
  return due
}

/** What saving a list answers. */
export interface RoutineResult {
  ok: boolean
  error?: string
  /** What is saved now, when the browser's copy was out of date. */
  routine?: Routine
}
