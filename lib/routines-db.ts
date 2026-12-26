import 'server-only'
import { createClient } from '@/lib/supabase/server'
import { assertRead, isMissingSchema } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import type { Access } from '@/lib/auth'
import { getAlaanHalves } from '@/lib/alaan'
import { ALAAN_FROM, halfKey, type AlaanPerson } from '@/lib/alaan-types'
import { getSpendHalves } from '@/lib/marketing'
import type { AdChannel } from '@/lib/marketing-types'
import { SPEND_FROM, dueDay, type HalfLine } from '@/lib/marketing-halves'
import type { MissingSpend } from '@/lib/home-types'
import {
  DEFAULTS,
  defOf,
  firstRound,
  halfOf,
  roundOf,
  settle,
  stepDone,
  tickStep,
  type Reminder,
  type Repeats,
  type Routine,
  type RoutineKind,
  type Step,
  type StepDef,
} from '@/lib/routines'

/**
 * The routines on the database (057). Everyone reads and writes only their own
 * lists (RLS). The rules live in lib/routines.ts; this module loads the lists,
 * starts them the first time someone opens theirs, and ticks the steps the app
 * can see are done: spend that is already entered, by whoever entered it.
 */

export const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

interface StepRow {
  id: string
  key: string | null
  heading: string
  title: string
  sort: number
  done_for: string | null
  kept_open: string | null
  due_on: string | null
  due_for: string | null
}
interface RoutineRow {
  id: string
  kind: RoutineKind
  due: string
  prev_due: string | null
  steps: StepRow[]
}
const STEP = 'id, key, heading, title, sort, done_for, kept_open, due_on, due_for'
const COLS = `id, kind, due, prev_due, steps:routine_steps(${STEP})`

export const toStep = (s: StepRow): Step => ({ id: s.id, key: s.key, heading: s.heading, title: s.title, doneFor: s.done_for, keptOpen: s.kept_open, dueOn: s.due_on, dueFor: s.due_for })
const toRoutine = (r: RoutineRow): Routine => ({
  id: r.id,
  kind: r.kind,
  due: r.due,
  prevDue: r.prev_due,
  steps: [...r.steps].sort((a, b) => a.sort - b.sort).map(toStep),
})

/** The figures behind a half month's spend steps: what is in, and who still needs typing. */
export interface HalfFigures {
  ads: Record<AdChannel, number | null>
  adsIn: boolean
  people: AlaanPerson[]
  fuelIn: boolean
  extrasIn: boolean
}
export interface RoutineData {
  today: string
  role: Access
  routines: Routine[]
  reminders: Reminder[]
  /** By step: who entered its spend. */
  enteredBy: Record<string, string>
  /** By lib/alaan-types halfKey. */
  halves: Record<string, HalfFigures>
  /** The tables are there (057 applied). */
  ready: boolean
  /** When it was read (ms): the browser keeps its newer copy on the way back. */
  at: number
}

export async function readRoutine(id: string): Promise<Routine | null> {
  const supabase = await createClient()
  const { data } = await supabase.from('routines').select(COLS).eq('id', id).maybeSingle()
  return data ? toRoutine(data as unknown as RoutineRow) : null
}

/** Saves what changed. False: it failed, or the list had already moved on. */
export async function saveRoutine(before: Routine, after: Routine): Promise<boolean> {
  if (IS_DEMO) return true
  const supabase = await createClient()
  const round = async () => {
    if (before.due === after.due && before.prevDue === after.prevDue) return true
    const { data, error } = await supabase.from('routines').update({ due: after.due, prev_due: after.prevDue }).eq('id', after.id).eq('due', before.due).select('id')
    return !error && !!data?.length
  }
  const steps = async () => {
    const was = new Map(before.steps.map((s) => [s.id, s]))
    const now = new Set(after.steps.map((s) => s.id))
    const gone = before.steps.filter((s) => !now.has(s.id)).map((s) => s.id)
    const changed = after.steps.filter((s) => was.has(s.id) && was.get(s.id) !== s)
    const results = await Promise.all([
      ...changed.map((s) =>
        supabase
          .from('routine_steps')
          .update({ done_for: s.doneFor, done_at: s.doneFor ? new Date().toISOString() : null, kept_open: s.keptOpen, due_on: s.dueOn, due_for: s.dueFor })
          .eq('id', s.id),
      ),
      ...(gone.length ? [supabase.from('routine_steps').delete().in('id', gone)] : []),
    ])
    return results.every((r) => !r.error)
  }
  // Going back a round first, or its steps would be looked for in the wrong one.
  return after.due < before.due ? (await round()) && (await steps()) : (await steps()) && (await round())
}

