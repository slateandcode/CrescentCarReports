import { createClient } from '@/lib/supabase/server'
import { isMissingSchema } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { timeLabel } from '@/lib/booking-types'
import { OVERDUE_DAYS, daysSince, shortDay, type BookJob, type CashBook } from '@/lib/cash'

/**
 * Cash handovers between team members (client brief, 22 Dec 2026; migration 059).
 *
 * Who holds a job's cash: the receiver of its last received handover, otherwise
 * the person who collected it. A handover still waiting leaves it with the
 * giver. The CEO marking one received records each job as received, so the cash
 * book (lib/cash.ts) keeps counting collected and received exactly as before:
 * this file only adds who has the cash now.
 */

/** A job whose cash is with somebody right now. */
export interface HeldJob extends BookJob {
  holderId: string
  /** Who gave it to the holder; null = they collected it themselves. */
  from: { id: string; name: string } | null
  /** "Handed to Khalid · waiting for Khalid" / "With Khalid"; null when it never moved. */
  trail: string | null
  waiting: boolean
  /** "18 Dec · 6:30 PM" */
  when: string
  /** Dubai day the cash was taken: a receipt can't be dated before it. */
  collectedDay: string
}

export interface PassJob {
  id: string
  customer: string
  car: string
  when: string
  amount: number
  /** "Abdullah → Khalid → Ronit (waiting)" */
  path: string
}

export interface CashPass {
  id: string
  fromId: string
  fromName: string
  toId: string
  toName: string
  toCeo: boolean
  /** "Thu 24 Dec" */
  day: string
  status: 'waiting' | 'received'
  amount: number
  jobs: PassJob[]
}

export interface CashHands {
  /** False until migration 059 is in: the page then has no handing over. */
  ready: boolean
  held: HeldJob[]
  /** Newest first. */
  passes: CashPass[]
  /** Who can be handed cash: the team first, then the CEO. */
  receivers: { id: string; name: string }[]
}

interface RawBook {
  passes: { id: string; from: string; to: string; status: 'waiting' | 'received'; day: string; at: string; received_at: string | null; items: { id: string; amount: number | string }[] }[]
  jobs: {
    id: string
    inspection_date: string
    slot_time: string | null
    customer_name: string | null
    car_make: string | null
    car_model: string | null
    car_year: string | null
    payment_method: string | null
    booking_status: string
    cash_collected_at: string | null
    collector_id: string
    amount: number | string
    owed: number | string
    holder_id: string
    path: string[]
  }[]
  people: { id: string; name: string; ceo: boolean; receives: boolean }[]
}

const EMPTY: RawBook = { passes: [], jobs: [], people: [] }
const round2 = (n: number) => Math.round(n * 100) / 100
const DUBAI_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' })
const whenOf = (date: string, time: string | null) => `${shortDay(date)}${time ? ` · ${timeLabel(time)}` : ''}`
const passDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '')

async function readBook(month: string | null): Promise<RawBook | null> {
  if (IS_DEMO) return null
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('cash_pass_book', { p_month: month })
  if (!error) return (data as RawBook | null) ?? EMPTY
  // Before migration 059 there are no handovers.
  if (isMissingSchema(error) || error.code === 'PGRST202' || error.code === '42883') return null
  throw new Error(`Cash handovers: ${error.message}`)
}

/** Holder of each job that was ever handed over (every month): Home's "who has it". */
export async function getPassedHolders(): Promise<Map<string, { id: string; name: string }>> {
  const raw = await readBook(null)
  const names = new Map((raw?.people ?? []).map((p) => [p.id, p.name]))
  return new Map((raw?.jobs ?? []).map((j) => [j.id, { id: j.holder_id, name: names.get(j.holder_id) ?? 'Unknown' }]))
}

/**
 * Who has the month's cash. `me` scopes it to one person (My cash: what they
 * hold and their own handovers); null = the whole team (the CEO, the admin).
 */
