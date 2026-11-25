'use client'

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, Check, Plus, Trash2, X } from 'lucide-react'
import { addTask, completeTask, deleteTask, undoTask, type NewTask, type TaskUndo } from '@/app/(app)/dashboard/task-actions'
import { cadenceLabel, isTaskPage, TASK_PAGES, type TaskPage, type TaskView } from '@/lib/tasks'
import { BTN_SECONDARY, BTN_TEAL } from '@/components/business/PageHeader'
import { Segmented } from '@/components/marketing/Segmented'
import { DatePicker } from '@/components/ui/DatePicker'
import { useDeferredDelete, UNDO_MS } from '@/components/ui/UndoToast'
import { cn } from '@/lib/utils'

/**
 * CEO "Tasks & reminders" (client mockup v515): recurring business admin and
 * one-off to-dos. Ticking a recurring task completes this occurrence and rolls
 * it to the next date; ticking a one-off marks it done. Either can be undone
 * from the toast for a few seconds. A task can name the page it's done on
 * ("Open →"). `shortcuts` (Home's quick actions) sit at the top, so the
 * panel is the one "things to do" area. Data and rules: lib/tasks.ts.
 */

const OFFLINE = 'Could not reach the server. Check your connection and try again.'

const BADGE = {
  overdue: 'bg-fail-muted text-fail',
  soon: 'bg-attention-muted text-attention',
  later: 'bg-subtle text-text-secondary',
} as const

/** "1 Nov" for the toast. */
/** The Add form's "Opens" choices, in the order the CEO thinks of them. */
const OPEN_CHOICES: TaskPage[] = ['bookings', 'alpha', 'cashandcars', 'cash', 'payroll', 'pnl', 'operating-costs', 'marketing', 'marketing-spend', 'reports']

const DUE_GROUPS = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'week', label: 'Next 7 days' },
  { key: 'later', label: 'Later' },
] as const