/** Starts the lists this person doesn't have yet, from their next date on. */
async function start(userId: string, role: Access, kinds: RoutineKind[], today: string): Promise<Routine[]> {
  const supabase = await createClient()
  const { data } = await supabase
    .from('routines')
    .upsert(
      kinds.map((kind) => ({ user_id: userId, role, kind, due: firstRound(kind, today) })),
      { onConflict: 'user_id,role,kind', ignoreDuplicates: true },
    )
    .select('id, kind, due, prev_due')
  const made = (data as Omit<RoutineRow, 'steps'>[] | null) ?? []
  if (!made.length) return []
  const rows = made.flatMap((r) => DEFAULTS[role][r.kind]!.map((d, i) => ({ routine_id: r.id, key: d.key, heading: d.heading, title: d.title, sort: i })))
  const { data: steps, error } = await supabase.from('routine_steps').insert(rows).select(`routine_id, ${STEP}`)
  if (error) {
    console.error('[routines] start', error.message)
    // An empty list would never fill itself: take it back, the next visit tries again.
    await supabase.from('routines').delete().in('id', made.map((r) => r.id))
    return []
  }
  const own = (steps as unknown as (StepRow & { routine_id: string })[]) ?? []
  return made.map((r) => toRoutine({ ...r, steps: own.filter((s) => s.routine_id === r.id) }))
}

/** Preview mode: the lists as they start, not saved. */
const demoLists = (role: Access, today: string): Routine[] =>
  Object.entries(DEFAULTS[role]).map(([kind, defs]) => ({
    id: kind,
    kind: kind as RoutineKind,
    due: firstRound(kind as RoutineKind, today),
    prevDue: null,
    steps: defs!.map((d) => ({ id: d.key, key: d.key, heading: d.heading, title: d.title, doneFor: null, keptOpen: null, dueOn: null, dueFor: null })),
  }))

const isSpend = (d: StepDef) => d.kind === 'ads' || d.kind === 'alaan'

