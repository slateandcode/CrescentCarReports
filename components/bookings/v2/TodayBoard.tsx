import { cn } from '@/lib/utils'
import type { BoardData } from '@/lib/bookings-data'
import { JOB_TYPE_LABELS, areaOf, jobTypeOf, minutesToHm, type Booking } from '@/lib/booking-types'
import { AwaitingCard, type AwaitingItem } from './AwaitingCard'
import { ReviewCard } from './ReviewCard'
import { CustomerUpdates } from './CustomerUpdates'
import { whenText } from './bits'
import { PaymentRules } from './LogicExplainers'
import { LOGIC_BTN } from './v591Styles'

/**
 * The action lanes of the Bookings page (v591): customer updates to send (when
 * there are any), Awaiting payment (Pending payment, First Paid Wins races and
 * times taken), and Dispatch review — paid jobs are assigned automatically, so
 * only the exceptions wait here. Assigned jobs live in the Team schedule below.
 * Each lane is one full-width panel of cards; a card's left rule carries its
 * state. An inspector (`manager` false) sees Awaiting payment only — copy the
 * link or cancel; updates, dispatch and the activity log are the manager's.
 */
export function TodayBoard({ board, params = {}, manager = true }: { board: BoardData; params?: Record<string, string | undefined>; manager?: boolean }) {
  const { today, serverNow } = board
  const line = (b: Booking) => `${JOB_TYPE_LABELS[jobTypeOf(b)]} · ${whenText(b.inspection_date, b.slot_time, today)} · ${areaOf(b)}`
  // "Choose who goes" keeps the page as it is (schedule day, inspector, list filters) and adds the panel.
  const assignHref = (id: string) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) if (v && k !== 'assign') p.set(k, v)
    p.set('assign', id)
    return `/bookings?${p}`
  }

  const awaiting: (AwaitingItem & { group: BoardData['awaiting'][number]['group'] })[] = board.awaiting.map(({ booking: b, state, holdName, takenBy, rivals, group, callsCustomer, alternatives, told }) => ({
    id: b.id,
    customer: b.customer_name,
    phone: b.customer_phone,
    total: b.total_price,
    deposit: b.payment_method === 'deposit' ? (b.deposit_aed ?? null) : null,
    method: b.payment_method ?? 'online',
    jobLabel: JOB_TYPE_LABELS[jobTypeOf(b)],
    area: areaOf(b),
    date: b.inspection_date,
    slot: b.slot_time,
    vehicle: [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' '),
    state,
    holdName,
    takenBy,
    rivals,
    group,
    callsCustomer,
    alternatives,
    told,
    linkSentAt: b.payment_link_sent_at ?? b.created_at,
  }))
  const card = (item: AwaitingItem) => <AwaitingCard key={item.id} item={item} today={today} serverNow={serverNow} manager={manager} />
  // Three panels: waiting to pay, races (each one block, its customers side by side), and times already taken.
  const waiting: React.ReactNode[] = []
  const raceBlocks: React.ReactNode[] = []
  const takenCards: React.ReactNode[] = []
  const seen = new Set<string>()
  for (const item of awaiting) {
    if (!item.group) {
      ;(item.state === 'taken' ? takenCards : waiting).push(card(item))
      continue
    }
    if (seen.has(item.group.key)) continue
    seen.add(item.group.key)
    const members = awaiting.filter((a) => a.group?.key === item.group!.key)
    raceBlocks.push(
      <div key={`fpw-${item.group.key}`} className="col-span-full overflow-hidden rounded-[14px] border border-chart-7/45 bg-chart-7/[0.04]">
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 pb-1.5 pt-2 text-[12px] text-text-secondary">
          <span className="text-[10.5px] font-black uppercase tracking-[0.06em] text-text-primary">First Paid Wins</span>
          <span>
            <span className="font-semibold text-text-primary tabular-nums">{whenText(item.date, minutesToHm(item.group.startMin), today)}</span> · {item.group.area} · {members.length} customers competing for the same capacity
          </span>
        </p>
        <div className="grid items-stretch gap-[7px] px-2 pb-2 md:grid-cols-2 xl:grid-cols-3">{members.map(card)}</div>
      </div>,
    )
  }

  const panel = (id: string, title: string, count: number, sub: string, cards: React.ReactNode[], action?: React.ReactNode, empty?: string) => (
    <section key={id} id={id} className="min-w-0 scroll-mt-32 overflow-hidden rounded-[13px] border border-border bg-card">
      <header className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] font-semibold text-text-primary">
            {title}
            <span className="ml-1.5 rounded-full bg-subtle px-1.5 text-[11px] font-semibold tabular-nums text-text-secondary">{count}</span>
          </h3>
          <p className="text-[11px] leading-snug text-[var(--bk-sum-label)]">{sub}</p>
        </div>
        {action}
      </header>
      {cards.length > 0 ? (
        <div className="grid items-stretch gap-[7px] p-2 md:grid-cols-2 xl:grid-cols-3">{cards}</div>
      ) : (
        empty && <p className="border-t border-[var(--bk-rule)] px-3 py-3 text-[12px] text-[var(--bk-faint)]">{empty}</p>
      )}
    </section>
  )
  const awaitingLane = (
    <div key="awaiting" className="space-y-3">
      {panel(
        'awaiting',
        'Pending payment',
        waiting.length,
        'Card, deposit and bank-transfer bookings stay Pending payment until funds are confirmed. Unpaid requests do not reserve capacity. Cash uses an explicit admin override and becomes confirmed immediately.',
        waiting,
        <PaymentRules className={LOGIC_BTN} />,
        'No payment links waiting.',
      )}
      {raceBlocks.length > 0 && panel('fpw', 'First Paid Wins', raceBlocks.length, 'Two customers want the same capacity. Neither owns the slot — the first successful payment gets it.', raceBlocks)}
      {/* The pay page offers them free times itself, so this says so. */}
      {takenCards.length > 0 && panel('taken', 'Time taken · offer another time', takenCards.length, 'Someone else paid first. Their payment page now says the time is taken and offers them other times.', takenCards)}
    </div>
  )
  const reviewLane = (
    <Lane
      key="dispatch"
      id="dispatch"
      title="Dispatch review"
      count={board.review.length}
      dot="bg-fail"
      urgent={board.review.length > 0}
      sub={`Paid jobs dispatch automatically${board.autoAssigned ? ` (${board.autoAssigned} just now)` : ''} — only ones nobody can take wait here.`}
      empty="Every paid job has an inspector."
    >
      {board.review.map(({ booking: b, reason }, i) => (
        <ReviewCard key={b.id} assignHref={assignHref(b.id)} item={{ id: b.id, position: i + 1, customer: b.customer_name, total: b.total_price, line: line(b), reason }} />
      ))}
    </Lane>
  )

  if (!manager) return awaitingLane
  // v591's page has only Awaiting payment here. The two exception queues appear only while there is
  // something to act on — a customer to tell, a paid job nobody can take — so a normal day is exactly v591.
  return (
    <div className="space-y-4">
      <CustomerUpdates notices={board.notices} serverNow={serverNow} />
      {board.review.length > 0 && reviewLane}
      {awaitingLane}
    </div>
  )
}

