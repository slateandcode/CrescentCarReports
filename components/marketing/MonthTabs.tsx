import Link from 'next/link'
import { Lock } from 'lucide-react'
import { cn } from '@/lib/utils'
import { MONTH_VIEWS, viewShort, type MonthView } from '@/lib/marketing-halves'

/** "1–15 Dec · 16–31 Dec · Full month". The last two open on the 16th, when the second half starts. */
export function MonthTabs({ ym, view, today, base, label, dots }: { ym: string; view: MonthView; today: string; base: string; label: string; /** Tabs with something due to enter. */ dots?: Partial<Record<MonthView, boolean>> }) {
  const open = today >= `${ym}-16`
  return (
    <nav aria-label={label} className="grid w-full auto-cols-fr grid-flow-col gap-0.5 rounded-[10px] bg-subtle p-[3px] sm:flex sm:w-auto">
      {MONTH_VIEWS.map((v) => {
        const text = v === 'end' ? 'Full month' : viewShort(ym, v)
        const cls = 'flex items-center justify-center whitespace-nowrap rounded-lg px-1.5 py-1 text-center text-[12.5px] leading-tight sm:px-3 sm:text-[13px]'
        if (v !== 'mid' && !open)
          return (
            <span key={v} aria-disabled="true" title={`Opens on ${viewShort(ym, 'h2').replace(/–\d+/, '')}`} className={cn(cls, 'min-h-[40px] cursor-not-allowed font-medium text-text-muted sm:min-h-[36px]')}>
              <Lock size={13} className="mr-1.5 shrink-0" aria-hidden />
              {text}
            </span>
          )
        return (
          <Link
            key={v}
            href={v === 'mid' ? base : `${base}&view=${v}`}
            scroll={false}
            aria-current={v === view ? 'page' : undefined}
            className={cn(cls, 'min-h-[40px] transition-colors sm:min-h-[36px]', v === view ? 'bg-card font-semibold text-text-primary shadow-sm' : 'font-medium text-text-secondary hover:text-text-primary')}
          >
            {text}
            {dots?.[v] && <span className="ml-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-fail" role="img" aria-label="Needs entering" />}
          </Link>
        )
      })}
    </nav>
  )
}
