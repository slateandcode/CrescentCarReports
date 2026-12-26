'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  dateStep,
  dayText,
  defOf,
  dropStep,
  isFinished,
  nextReminder,
  roundOf,
  stepDone,
  tickStep,
  type Reminder,
  type Repeats,
  type Routine,
  type RoutineResult,
  type RoutineKind,
  type Step,
  ROUTINES,
} from '@/lib/routines'
import type { RoutineData } from '@/lib/routines-db'
import type { MissingSpend, OwedInvoice } from '@/lib/home-types'
import { owedNow, paidNow } from '@/lib/home-types'
import { allSaved, saveRoutineOp } from '@/lib/routines-client'
import type { SpendEntry } from '@/app/(app)/dashboard/routine-actions'
import { SpendDialog, type SpendAsk } from './SpendDialog'
import { OwedDialog } from './OwedDialog'

/**
 * One person's routines and reminders, shared by everything on the page that
 * shows them (the red banner, the lists, the pop-ups). A tick shows at once with
 * the rules of lib/routines.ts and is saved behind it; if saving fails, the list
 * goes back to what is saved and the message says so.
 */

interface Lists {
  routines: Routine[]
  reminders: Reminder[]
}
interface Api extends Lists {
  data: RoutineData
  today: string
  invoices: OwedInvoice[]
  flash: (message: string) => void
  /** Opens a list and scrolls to it. */
  goTo: (kind: RoutineKind) => void
  closed: ReadonlySet<string>
  toggle: (id: string) => void
  tick: (r: Routine, s: Step) => void
  setDate: (r: Routine, s: Step, day: string) => void
  drop: (r: Routine, s: Step) => void
  add: (r: Routine, heading: string, title: string) => Promise<string | null>
  remind: (title: string, due: string, repeats: Repeats) => Promise<string | null>
  finish: (n: Reminder) => void
  forget: (n: Reminder) => void
  askSpend: (r: Routine, s: Step) => void
  enterMissing: (m: MissingSpend) => void
  showOwed: (account: OwedInvoice['account'] | null) => void
}

// One array for every render: a new one each time would look like newer figures.
const NONE: OwedInvoice[] = []
const Ctx = createContext<Api | null>(null)
export const useRoutines = () => {
  const v = useContext(Ctx)
  if (!v) throw new Error('useRoutines outside RoutinesProvider')
  return v
}

/** The browser's back button brings back the page as it was loaded: keep the ticks made since. */
let kept: (Lists & { at: number; who: string }) | null = null