/** Overdue (before today) / the next 7 days, today included / later. */
function dueGroup(due: string, today: string): (typeof DUE_GROUPS)[number]['key'] {
  if (due < today) return 'overdue'
  const days = Math.round((Date.parse(`${due}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000)
  return days <= 6 ? 'week' : 'later'
}

const short = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

export function TasksPanel({ today, tasks, shortcuts }: { today: string; tasks: TaskView[]; shortcuts?: ReactNode }) {
  const router = useRouter()
  const [adding, setAdding] = useState(false)
  // id → the occurrence ticked; the row shows done until the refreshed list moves it on.
  const [ticked, setTicked] = useState<ReadonlyMap<string, string>>(() => new Map())
  const [done, setDone] = useState<{ id: number; message: string; undo: TaskUndo } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [, start] = useTransition()
  const del = useDeferredDelete()
  const seq = useRef(0)

  const untick = (id: string) =>
    setTicked((m) => {
      const next = new Map(m)
      next.delete(id)
      return next
    })

  const tick = (t: TaskView) => {
    if (ticked.get(t.id) === t.due) return
    setError(null)
    setTicked((m) => new Map(m).set(t.id, t.due))
    start(async () => {
      const r = await completeTask(t.id, t.due).catch(() => ({ ok: false as const, error: OFFLINE, undo: undefined, next: undefined }))
      if (!r.ok) {
        untick(t.id)
        return setError(r.error ?? 'Could not save.')
      }
      if (r.undo) setDone({ id: ++seq.current, message: r.next ? `Done · ${t.title} · next ${short(r.next)}` : `Done · ${t.title}`, undo: r.undo })
      router.refresh()
    })
  }

  const undo = (u: TaskUndo) => {
    setDone(null)
    start(async () => {
      const r = await undoTask(u).catch(() => ({ ok: false, error: OFFLINE }))
      if (!r.ok) return setError(r.error ?? 'Could not undo.')
      untick(u.id)
      router.refresh()
    })
  }

  const visible = tasks.filter((t) => !del.isHidden(t.id))
  // Grouped by when they're due (the list is already soonest first); empty groups don't show.
  const groups = DUE_GROUPS.map((g) => ({ ...g, tasks: visible.filter((t) => dueGroup(t.due, today) === g.key) })).filter((g) => g.tasks.length > 0)
  const open = visible.filter((t) => ticked.get(t.id) !== t.due).length

  return (
    <section className="min-w-0 overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-4 pt-5 sm:px-[22px]">
        <div className="flex items-center gap-2.5">
          <h2 className="text-base font-semibold leading-tight text-text-primary">Tasks &amp; reminders</h2>
          <span className="rounded-full bg-subtle px-2 py-[3px] text-[11.5px] font-semibold tabular-nums text-text-secondary">{open} open</span>
        </div>
        {!adding && (
          <button type="button" onClick={() => setAdding(true)} className={cn(BTN_TEAL, 'min-h-9 py-2')}>
            <Plus size={15} strokeWidth={2.5} /> Add task
          </button>
        )}
      </div>

      {shortcuts && <div className="px-4 pb-4 sm:px-[22px]">{shortcuts}</div>}

      {adding && <AddTaskForm today={today} onClose={() => setAdding(false)} />}

      {visible.length === 0 ? (
        <p className="border-t border-border px-5 py-8 text-center text-[13px] text-text-secondary">Nothing open.</p>
      ) : (
        groups.map((g) => (
          <div key={g.key} role="group" aria-label={g.label}>
            <h3 className={cn('flex items-center gap-2 border-t border-border bg-subtle/40 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] sm:px-[22px]', g.key === 'overdue' ? 'text-fail' : 'text-text-secondary')}>
              {g.label}
              <span className="rounded-full bg-subtle px-1.5 py-px text-[11px] tabular-nums tracking-normal text-text-secondary">{g.tasks.length}</span>
            </h3>
            <ul className="grid border-t border-border lg:grid-cols-2">
              {g.tasks.map((t, i) => {
                const isDone = ticked.get(t.id) === t.due
                return (
                  <li
                    key={t.id}
                    className={cn(
                      'flex min-w-0 items-center gap-2 border-border py-2 pl-3 pr-2 sm:pl-4',
                      i > 0 && 'border-t',
                      // Two columns: the second row's top border, and a divider between the columns.
                      i === 1 && 'lg:border-t-0',
                      i % 2 === 1 && 'lg:border-l',
                    )}
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isDone}
                      aria-label={`Mark “${t.title}” done`}
                      onClick={() => tick(t)}
                      className="group flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
                    >
                      <span
                        className={cn(
                          'flex h-5 w-5 items-center justify-center rounded-[6px] border-[1.5px] transition-colors',
                          isDone ? 'border-chart-1 bg-chart-1 text-card' : 'border-text-muted group-hover:border-chart-1',
                        )}
                      >
                        {isDone && <Check size={13} strokeWidth={3} />}
                      </span>
                    </button>
                    <div className={cn('min-w-0 flex-1 py-1 transition-opacity', isDone && 'opacity-50')}>
                      <p className={cn('text-[13.5px] font-semibold leading-snug text-text-primary', isDone && 'line-through')}>{t.title}</p>
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-snug text-text-secondary">
                        {t.cadence}
                        {/* Phones: the badge rides under the title so the title keeps its width. */}
                        <Badge badge={t.badge} className="sm:hidden" />
                      </p>
                    </div>
                    {t.href && (
                      <Link
                        href={t.href}
                        aria-label={`Open ${t.title}`}
                        className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg px-2.5 text-[12.5px] font-semibold text-chart-1 transition-colors hover:bg-subtle"
                      >
                        Open <ArrowRight size={14} strokeWidth={2.25} />
                      </Link>
                    )}
                    {/* A fixed width keeps the Open links lined up down the list. */}
                    <Badge badge={t.badge} className="min-w-[84px] text-center max-sm:hidden" />
                    <button
                      type="button"
                      aria-label={`Delete “${t.title}”`}
                      onClick={() => {
                        setDone(null)
                        del.remove(t.id, { label: t.title, commit: () => deleteTask(t.id), onDone: () => router.refresh() })
                      }}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-subtle hover:text-fail"
                    >
                      <Trash2 size={15} />
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ))
      )}
      {error && <p className="border-t border-border px-5 py-2.5 text-[12.5px] font-medium text-fail">{error}</p>}
      {del.toast}
      {done && <DoneToast key={done.id} message={done.message} onUndo={() => undo(done.undo)} onClose={() => setDone((d) => (d?.id === done.id ? null : d))} />}
    </section>
  )
}

function Badge({ badge, className }: { badge: TaskView['badge']; className?: string }) {
  return <span className={cn('shrink-0 whitespace-nowrap rounded-full px-2 py-[3px] text-[11.5px] font-semibold tabular-nums', BADGE[badge.tone], className)}>{badge.text}</span>
}

/** Title, date, how often — weekly repeats on that weekday, monthly on that day of the month. */
function AddTaskForm({ today, onClose }: { today: string; onClose: () => void }) {
  const router = useRouter()
  const [title, setTitle] = useState('')
  const [due, setDue] = useState(today)
  const [repeat, setRepeat] = useState<NewTask['repeat']>('none')
  const [opens, setOpens] = useState<TaskPage | ''>('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const d = new Date(`${due}T12:00:00Z`)
  const hint =
    repeat === 'weekly'
      ? cadenceLabel({ kind: 'weekly', weekday: d.getUTCDay() })
      : repeat === 'monthly'
        ? cadenceLabel({ kind: 'monthly', day: d.getUTCDate() })
        : null

  return (
    <form
      className="border-t border-border bg-subtle/40 px-4 py-3.5 sm:px-[22px]"
      onSubmit={(e) => {
        e.preventDefault()
        setError(null)
        start(async () => {
          const r = await addTask({ title, due, repeat, opens: opens || null }).catch(() => ({ ok: false, error: OFFLINE }))
          if (!r.ok) return setError(r.error ?? 'Could not save.')
          setTitle('')
          setRepeat('none')
          setOpens('')
          router.refresh()
        })
      }}
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_170px] lg:flex lg:items-center">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="What needs doing?"
          aria-label="Task"
          maxLength={80}
          required
          autoFocus
          className="input-base h-[42px] min-h-0 py-0 text-[13px] lg:min-w-0 lg:flex-1"
        />
        <DatePicker value={due} onChange={setDue} label="Due date" className="lg:w-[170px]" />
        <Segmented
          label="Repeats"
          options={[
            { value: 'none' as const, label: 'Once' },
            { value: 'weekly' as const, label: 'Weekly' },
            { value: 'monthly' as const, label: 'Monthly' },
          ]}
          value={repeat}
          onChange={setRepeat}
          className="flex h-[42px] w-full flex-nowrap items-center bg-card lg:inline-flex lg:w-auto [&>button]:flex-1 [&>button]:justify-center lg:[&>button]:flex-none"
        />
        <select
          value={opens}
          onChange={(e) => setOpens(isTaskPage(e.target.value) ? e.target.value : '')}
          aria-label="Opens"
          className={cn('input-base h-[42px] min-h-0 py-0 text-[13px] lg:w-[170px]', !opens && 'text-text-muted')}
        >
          <option value="">Opens: none</option>
          {OPEN_CHOICES.map((k) => (
            <option key={k} value={k}>
              Opens {TASK_PAGES[k].label}
            </option>
          ))}
        </select>
        <div className="flex gap-2 sm:col-span-2 lg:contents">
          <button type="submit" disabled={pending} className={cn(BTN_TEAL, 'h-[42px] flex-1 py-0 lg:flex-none')}>
            {pending ? 'Adding…' : 'Add'}
          </button>
          <button type="button" onClick={onClose} className={cn(BTN_SECONDARY, 'h-[42px] flex-1 justify-center py-0 lg:flex-none')}>
            Done
          </button>
        </div>
      </div>
      {error ? (
        <p className="pt-2 text-[12.5px] font-medium text-fail">{error}</p>
      ) : (
        hint && <p className="pt-2 text-[12px] text-text-secondary">Repeats: {hint}</p>
      )}
    </form>
  )
}

/**
 * "Done · Bill Alpha · next 1 Nov  [Undo]" — the same look and place as the
 * delete toast (components/ui/UndoToast.tsx), which only speaks of deleting.
 */
function DoneToast({ message, onUndo, onClose }: { message: string; onUndo: () => void; onClose: () => void }) {
  // The parent re-renders (router.refresh) while this is up: keep one timer, not one per render.
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    const t = setTimeout(() => close.current(), UNDO_MS)
    return () => clearTimeout(t)
  }, [])
  return createPortal(
    <div className="no-print pointer-events-none fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-[60] flex justify-center px-4 md:bottom-6">
      <div
        role="status"
        className="pointer-events-auto flex w-full max-w-[420px] animate-fade-in-up items-center gap-1 rounded-xl border border-border bg-card py-1 pl-4 pr-1 shadow-[0_10px_32px_rgba(0,0,0,0.22)]"
      >
        <p className="min-w-0 flex-1 truncate py-2 text-[13px] font-medium text-text-primary" title={message}>
          {message}
        </p>
        <button type="button" onClick={onUndo} className="min-h-9 shrink-0 rounded-lg px-3.5 text-[13px] font-semibold text-chart-1 transition-colors hover:bg-subtle">
          Undo
        </button>
        <button type="button" onClick={onClose} aria-label="Dismiss" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-text-secondary hover:bg-subtle">
          <X size={16} />
        </button>
      </div>
    </div>,
    document.body,
  )
}
