import { cn } from '@/lib/utils'
import type { CapacityInfo } from '@/lib/bookings-data'
import { toneOf } from './laneTones'

/**
 * The quiet strips of the client's v591 Bookings page: the slots summary
 * (each inspector's slots left that day, the total, payment links waiting),
 * the notification rule and the inspector legend.
 */

/** v591 "KHALID SLOTS 2 · FAHAD SLOTS 4 · ABDULLAH SLOTS 0 · TOTAL SLOTS 6 · AWAITING PAYMENT 7". */
export function SlotSummary({ capacity, order, awaiting, dayLabel }: { capacity: CapacityInfo[]; order: Record<string, number>; awaiting: number; dayLabel: string | null }) {
  const rows = capacity.slice().sort((a, b) => (order[a.inspector.id] ?? 99) - (order[b.inspector.id] ?? 99))
  const left = (c: CapacityInfo) => (c.dayOff ? 0 : c.left)
  // [key, label, value] — keyed by inspector id: two inspectors can share a first name.
  const cells: [string, string, number][] = [
    ...rows.map((c) => [c.inspector.id, `${c.inspector.full_name.split(' ')[0]} slots`, left(c)] as [string, string, number]),
    ['total', 'Total slots', rows.reduce((n, c) => n + left(c), 0)],
    ['awaiting', 'Awaiting payment', awaiting],
  ]
  return (
    <section
      aria-label={dayLabel ? `Slots left · ${dayLabel}` : 'Slots left today'}
      className="grid grid-cols-2 gap-2 rounded-lg border border-[var(--bk-sum-border)] bg-[var(--bk-sum-bg)] px-3.5 py-[11px] sm:grid-cols-3 lg:[grid-template-columns:repeat(var(--n),minmax(0,1fr))]"
      style={{ ['--n' as string]: cells.length }}
    >
      {cells.map(([key, label, n]) => (
        <div key={key} className="min-w-0">
          <span className="block truncate text-[11px] uppercase tracking-[0.04em] text-[var(--bk-sum-label)]">{label}</span>
          <b className="block text-[13px] font-bold text-[var(--bk-sum-value)] tabular-nums">{n}</b>
        </div>
      ))}
      {dayLabel && <span className="col-span-full -mt-1 text-[11px] text-[var(--bk-sum-label)]">Slots left on {dayLabel} — the day the schedule below shows.</span>}
    </section>
  )
}

/** v591's notification rule. */
export function NotificationRule() {
  return (
    <p className="rounded-[9px] border border-[var(--bk-note-border)] bg-[var(--bk-note-bg)] px-3 py-2.5 text-[12px] leading-[1.45] text-[var(--bk-note-text)]">
      <b className="font-bold text-[var(--bk-note-strong)]">Notification rule:</b> payment triggers automatic Dispatch. Once assigned, Crescent automatically queues the job details for the assigned inspector / ops WhatsApp. Manual WhatsApp remains the fallback.
    </p>
  )
}

/** v591 "Inspector: [Khalid] [Fahad] [Abdullah] · Confirmed / assigned · Online awaiting payment". */
export function StaffLegend({ team, order }: { team: { id: string; name: string }[]; order: Record<string, number> }) {
  const rows = team.slice().sort((a, b) => (order[a.id] ?? 99) - (order[b.id] ?? 99))
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[12px] font-semibold text-[var(--bk-sum-label)]">Inspector:</span>
      {rows.map((m) => {
        const t = toneOf(order[m.id])
        return (
          <span key={m.id} className={cn('inline-flex items-center gap-1.5 rounded-[20px] border px-[9px] py-[5px] text-[12px] font-bold', t.pill)}>
            <span className={cn('h-[7px] w-[7px] rounded-full', t.dot)} />
            {m.name.split(' ')[0]}
          </span>
        )
      })}
      <span className="ml-1 inline-flex items-center gap-[5px] text-[11px] text-[var(--bk-sum-label)]">
        <i className="h-[7px] w-[7px] rounded-full bg-[#36a267]" /> Confirmed / assigned
      </span>
      <span className="inline-flex items-center gap-[5px] text-[11px] text-[var(--bk-sum-label)]">
        <i className="h-[7px] w-[7px] rounded-full bg-[#e0a700]" /> Online awaiting payment
      </span>
    </div>
  )
}