/**
 * One action lane: a header (title, count, one short line, its explainer link)
 * over a grid of cards — two or three a row on desktop, one on phones. An empty
 * lane collapses to its header, the empty message in place of the line.
 */
function Lane({
  id,
  title,
  count,
  dot,
  sub,
  empty,
  note = null,
  urgent = false,
  action,
  footer,
  children,
}: {
  id: string
  title: string
  count: number
  dot: string
  sub: string
  /** Shown instead of `sub` (and the grid) when the lane has nothing in it. */
  empty: string
  /** A short emphasis beside the count ("2 on a live hold"). */
  note?: string | null
  /** Something here is waiting on staff — the count turns red. */
  urgent?: boolean
  /** A quiet link on the header's right (the lane's explainer). */
  action?: React.ReactNode
  footer?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section id={id} className={cn('min-w-0 scroll-mt-32 overflow-hidden rounded-[13px] border bg-card', urgent ? 'border-fail/40' : 'border-border')}>
      <header className={cn('px-3 py-2', count > 0 && 'border-b border-[var(--bk-rule)]')}>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] font-semibold text-text-primary">
            <span className={cn('h-[7px] w-[7px] rounded-full', dot)} />
            {title}
            <span className={cn('rounded-full px-1.5 text-[11px] font-semibold tabular-nums', urgent ? 'bg-fail-muted text-fail' : 'bg-subtle text-text-secondary')}>{count}</span>
            {note && <span className="text-[11.5px] font-semibold text-text-primary">· {note}</span>}
          </h3>
          {action}
        </div>
        <p className="text-[11px] leading-snug text-[var(--bk-sum-label)]">{count > 0 ? sub : empty}</p>
      </header>
      {count > 0 && <div className="grid items-start gap-[7px] p-2 md:grid-cols-2 xl:grid-cols-3">{children}</div>}
      {count > 0 && footer && <div className="border-t border-[var(--bk-rule)] px-3 py-2">{footer}</div>}
    </section>
  )
}
