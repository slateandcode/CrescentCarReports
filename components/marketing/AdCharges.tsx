import type { SpendCharge } from '@/lib/marketing-types'
import { BG, type ChartColor } from '@/components/home/charts'
import { cn } from '@/lib/utils'
import { aed } from './ui'
import { AddAdChargeRow, DeleteChargeButton } from './SpendForms'

/** "AED 1,441.27" — a bank line keeps its fils; a whole amount shows none. */
export const chargeAmount = (v: number) => `AED ${v.toLocaleString('en-AE', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}`
const fmtDate = (d: string) => new Date(`${d}T12:00:00+04:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

/**
 * "Actual ad spend · <Channel> Ads bank charges" (client mockup v591): the channel's
 * ad spend is the sum of these lines — every tile, CAC, ROAS and the P&L read them.
 * One inline row adds a debit as it appears on the bank statement; each line deletes
 * with the 6 s Undo. Used on the channel's own page and, all three together, on Spend.
 */
export function AdChargesCard({
  channel,
  label,
  color,
  charges,
  totalLabel,
  today,
  defaultDate,
  lockedMonths = [],
  addLocked = false,
}: {
  channel: 'google' | 'tiktok' | 'meta'
  label: string
  color: ChartColor
  /** The channel's ad charges ('ads' kind) in the period, any order. */
  charges: SpendCharge[]
  /** "Ad spend this month" / "Ad spend · Q3 2026". */
  totalLabel: string
  today: string
  defaultDate: string
  /** Finalized months (YYYY-MM, Finalize month): their lines can't be deleted. */
  lockedMonths?: string[]
  /** The month on screen is finalized: no add row. */
  addLocked?: boolean
}) {
  const rows = [...charges].sort((a, b) => b.charge_date.localeCompare(a.charge_date) || b.created_at.localeCompare(a.created_at))
  const total = rows.reduce((s, c) => s + c.amount_aed, 0)
  return (
    // id: "View <channel> charges →" (and any deep link) lands right on this card.
    <section id={`charges-${channel}`} aria-label={`${label} Ads bank charges`} className="scroll-mt-24 overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-5 pb-4 pt-5 sm:px-[22px]">
        <div className="min-w-0 max-w-2xl">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-secondary">Actual ad spend</p>
          <h2 className="mt-0.5 flex items-center gap-2 text-base font-semibold text-text-primary">
            <span className={cn('h-2 w-2 shrink-0 rounded-full', BG[color])} />
            {label} Ads bank charges
          </h2>
          <p className="mt-1 text-[12.5px] leading-snug text-text-secondary">
            Add each {label} Ads debit exactly as it appears in the business bank account. The ad-spend total is the sum of these charges.
          </p>
        </div>
        <div className="text-right">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-secondary">{totalLabel}</p>
          <p className="text-[24px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">{aed(total || null)}</p>
          <p className="text-[12px] text-text-secondary">
            {rows.length} charge{rows.length === 1 ? '' : 's'}
          </p>
        </div>
      </div>

      <div className="border-t border-border bg-subtle/30 px-5 py-4 sm:px-[22px]">
        {addLocked ? (
          <p className="text-[12.5px] text-text-secondary">This month is finalized — the CEO reopens it to add or delete charges.</p>
        ) : (
          // Keyed by the default date so the row resets when the period changes.
          <AddAdChargeRow key={defaultDate} channel={channel} label={label} today={today} defaultDate={defaultDate} />
        )}
      </div>

      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-t border-border bg-subtle/50 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
            <th className="py-2.5 pl-5 pr-3 sm:pl-[22px]">Date</th>
            <th className="py-2.5 pr-3">Bank reference / note</th>
            <th className="py-2.5 pr-3 text-right">Charge</th>
            <th className="w-12" />
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr className="border-t border-border">
              <td colSpan={4} className="px-5 py-8 text-center text-[13px] text-text-secondary">
                No {label} Ads bank charges recorded for this period.
              </td>
            </tr>
          )}
          {rows.map((c) => (
            <tr key={c.id} className="border-t border-border">
              <td className="whitespace-nowrap py-2.5 pl-5 pr-3 font-medium text-text-secondary tabular-nums sm:pl-[22px]">{fmtDate(c.charge_date)}</td>
              <td className="break-words py-2.5 pr-3 text-text-primary">{c.reference ?? `${label} Ads`}</td>
              <td className="whitespace-nowrap py-2.5 pr-3 text-right font-semibold text-text-primary tabular-nums">{chargeAmount(c.amount_aed)}</td>
              <td className="py-2.5 pr-3 text-right">
                {!lockedMonths.includes(c.charge_date.slice(0, 7)) && <DeleteChargeButton id={c.id} label={`${chargeAmount(c.amount_aed)} · ${fmtDate(c.charge_date)}`} />}
              </td>
            </tr>
          ))}
        </tbody>
        {rows.length > 1 && (
          <tfoot>
            <tr className="border-t border-border bg-subtle/35">
              <td colSpan={2} className="py-2.5 pl-5 font-semibold text-text-primary sm:pl-[22px]">
                Total
              </td>
              <td className="whitespace-nowrap py-2.5 pr-3 text-right font-bold text-text-primary tabular-nums">{chargeAmount(Math.round(total * 100) / 100)}</td>
              <td />
            </tr>
          </tfoot>
        )}
      </table>
    </section>
  )
}