/** Someone's lists and reminders. */
export async function getRoutines(session: { id: string; access: Access }): Promise<RoutineData> {
  const { id: me, access: role } = session
  const today = dubaiToday()
  const at = Date.now()
  let routines: Routine[]
  let reminders: Reminder[] = []
  if (IS_DEMO) routines = demoLists(role, today)
  else {
    const supabase = await createClient()
    const [lists, notes] = await Promise.all([
      supabase.from('routines').select(COLS).eq('user_id', me).eq('role', role),
      supabase.from('routine_reminders').select('id, title, due, repeats, month_day').eq('user_id', me).is('done_at', null).order('due').order('created_at').limit(200),
    ])
    if (lists.error && isMissingSchema(lists.error)) return { today, role, routines: [], reminders: [], enteredBy: {}, halves: (await spendFigures(role, [], today)).halves, ready: false, at }
    assertRead('Routines', lists.error)
    assertRead('Reminders', notes.error)
    routines = (lists.data as unknown as RoutineRow[]).map(toRoutine)
    reminders = ((notes.data as { id: string; title: string; due: string; repeats: Repeats; month_day: number | null }[]) ?? []).map((n) => ({ id: n.id, title: n.title, due: n.due, repeats: n.repeats, monthDay: n.month_day }))
    const missing = (Object.keys(DEFAULTS[role]) as RoutineKind[]).filter((k) => !routines.some((r) => r.kind === k))
    if (missing.length) routines = [...routines, ...(await start(me, role, missing, today))]
  }

  const { halves, whoEntered } = await spendFigures(role, routines, today)
  const enteredBy: Record<string, string> = {}
  routines = await Promise.all(
    routines.map(async (r) => {
      let next = settle(r, today)
      const round = roundOf(next, today)
      const half = halfOf(next.kind, round)
      const f = half && halves[halfKey(half.ym, half.line)]
      if (half && f) {
        for (const s of next.steps) {
          const d = defOf(role, s)
          if (!isSpend(d)) continue
          const part = d.kind === 'ads' ? 'ads' : d.part!
          if (!(part === 'ads' ? f.adsIn : part === 'fuel' ? f.fuelIn : f.extrasIn)) continue
          // Un-ticked by hand for this round: it stays a normal step.
          if (s.keptOpen === round) continue
          const by = whoEntered(half.ym, half.line, part)
          if (by) enteredBy[s.id] = by.name
          if (roundOf(next, today) === round && !stepDone(s, round)) next = tickStep(next, s.id, true, today)
        }
      }
      if (next !== r && !(await saveRoutine(r, next))) return r
      return next
    }),
  )
  return { today, role, routines, reminders, enteredBy, halves, ready: true, at }
}

type Part = 'ads' | 'fuel' | 'extras'

/** The spend of every half on someone's lists (and, for the CEO, every half still missing), and who typed it. */
async function spendFigures(role: Access, routines: Routine[], today: string) {
  const none = { halves: {} as Record<string, HalfFigures>, whoEntered: (() => null) as (ym: string, line: HalfLine, part: Part) => { id: string; name: string } | null }
  if (role === 'inspector') return none
  const wanted = new Map<string, { ym: string; line: HalfLine }>()
  for (const r of routines) {
    const h = halfOf(r.kind, roundOf(r, today))
    if (h) wanted.set(halfKey(h.ym, h.line), h)
  }
  if (role === 'ceo') for (const m of await getMissingSpend()) wanted.set(halfKey(m.ym, m.line), m)
  if (!wanted.size) return none
  const months = [...new Set([...wanted.values()].map((h) => h.ym))].sort()
  const [ads, alaan, typed] = await Promise.all([getSpendHalves(), getAlaanHalves(months[0], months.at(-1)!), typedBy(months)])
  const halves: Record<string, HalfFigures> = {}
  for (const [key, { ym, line }] of wanted) {
    const a = ads.find((x) => x.ym === ym && x.line === line)
    const l = alaan.find((x) => x.ym === ym && x.line === line)
    // Not started yet: nothing to type, nothing in.
    if (!a && !l) continue
    halves[key] = {
      ads: { google: a?.amounts.google.amount ?? null, tiktok: a?.amounts.tiktok.amount ?? null, meta: a?.amounts.meta.amount ?? null },
      // Only once the half is over: a figure typed early (or none owed so far) isn't its total.
      adsIn: !!a?.sent && a.due <= today,
      people: l?.people ?? [],
      fuelIn: !!l?.fuelIn && dueDay(ym, line) <= today,
      extrasIn: !!l?.extrasIn && dueDay(ym, line) <= today,
    }
  }
  return { halves, whoEntered: (ym: string, line: HalfLine, part: Part) => typed.get(`${halfKey(ym, line)}|${part}`) ?? null }
}

