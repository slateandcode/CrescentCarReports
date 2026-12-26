'use client'

import Link from 'next/link'
import { useState, useTransition } from 'react'
import { DatePicker } from '@/components/ui/DatePicker'
import { Select } from '@/components/ui/Select'
import { cn } from '@/lib/utils'
import { owedLines, owedNow, paidNow } from '@/lib/home-types'
import {
  ROUTINES,
  daysOver,
  daysTo,
  defOf,
  dayText,
  isFinished,
  openDue,
  periodText,
  roundOf,
  sortRoutines,
  stepDone,
  stepDue,
  type Reminder,
  type Repeats,
  type Routine,
  type Step,
} from '@/lib/routines'
import { useRoutines } from './Routines'

const ACT = 'inline-flex h-9 shrink-0 items-center rounded-lg bg-chart-1 px-3 text-[12.5px] font-semibold text-background'
const LINK = 'text-[12px] font-semibold text-chart-1 hover:underline'
const X = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[18px] text-text-muted hover:bg-subtle hover:text-fail'

/** Every list of the person's, then their own reminders. `title`: "Routines & reminders" on Home, "My tasks" on To do. */
export function RoutineLists({ title }: { title: string }) {
  const { routines, data, today } = useRoutines()
  return (
    <section>
      <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-text-secondary">{title}</h2>
      <div className="space-y-4">
        {sortRoutines(data.role, routines, today).map((r) => (
          <RoutineCard key={r.id} r={r} />
        ))}
        <Reminders />
      </div>
    </section>
  )
}

function Chevron({ open }: { open: boolean }) {
  return (
    <span aria-hidden className={cn('shrink-0 text-text-muted transition-transform', open && 'rotate-90')}>
      ›
    </span>
  )
}

const Tick = ({ on }: { on: boolean }) => (
  <span className={cn('flex h-5 w-5 items-center justify-center rounded-[6px] border-[1.5px] text-[12px]', on ? 'border-chart-1 bg-chart-1 text-card' : 'border-text-muted group-hover:border-chart-1')}>{on && '✓'}</span>
)

const Pill = ({ children }: { children: React.ReactNode }) => (
  <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-chart-positive/30 bg-chart-positive/15 px-3 text-[12.5px] font-semibold text-chart-positive">✓ {children}</span>
)

