import { ChevronDown } from 'lucide-react'

/**
 * A collapsed section under the statement (client v515's "Expense composition"
 * / "Forecast / scenario" bars). Native <details>, so it costs no JS: closed,
 * it is one slim bar; open, its cards follow below the bar.
 */
export function Fold({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-4 rounded-card-lg border border-border bg-card px-5 py-3 transition-colors hover:bg-card-hover sm:px-[22px] [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block text-[14px] font-semibold text-text-primary">{title}</span>
          <span className="block text-[12px] leading-snug text-text-secondary">{sub}</span>
        </span>
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-subtle text-text-secondary">
          <ChevronDown size={16} strokeWidth={2.4} className="transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="mt-4 space-y-4 sm:space-y-5">{children}</div>
    </details>
  )
}