export function RoutinesProvider({ data, who, invoices = NONE, children }: { data: RoutineData; who: string; invoices?: OwedInvoice[]; children: React.ReactNode }) {
  const router = useRouter()
  const key = `${who}|${data.role}`
  const [seen, setSeen] = useState(data)
  const [lists, setLists] = useState<Lists>(() => (kept && kept.who === key && kept.at >= data.at ? kept : data))
  const [owed, setOwed] = useState(invoices)
  const [seenOwed, setSeenOwed] = useState(invoices)
  // Newer figures from the server (a refresh) replace the browser's copy.
  if (seen !== data) {
    setSeen(data)
    setLists(data)
  }
  if (seenOwed !== invoices) {
    setSeenOwed(invoices)
    setOwed(invoices)
  }
  const { today, role } = data

  // What the next change starts from, without waiting for a render.
  const live = useRef(lists)
  useEffect(() => {
    live.current = lists
    kept = { ...lists, at: data.at, who: key }
  }, [lists, data.at, key])
  const put = useCallback((change: (l: Lists) => Lists) => {
    live.current = change(live.current)
    setLists(live.current)
  }, [])
  const swap = useCallback((id: string, to: Routine) => put((l) => ({ ...l, routines: l.routines.map((r) => (r.id === id ? to : r)) })), [put])

  const [toast, setToast] = useState<{ id: number; text: string } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flash = useCallback((text: string) => {
    if (timer.current) clearTimeout(timer.current)
    setToast((t) => ({ id: (t?.id ?? 0) + 1, text }))
    timer.current = setTimeout(() => setToast(null), 2600)
  }, [])
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])

  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())
  const [spend, setSpend] = useState<SpendAsk | null>(null)
  const [owedOf, setOwedOf] = useState<{ account: OwedInvoice['account'] | null } | null>(null)

  const api = useMemo<Api>(() => {
    const name = (r: Routine) => ROUTINES[r.kind].name
    /** Show `next` now, save it, and go back to what is saved if that fails. */
    const save = (before: Routine, next: Routine, send: (round: string) => Promise<RoutineResult>) => {
      swap(before.id, next)
      if (!isFinished(before, today) && isFinished(next, today)) flash(`${name(next)} done · next ${dayText(next.due)}`)
      void send(roundOf(before, today)).then((r) => {
        if (r.ok) return
        swap(before.id, r.routine ?? before)
        flash(r.error ?? 'Could not save.')
      })
    }
    const fresh = (r: Routine) => live.current.routines.find((x) => x.id === r.id) ?? r

    const askSpend = (r: Routine, s: Step) => {
      const d = defOf(role, s)
      setSpend({ kind: r.kind, round: roundOf(r, today), parts: d.kind === 'ads' ? ['ads'] : [d.part!], title: s.title, step: { routineId: r.id, round: roundOf(r, today), stepId: s.id } })
    }
    const goTo = (kind: RoutineKind) => {
      const r = live.current.routines.find((x) => x.kind === kind)
      if (!r) return
      setClosed((c) => new Set([...c].filter((id) => id !== r.id)))
      setTimeout(() => document.querySelector(`[data-routine="${kind}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
    }
    return {
      ...lists,
      data,
      today,
      invoices: owed,
      flash,
      goTo,
      closed,
      toggle: (id) => setClosed((c) => (c.has(id) ? new Set([...c].filter((x) => x !== id)) : new Set([...c, id]))),
      tick: (row, s) => {
        const r = fresh(row)
        const done = stepDone(s, roundOf(r, today))
        const kind = defOf(role, s).kind
        // Spend is done by typing it.
        if (!done && (kind === 'ads' || kind === 'alaan')) return askSpend(r, s)
        save(r, tickStep(r, s.id, !done, today), (round) => saveRoutineOp('done', r.id, round, s.id, !done))
      },
      setDate: (row, s, day) => {
        const r = fresh(row)
        save(r, dateStep(r, s.id, day, today), (round) => saveRoutineOp('date', r.id, round, s.id, day))
      },
      drop: (row, s) => {
        const r = fresh(row)
        save(r, dropStep(r, s.id, today), (round) => saveRoutineOp('remove', r.id, round, s.id))
      },
      add: async (row, heading, title) => {
        const res = await saveRoutineOp('add', row.id, heading, title)
        if (!res.ok) return res.error
        const r = fresh(row)
        swap(r.id, { ...r, steps: [...r.steps, res.step] })
        return null
      },
      remind: async (title, due, repeats) => {
        const res = await saveRoutineOp('remind', { title, due, repeats })
        if (!res.ok) return res.error
        put((l) => ({ ...l, reminders: [...l.reminders, res.reminder].sort((a, b) => a.due.localeCompare(b.due)) }))
        return null
      },
      finish: (n) => {
        const next = nextReminder(n, today)
        put((l) => ({ ...l, reminders: l.reminders.flatMap((x) => (x.id !== n.id ? [x] : next ? [{ ...x, due: next }] : [])).sort((a, b) => a.due.localeCompare(b.due)) }))
        flash(next ? `Done · next ${dayText(next)}` : 'Reminder done')
        void saveRoutineOp('reminderDone', n.id, n.due).then((r) => {
          if (r.ok) return
          put((l) => ({ ...l, reminders: [...l.reminders.filter((x) => x.id !== n.id), n].sort((a, b) => a.due.localeCompare(b.due)) }))
          flash(r.error ?? 'Could not save.')
        })
      },
      forget: (n) => {
        put((l) => ({ ...l, reminders: l.reminders.filter((x) => x.id !== n.id) }))
        void saveRoutineOp('reminderRemove', n.id).then((r) => {
          if (r.ok) return
          put((l) => ({ ...l, reminders: [...l.reminders, n].sort((a, b) => a.due.localeCompare(b.due)) }))
          flash(r.error ?? 'Could not save.')
        })
      },
      askSpend,
      enterMissing: (m) => {
        const kind = m.line === 'ads_1' ? 'mid' : 'end'
        const r = live.current.routines.find((x) => x.kind === kind)
        // Its list has moved on (or began later): type it straight away instead.
        const here = r && !isFinished(r, today) && sameHalf(kind, roundOf(r, today), m)
        if (here) return goTo(kind)
        setSpend({ ym: m.ym, line: m.line, parts: [...(m.ads ? (['ads'] as const) : []), ...(m.alaan ? (['fuel', 'extras'] as const) : [])], title: 'Enter spend' })
      },
      showOwed: (account) => setOwedOf({ account }),
    }
  }, [lists, data, owed, today, role, closed, flash, put, swap])

  /**
   * After a payment comes in: a client with nothing else due has its step ticked,
   * in the lists already due, or else in the next one (a later list is for an
   * invoice still to come).
   */
  const received = (id: string, paidOn: string) => {
    const next = owed.map((i) => (i.id === id ? { ...i, paidOn } : i))
    setOwed(next)
    const lists = live.current.routines.filter((r) => !isFinished(r, today) && r.steps.some((s) => defOf(role, s).kind === 'owed')).sort((a, b) => a.due.localeCompare(b.due))
    const due = lists.filter((r) => r.due <= today)
    for (const r of due.length ? due : lists.slice(0, 1)) {
      for (const s of r.steps) {
        const d = defOf(role, s)
        const cur = live.current.routines.find((x) => x.id === r.id)!
        if (d.kind !== 'owed' || stepDone(s, roundOf(cur, today)) || owedNow(next, d.client!, today).length || !paidNow(next, d.client!, today)) continue
        const round = roundOf(cur, today)
        const after = tickStep(cur, s.id, true, today)
        swap(cur.id, after)
        void saveRoutineOp('done', cur.id, round, s.id, true)
        if (isFinished(after, today)) setTimeout(() => flash(`${ROUTINES[after.kind].name} done · next ${dayText(after.due)}`), 0)
      }
    }
    void allSaved().then(() => router.refresh())
  }

  return (
    <Ctx.Provider value={api}>
      {children}
      {spend && (
        <SpendDialog
          ask={spend}
          data={data}
          onClose={() => setSpend(null)}
          onSaved={(entry: SpendEntry) => {
            setSpend(null)
            const at = entry.step
            const r = at && live.current.routines.find((x) => x.id === at.routineId)
            if (r && at && roundOf(r, today) === at.round) {
              const after = tickStep(r, at.stepId, true, today)
              swap(r.id, after)
              flash(isFinished(after, today) ? `${ROUTINES[r.kind].name} done · next ${dayText(after.due)}` : 'Saved')
            } else flash('Saved')
            // Profit and the cost figures can be worked out again.
            void allSaved().then(() => router.refresh())
          }}
        />
      )}
      {owedOf && (
        <OwedDialog
          invoices={owed}
          account={owedOf.account}
          today={today}
          onClose={() => setOwedOf(null)}
          onReceived={received}
          onChased={(id) => setOwed((l) => l.map((i) => (i.id === id ? { ...i, chased: i.chased.includes(today) ? i.chased : [...i.chased, today], nextOn: new Date(Date.parse(`${today}T12:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10) } : i)))}
          flash={flash}
        />
      )}
      {toast && (
        <div key={toast.id} role="status" className="pointer-events-none fixed inset-x-0 bottom-24 z-[80] flex animate-fade-in justify-center px-4">
          <p className="rounded-xl border border-border bg-card px-4 py-2.5 text-[13px] font-medium text-text-primary shadow-lg">{toast.text}</p>
        </div>
      )}
    </Ctx.Provider>
  )
}

function sameHalf(kind: 'mid' | 'end', round: string, m: MissingSpend): boolean {
  if (kind === 'mid') return round.slice(0, 7) === m.ym
  const [y, mo] = m.ym.split('-').map(Number)
  return round.slice(0, 7) === (mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`)
}