function RoutineCard({ r }: { r: Routine }) {
  const { data, today, closed, toggle } = useRoutines()
  const { role } = data
  const { name, color, every } = ROUTINES[r.kind]
  const [editing, setEditing] = useState(false)
  /** The heading a step is being added under; '' = a new heading. */
  const [adding, setAdding] = useState<string | null>(null)
  const open = !closed.has(r.id)
  const round = roundOf(r, today)
  const finished = isFinished(r, today)
  const due = openDue(role, r, today)
  const over = daysOver(role, r, today)
  const done = r.steps.filter((s) => stepDone(s, round)).length
  const period = periodText(r.kind, round)
  const chip = finished
    ? { text: `Done · next ${dayText(r.due)}`, cls: 'bg-chart-positive/15 text-chart-positive' }
    : over
      ? { text: `${over} ${over === 1 ? 'day' : 'days'} overdue`, cls: 'bg-fail-muted text-fail' }
      : due === today
        ? { text: 'Due today', cls: 'bg-attention-muted text-attention' }
        : { text: `Next ${dayText(due)}`, cls: 'bg-subtle text-text-secondary' }
  return (
    <div data-routine={r.kind} style={{ borderLeft: `6px solid ${color}` }} className="scroll-mt-20 overflow-hidden rounded-card-lg border border-border bg-card">
      <button type="button" onClick={() => toggle(r.id)} aria-expanded={open} style={{ background: `${color}14` }} className="flex w-full items-center gap-3 px-4 py-3.5 text-left sm:px-5">
        <div className="min-w-0 flex-1">
          <p className="routine-ink text-[14.5px] font-semibold" style={{ '--ink': color } as React.CSSProperties}>
            {name}
            {period && <span className="font-medium text-text-secondary max-sm:block sm:ml-2">{period}</span>}
          </p>
          <p className="text-[12px] text-text-secondary">
            {every} ·{' '}
            {finished ? (
              'all done'
            ) : (
              <>
                {role === 'ceo' && (
                  <>
                    <span className="whitespace-nowrap">due {dayText(due)}</span> ·{' '}
                  </>
                )}
                <span className="whitespace-nowrap">
                  {done} of {r.steps.length} done
                </span>
              </>
            )}
          </p>
        </div>
        <span className={cn('shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-semibold', chip.cls)}>{chip.text}</span>
        <Chevron open={open} />
      </button>

      {open && (
        <div className="border-t border-border">
          <div className="flex items-center justify-between gap-2 bg-subtle/60 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted sm:px-5">
            <span>Step</span>
            <span className="flex items-center gap-2">
              <span className="w-[138px] text-center max-sm:hidden">Due date</span>
              <span className="w-[124px] max-sm:hidden" />
              {editing && <span className="w-9 max-sm:hidden" />}
            </span>
          </div>
          {[...new Set(r.steps.map((s) => s.heading))].map((head) => (
            <div key={head} className="border-t-4 border-border pb-2 first:border-t-0">
              <div style={{ background: `${color}1f` }} className="relative flex items-center justify-center border-b border-border px-4 py-2 sm:px-5">
                <p className={cn('routine-ink text-center text-[12px] font-bold uppercase tracking-[0.1em]', editing && 'max-sm:mr-auto max-sm:pr-20 max-sm:text-left')} style={{ '--ink': color } as React.CSSProperties}>
                  {head}
                </p>
                {editing && (
                  <button type="button" onClick={() => setAdding(adding === head ? null : head)} className={cn(LINK, 'absolute right-4 sm:right-5')}>
                    + Add step
                  </button>
                )}
              </div>
              {adding === head && <AddStep r={r} heading={head} onDone={() => setAdding(null)} />}
              {r.steps
                .filter((s) => s.heading === head)
                .map((s) => (
                  <StepRow key={s.id} r={r} s={s} round={round} editing={editing} />
                ))}
            </div>
          ))}
          <div className="flex items-center justify-between border-t-4 border-border px-4 py-2 sm:px-5">
            {editing ? (
              <button type="button" onClick={() => setAdding(adding === '' ? null : '')} className={LINK}>
                + Add heading
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => {
                setEditing(!editing)
                setAdding(null)
              }}
              className="py-1 text-[12.5px] font-semibold text-text-secondary hover:text-text-primary"
            >
              {editing ? 'Done editing' : 'Edit steps'}
            </button>
          </div>
          {adding === '' && <AddStep r={r} onDone={() => setAdding(null)} />}
        </div>
      )}
    </div>
  )
}

function StepRow({ r, s, round, editing }: { r: Routine; s: Step; round: string; editing: boolean }) {
  const { data, today, invoices, tick, setDate, drop, askSpend, showOwed } = useRoutines()
  const { role } = data
  const d = defOf(role, s)
  const done = stepDone(s, round)
  const due = stepDue(role, r, s, round)
  const by = done ? data.enteredBy[s.id] : undefined
  const owed = d.kind === 'owed' ? owedNow(invoices, d.client!, today).length : 0
  const notes = d.kind === 'owed' ? owedLines(invoices, d.client!, today) : by ? [`Entered by ${by}`] : d.note ? [d.note] : []
  const dueText = role !== 'ceo' && due === today ? 'Today' : dayText(due)
  return (
    <div data-step={s.key ?? s.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5 sm:flex-nowrap sm:px-4">
      <button type="button" role="checkbox" aria-checked={done} aria-label={`Mark “${s.title}” done`} onClick={() => tick(r, s)} className="group flex h-10 w-10 shrink-0 items-center justify-center">
        <Tick on={done} />
      </button>
      <div className={cn('min-w-0 flex-1', done && 'opacity-50')}>
        <p className={cn('text-[13.5px] font-semibold leading-snug text-text-primary', done && 'line-through')}>{s.title}</p>
        {notes.map((n) => (
          <p key={n} className="text-[12px] leading-snug text-text-secondary">
            {n}
          </p>
        ))}
      </div>
      <div className="flex shrink-0 items-center gap-2 max-sm:order-last max-sm:w-full max-sm:pl-12">
        {done ? (
          <span className="flex h-9 w-[138px] items-center justify-center px-2 text-[13px] font-semibold text-text-muted">{dueText}</span>
        ) : (
          <DatePicker
            value={due}
            onChange={(day) => setDate(r, s, day)}
            label={`Due date for ${s.title}`}
            display={dueText}
            className="w-[138px]"
            buttonClassName={cn('h-9 min-h-0 w-[138px] justify-center rounded-lg bg-card px-2 py-0 text-[13px] font-semibold', daysTo(today, due) < 0 ? 'border-fail text-fail' : 'border-border text-text-primary')}
          />
        )}
        <span className="flex w-[124px] justify-end max-sm:ml-auto max-sm:w-auto">
          {by && <Pill>Entered</Pill>}
          {d.kind === 'owed' && !owed && paidNow(invoices, d.client!, today) && <Pill>Received</Pill>}
          {!done && !editing && (
            <>
              {(d.kind === 'ads' || d.kind === 'alaan') && (
                <button type="button" onClick={() => askSpend(r, s)} className={ACT}>
                  Enter
                </button>
              )}
              {d.kind === 'bill' && (
                <Link href={d.href!} className={ACT}>
                  Bill
                </Link>
              )}
              {owed > 0 && (
                <button type="button" onClick={() => showOwed(d.client!)} className={ACT}>
                  Mark received
                </button>
              )}
              {d.kind === 'open' && (
                <Link href={d.href!} className="inline-flex h-9 shrink-0 items-center rounded-lg px-2.5 text-[12.5px] font-semibold text-chart-1 hover:bg-subtle">
                  Open →
                </Link>
              )}
            </>
          )}
        </span>
      </div>
      {editing && (
        <button type="button" aria-label={`Remove “${s.title}”`} onClick={() => drop(r, s)} className={X}>
          ×
        </button>
      )}
    </div>
  )
}

/** One line to add a step; without `heading` it asks for a new heading too. */
function AddStep({ r, heading, onDone }: { r: Routine; heading?: string; onDone: () => void }) {
  const { add } = useRoutines()
  const [head, setHead] = useState('')
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const save = () => {
    if (pending) return
    if (heading === undefined && !head.trim()) return setError('Type the heading name.')
    if (!text.trim()) return setError('Type the step.')
    start(async () => {
      const e = await add(r, heading ?? head, text)
      if (e) return setError(e)
      onDone()
    })
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') save()
    if (e.key === 'Escape') onDone()
  }
  return (
    <div className="flex flex-wrap items-center gap-2 bg-subtle/50 px-4 py-2.5 sm:px-5">
      {heading === undefined && (
        <input
          value={head}
          onChange={(e) => {
            setHead(e.target.value)
            setError(null)
          }}
          onKeyDown={onKeyDown}
          placeholder="Heading name"
          aria-label="Heading name"
          maxLength={30}
          autoFocus
          className="input-base h-10 min-h-0 w-full py-0 text-[13.5px] sm:w-[180px]"
        />
      )}
      <input
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setError(null)
        }}
        onKeyDown={onKeyDown}
        placeholder="New step"
        aria-label="New step"
        maxLength={80}
        autoFocus={heading !== undefined}
        className="input-base h-10 min-h-0 min-w-0 flex-1 py-0 text-[13.5px]"
      />
      <button type="button" onClick={save} disabled={pending} className="h-10 rounded-lg bg-chart-1 px-4 text-[13px] font-semibold text-background disabled:opacity-60">
        {pending ? 'Adding…' : 'Add'}
      </button>
      <button type="button" onClick={onDone} className="h-10 rounded-lg border border-border bg-card px-3.5 text-[13px] font-semibold text-text-primary hover:bg-subtle">
        Cancel
      </button>
      {error && (
        <p role="alert" className="w-full text-[12.5px] font-medium text-fail">
          {error}
        </p>
      )}
    </div>
  )
}

