/**
 * Two-stage cash custody (client mockup v456, v329–v341): the pure rules, shared
 * by the server reads, the demo store, the server actions and the handover
 * dialog's preview. Client-safe: no server imports.
 *
 * A LOT is one booking's cash taken on site (a cash job's price, or a deposit
 * booking's balance paid in cash). Custody of a lot moves in two stages:
 *   stage 1 (weekly)    — an inspector hands cash to the manager (Khalid);
 *   stage 2 (month-end) — the manager hands everything he holds to the CEO.
 * A lot can be split: a partial handover leaves the rest with the sender, so
 * each lot has an amount per holder. Who holds what is never stored; it is
 * replayed from the collection plus every handover line (cash_transfer_items):
 *
 *   held(p) = (p collected it ? collected : 0)
 *           + Σ received on stage-1 lines TO p
 *           − Σ sent on lines FROM p
 *
 * A shortfall (sent − received) leaves custody for good and stays on the lot's
 * audit trail. Stage-2 received money is with the CEO: reconciled.
 *
 * Money is handled in whole fils (cents) so splits always add up exactly.
 * supabase/migrations/035_cash_custody.sql runs the same rules server-side.
 */

export type Stage = 1 | 2

/** AED → fils. */
export const toCents = (aed: number) => Math.round(aed * 100)
/** fils → AED. */
export const fromCents = (cents: number) => cents / 100

/** One handover line touching a lot. */
export interface CustodyMove {
  stage: Stage
  fromId: string | null
  toId: string | null
  /** Dubai calendar day of the handover (YYYY-MM-DD). */
  date: string
  /** Order key for moves on the same day (created_at). */
  at?: string
  sent: number
  received: number
}

export interface LotHolding {
  personId: string
  /** AED this person holds of the lot. */
  amount: number
  /** Earliest day the cash they hold now came to them: drives the due date. */
  since: string
  /** Latest day cash of this lot came to them: a handover can't be dated before it. */
  availableFrom: string
}

const byWhen = (a: CustodyMove, b: CustodyMove) => a.date.localeCompare(b.date) || (a.at ?? '').localeCompare(b.at ?? '')

/** Who holds how much of one lot after `moves`. Holders with nothing left are dropped. */
export function lotHoldings(collectorId: string | null, collected: number, collectedDay: string, moves: CustodyMove[]): LotHolding[] {
  const book = new Map<string, { cents: number; since: string; latest: string }>()
  const of = (id: string) => {
    let h = book.get(id)
    if (!h) book.set(id, (h = { cents: 0, since: '', latest: '' }))
    return h
  }
  if (collectorId) {
    const h = of(collectorId)
    h.cents += toCents(collected)
    h.since = collectedDay
    h.latest = collectedDay
  }
  for (const m of [...moves].sort(byWhen)) {
    if (m.fromId) of(m.fromId).cents -= toCents(m.sent)
    const got = toCents(m.received)
    if (m.stage === 1 && m.toId && got > 0) {
      const h = of(m.toId)
      // Cash arriving after they had handed everything on starts a new "since".
      if (h.cents <= 0 || !h.since) h.since = m.date
      if (m.date > h.latest) h.latest = m.date
      h.cents += got
    }
  }
  return [...book.entries()]
    .filter(([, h]) => h.cents > 0)
    .map(([personId, h]) => ({ personId, amount: fromCents(h.cents), since: h.since, availableFrom: h.latest || h.since }))
}

/** AED still in custody (anyone holding it) — 0 means the lot is closed. */
export function lotOutstanding(collected: number, moves: CustodyMove[]): number {
  let c = toCents(collected)
  for (const m of moves) c -= m.stage === 1 ? toCents(m.sent) - toCents(m.received) : toCents(m.sent)
  return fromCents(Math.max(0, c))
}

/** A lot as the allocation sees it: what the sender holds of it, oldest collection first. */
export interface HeldLot {
  id: string
  held: number
  availableFrom: string
}

/**
 * Split one handover across the sender's lots: lots are taken oldest
 * collection first (the caller passes them in that order), and the received
 * amount is spread proportionally to what was handed over from each, so a
 * shortfall lands on every lot in the handover, not on one. Running totals in
 * fils with floor — the lines always add up to exactly `sent` and `received`.
 * Lines that would hand over nothing are skipped.
 */
export function planTransfer(lots: HeldLot[], sent: number, received: number): { id: string; sent: number; received: number }[] {
  const s = toCents(sent)
  const r = Math.min(toCents(received), s)
  if (s <= 0 || r < 0) return []
  let remaining = s
  let processed = 0
  let allocated = 0
  const out: { id: string; sent: number; received: number }[] = []
  for (const l of lots) {
    if (remaining <= 0) break
    const take = Math.min(remaining, toCents(l.held))
    if (take <= 0) continue
    processed += take
    const share = Math.floor((processed * r) / s) - allocated
    allocated += share
    remaining -= take
    out.push({ id: l.id, sent: fromCents(take), received: fromCents(share) })
  }
  return out
}

/** AED a sender held on `day` (lots that had reached them by then). */
export const heldOn = (lots: HeldLot[], day: string) => fromCents(lots.filter((l) => l.availableFrom <= day).reduce((a, l) => a + toCents(l.held), 0))

/** Largest AED a handover accepts; keeps the fils maths well inside safe integers. */
export const MAX_CASH_AED = 500_000

// ── Day labels (client-safe; lib/cash re-exports them) ────────────────────────

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
// Spelled out by hand: ICU's en-GB short month for September is "Sept".
export const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 0 = Sunday … 6 = Saturday, for a YYYY-MM-DD. */
export const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay()
/** "Mon 12 Oct" */
export const dayLabel = (day: string) => `${DAY_SHORT[weekdayOf(day)]} ${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1]}`
