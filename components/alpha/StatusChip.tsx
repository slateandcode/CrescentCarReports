import { cn } from '@/lib/utils'
import type { AlphaInvoiceStatus } from './billing'

const LABEL: Record<AlphaInvoiceStatus, string> = { draft: 'Draft', sent: 'Sent', paid: 'Paid' }

/** Draft (grey) · Sent (gold) · Paid (green) — the Figma invoice status chips. */
export function StatusChip({ status, className }: { status: AlphaInvoiceStatus; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-[3px] text-[11.5px] font-semibold',
        status === 'draft' && 'bg-subtle text-text-secondary',
        status === 'sent' && 'bg-chart-2/15 text-text-primary',
        status === 'paid' && 'bg-chart-positive/15 text-chart-positive',
        className,
      )}
    >
      <span
        className={cn(
          'h-1.5 w-1.5 rounded-full',
          status === 'draft' && 'bg-text-muted',
          status === 'sent' && 'bg-chart-2',
          status === 'paid' && 'bg-chart-positive',
        )}
      />
      {LABEL[status]}
    </span>
  )
}