const REPEATS: { value: Repeats; label: string }[] = [
  { value: 'once', label: 'Once' },
  { value: 'weekly', label: 'Every week' },
  { value: 'monthly', label: 'Every month' },
]

function Reminders() {
  const { reminders, today, remind, finish, forget } = useRoutines()
  const [open, setOpen] = useState(true)
  const [title, setTitle] = useState('')
  const [due, setDue] = useState(today)
  const [repeats, setRepeats] = useState<Repeats>('once')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const add = () => {
    if (pending) return
    if (!title.trim()) return setError('Type what to remember.')
    start(async () => {
      const e = await remind(title, due, repeats)
      setError(e)
      if (!e) setTitle('')
    })
  }
  return (
    <div data-routine="reminders" className="overflow-hidden rounded-card-lg border border-border bg-card">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-subtle/50 sm:px-5">
        <div className="min-w-0 flex-1">
          <p className="text-[14.5px] font-semibold text-text-primary">Other reminders</p>
          <p className="text-[12px] text-text-secondary">{reminders.length ? `${reminders.length} open` : 'Anything else, on any date'}</p>
        </div>
        <Chevron open={open} />
      </button>
      {open && (
        <div className="border-t border-border">
          {reminders.map((n) => (
            <ReminderRow key={n.id} n={n} today={today} onDone={() => finish(n)} onRemove={() => forget(n)} />
          ))}
          <div className="flex flex-wrap items-center gap-2 bg-subtle/50 px-4 py-2.5 sm:px-5">
            <input
              value={title}
              onChange={(e) => {
                setTitle(e.target.value)
                setError(null)
              }}
              onKeyDown={(e) => e.key === 'Enter' && add()}
              placeholder="New reminder"
              aria-label="New reminder"
              maxLength={80}
              className="input-base h-10 min-h-0 min-w-0 flex-1 py-0 text-[13.5px] max-sm:w-full max-sm:flex-none"
            />
            <DatePicker value={due} onChange={setDue} min={today} label="Date" display={dayText(due)} className="w-[124px] max-sm:flex-1" buttonClassName="h-10 min-h-0 w-full justify-center py-0 text-[13px]" />
            <Select value={repeats} onChange={setRepeats} options={REPEATS} label="Repeats" className="w-[136px] max-sm:flex-1" buttonClassName="h-10 min-h-0 py-0 text-[13px]" />
            <button type="button" onClick={add} disabled={pending} className="h-10 rounded-lg bg-chart-1 px-4 text-[13px] font-semibold text-background disabled:opacity-60">
              Add
            </button>
            {error && (
              <p role="alert" className="w-full text-[12.5px] font-medium text-fail">
                {error}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function ReminderRow({ n, today, onDone, onRemove }: { n: Reminder; today: string; onDone: () => void; onRemove: () => void }) {
  const late = n.due < today
  return (
    <div className="flex items-center gap-2 px-3 py-2.5 sm:px-4">
      <button type="button" role="checkbox" aria-checked={false} aria-label={`Mark “${n.title}” done`} onClick={onDone} className="group flex h-10 w-10 shrink-0 items-center justify-center">
        <Tick on={false} />
      </button>
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-semibold text-text-primary">{n.title}</p>
        <p className="text-[12px] text-text-secondary">{REPEATS.find((x) => x.value === n.repeats)!.label}</p>
      </div>
      <span className={cn('shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold', late ? 'bg-fail-muted text-fail' : 'bg-subtle text-text-secondary')}>{late ? 'Overdue' : dayText(n.due)}</span>
      <button type="button" aria-label={`Remove “${n.title}”`} onClick={onRemove} className={X}>
        ×
      </button>
    </div>
  )
}