/** Who typed each half's ad spend, fuel, and Salik & parking last. */
async function typedBy(months: string[]): Promise<Map<string, { id: string; name: string }>> {
  if (IS_DEMO) return new Map()
  const supabase = await createClient()
  const days = months.map((m) => `${m}-01`)
  const [ads, alaan] = await Promise.all([
    supabase.from('marketing_period_spend').select('month, line, entered_by, entered_at').in('month', days).neq('line', 'agency_fee'),
    supabase.from('alaan_half_spend').select('month, half, fuel_aed, salik_aed, parking_aed, entered_by, entered_at').in('month', days),
  ])
  // Only the "Entered by" line needs these: a failure leaves it out.
  if (ads.error && !isMissingSchema(ads.error)) console.error('[routines] ad spend', ads.error.message)
  if (alaan.error && !isMissingSchema(alaan.error)) console.error('[routines] Alaan', alaan.error.message)
  const last = new Map<string, { by: string; at: string }>()
  const put = (key: string, by: string | null, on: string) => by && (last.get(key)?.at ?? '') < on && last.set(key, { by, at: on })
  for (const r of (ads.data as { month: string; line: HalfLine; entered_by: string | null; entered_at: string }[] | null) ?? []) put(`${halfKey(r.month.slice(0, 7), r.line)}|ads`, r.entered_by, r.entered_at)
  for (const r of (alaan.data as { month: string; half: 1 | 2; fuel_aed: number | null; salik_aed: number | null; parking_aed: number | null; entered_by: string | null; entered_at: string }[] | null) ?? []) {
    const key = halfKey(r.month.slice(0, 7), r.half === 1 ? 'ads_1' : 'ads_2')
    if (r.fuel_aed !== null) put(`${key}|fuel`, r.entered_by, r.entered_at)
    if (r.salik_aed !== null || r.parking_aed !== null) put(`${key}|extras`, r.entered_by, r.entered_at)
  }
  const ids = [...new Set([...last.values()].map((v) => v.by))]
  if (!ids.length) return new Map()
  const { data } = await supabase.from('inspector_profiles').select('id, full_name').in('id', ids)
  const names = new Map(((data as { id: string; full_name: string }[] | null) ?? []).map((p) => [p.id, p.full_name.trim().split(/\s+/)[0]]))
  return new Map([...last].flatMap(([key, v]) => (names.has(v.by) ? [[key, { id: v.by, name: names.get(v.by)! }] as const] : [])))
}

/** The halves that are over with ad spend or Alaan spend still to enter, oldest first. */
export async function getMissingSpend(): Promise<MissingSpend[]> {
  const today = dubaiToday()
  const [ads, alaan] = await Promise.all([getSpendHalves(), getAlaanHalves(ALAAN_FROM < SPEND_FROM ? ALAAN_FROM : SPEND_FROM, today.slice(0, 7))])
  const out = new Map<string, MissingSpend>()
  const at = (ym: string, line: HalfLine) => {
    const key = halfKey(ym, line)
    if (!out.has(key)) out.set(key, { ym, line, ads: false, alaan: false })
    return out.get(key)!
  }
  for (const h of ads) if (!h.sent && !h.locked && h.due <= today) at(h.ym, h.line).ads = true
  for (const h of alaan) if (h.byHalf && !h.recorded && dueDay(h.ym, h.line) <= today) at(h.ym, h.line).alaan = true
  return [...out.values()].sort((a, b) => halfKey(a.ym, a.line).localeCompare(halfKey(b.ym, b.line)))
}

/** Finalizing a cash month ticks the CEO's month-end "Reconcile cash"; reopening it un-ticks it. Best effort. */
export async function syncCashStep(userId: string, month: string, finalized: boolean): Promise<void> {
  if (IS_DEMO) return
  try {
    const today = dubaiToday()
    const supabase = await createClient()
    const { data } = await supabase.from('routines').select(COLS).eq('user_id', userId).eq('role', 'ceo').eq('kind', 'end').maybeSingle()
    if (!data) return
    const r = toRoutine(data as unknown as RoutineRow)
    const round = roundOf(r, today)
    const s = r.steps.find((x) => x.key === 'end-cash')
    if (!s || halfOf('end', round)?.ym !== month || stepDone(s, round) === finalized) return
    await saveRoutine(r, tickStep(r, s.id, finalized, today))
  } catch (e) {
    console.error('[routines] cash step', e instanceof Error ? e.message : e)
  }
}