export async function getCashHands(book: CashBook, me: string | null, today: string): Promise<CashHands> {
  const raw = await readBook(book.month.month)
  const src = raw ?? EMPTY
  const people = new Map(src.people.map((p) => [p.id, p]))
  const nameOf = (id: string) => people.get(id)?.name ?? book.people.find((p) => p.id === id)?.name ?? 'Unknown'
  const jobs = new Map(src.jobs.map((j) => [j.id, j]))

  const pathOf = (id: string) => {
    const j = jobs.get(id)
    if (!j) return ''
    const last = src.passes.find((p) => p.items.some((i) => i.id === id))
    return [j.collector_id, ...j.path].map(nameOf).join(' → ') + (last?.status === 'waiting' ? ' (waiting)' : '')
  }
  const passes: CashPass[] = src.passes.map((p) => ({
    id: p.id,
    fromId: p.from,
    fromName: nameOf(p.from),
    toId: p.to,
    toName: nameOf(p.to),
    toCeo: Boolean(people.get(p.to)?.ceo),
    day: passDay(p.day),
    status: p.status,
    amount: round2(p.items.reduce((a, i) => a + Number(i.amount), 0)),
    jobs: p.items
      .map((i) => {
        const j = jobs.get(i.id)
        return { sort: `${j?.inspection_date} ${j?.slot_time ?? ''}`, id: i.id, customer: j?.customer_name || '–', car: j ? carOf(j) : '–', when: j ? whenOf(j.inspection_date, j.slot_time) : '', amount: Number(i.amount), path: pathOf(i.id) }
      })
      .sort((a, b) => a.sort.localeCompare(b.sort) || a.id.localeCompare(b.id))
      .map(({ sort: _sort, ...j }) => j),
  }))

  // Everyone's jobs from the book, plus (for one person) the jobs a colleague handed them.
  const all: BookJob[] = book.people.flatMap((p) => p.jobs)
  const known = new Set(all.map((j) => j.id))
  for (const j of src.jobs) {
    if (known.has(j.id) || !j.cash_collected_at) continue
    const amount = Number(j.amount)
    const owed = Number(j.owed)
    const ageDays = owed > 0 ? daysSince(j.cash_collected_at, today) : null
    all.push({
      id: j.id,
      date: j.inspection_date,
      slotTime: j.slot_time,
      customer: j.customer_name ?? '',
      car: carOf(j),
      personId: j.collector_id,
      amount,
      received: round2(amount - owed),
      short: 0,
      owed,
      status: owed <= 0 ? 'received' : owed < amount ? 'part' : 'owed',
      collectedAt: j.cash_collected_at,
      deposit: j.payment_method === 'deposit',
      cancelled: j.booking_status === 'cancelled',
      ageDays,
      overdue: ageDays !== null && ageDays > OVERDUE_DAYS,
    })
  }
  const held: HeldJob[] = all
    .filter((j) => j.collectedAt && j.owed > 0)
    .map((j) => {
      const holderId = jobs.get(j.id)?.holder_id ?? j.personId
      const mine = passes.filter((p) => p.jobs.some((x) => x.id === j.id))
      const waiting = mine.find((p) => p.status === 'waiting') ?? null
      const got = mine.find((p) => p.status === 'received' && p.toId === holderId) ?? null
      return {
        ...j,
        holderId,
        from: got ? { id: got.fromId, name: got.fromName } : null,
        trail: waiting ? `Handed to ${waiting.toName} · waiting for ${waiting.toName}` : got ? `With ${got.toName}` : null,
        waiting: Boolean(waiting),
        when: whenOf(j.date, j.slotTime),
        collectedDay: DUBAI_DAY.format(new Date(j.collectedAt!)),
      }
    })
    .filter((j) => !me || j.holderId === me)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.slotTime ?? '').localeCompare(b.slotTime ?? '') || a.id.localeCompare(b.id))

  return {
    ready: raw !== null,
    held,
    passes: me ? passes.filter((p) => p.fromId === me || p.toId === me) : passes,
    receivers: src.people.filter((p) => p.receives).sort((a, b) => Number(a.ceo) - Number(b.ceo)).map(({ id, name }) => ({ id, name })),
  }
}

function carOf(j: { car_make: string | null; car_model: string | null; car_year: string | null }) {
  return [j.car_make, j.car_model, j.car_year].filter(Boolean).join(' ')
}
