import { cn } from '@/lib/utils'
import { formatMinutes, hmToMinutes, type SlotTime } from '@/lib/booking-types'

/** Small shared pieces for the Bookings v2 views (server- and client-safe). */

const nf = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })
export const aedText = (n: number | null | undefined) => `AED ${n == null ? '–' : nf.format(n)}`

/** 'Today' / 'Tomorrow' / 'Yesterday' / 'Fri 9 Oct'. */
export function dayWord(date: string, today: string): string {
  const diff = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
}

export const slotLabel = (slot: SlotTime | string) => formatMinutes(hmToMinutes(slot))

/** "Today 2:00 PM". */
export const whenText = (date: string, slot: SlotTime | string, today: string) => `${dayWord(date, today)} ${slotLabel(slot)}`

/** "12 min ago" / "2 h 5 min ago" / "just now". */
export function agoText(iso: string | null | undefined, now: number): string {
  if (!iso) return '–'
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.floor(min / 60)
  const m = min % 60
  if (h < 24) return m ? `${h} h ${m} min ago` : `${h} h ago`
  return `${Math.floor(h / 24)} d ago`
}

export function Initial({ name, className, muted }: { name: string; className?: string; muted?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
        muted ? 'bg-subtle text-text-muted' : 'bg-teal-soft/15 text-chart-1',
        className,
      )}
    >
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  )
}

/** Visible caveat wherever the customer payment link is shown (until the website's /pay page ships). */
export function PayPageNote({ className }: { className?: string }) {
  return (
    <p className={cn('text-[11.5px] leading-snug text-text-secondary', className)}>
      The payment page lives on the website — it opens for customers once the website update is deployed.
    </p>
  )
}

/** "Why" chips under a recommendation. */
export function WhyChips({ items, className }: { items: string[]; className?: string }) {
  if (!items.length) return null
  return (
    <span className={cn('flex flex-wrap gap-1', className)}>
      {items.map((w) => (
        <span key={w} className="rounded-full bg-teal-soft/10 px-2 py-0.5 text-[11px] font-medium text-chart-1">
          {w}
        </span>
      ))}
    </span>
  )
}
