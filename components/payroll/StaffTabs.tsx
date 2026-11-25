'use client'

import { useLayoutEffect, useOptimistic, useRef, useTransition, type MouseEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { cn } from '@/lib/utils'
import type { StaffTab } from '@/lib/payroll'
import { useSlidingIndicator } from '@/components/ui/useSlidingIndicator'
import { SteadyLabel } from '@/components/ui/SteadyLabel'

const ALL = 'all'
const isPlainClick = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey

/**
 * All staff · Khalid · Fahad · Abdullah. Same sliding pill as the period tabs;
 * a click moves it at once (optimistic) while the person's numbers load.
 */
export function StaffTabs({ staff, active, month }: { staff: StaffTab[]; active: string | null; month: string }) {
  const router = useRouter()
  const [, startTransition] = useTransition()
  const [on, setOn] = useOptimistic(active ?? ALL)
  const { root, pill } = useSlidingIndicator<HTMLElement>(on)
  const strip = useRef<HTMLDivElement>(null)

  // Phones: bring the chosen person's tab into view inside the scrolling strip.
  useLayoutEffect(() => {
    const s = strip.current
    const el = s?.querySelector<HTMLElement>(`[data-seg="${CSS.escape(on)}"]`)
    if (!s || !el || s.scrollWidth <= s.clientWidth) return
    const left = el.offsetLeft - s.clientWidth / 2 + el.offsetWidth / 2
    s.scrollTo({ left: Math.max(0, left), behavior: 'smooth' })
  }, [on])

  const tabs = [{ key: ALL, label: 'All staff', role: null as string | null }, ...staff.map((s) => ({ key: s.id, label: s.name, role: s.payRole === 'trainee' ? 'Trainee' : s.admin ? 'Admin' : 'Inspector' }))]
  const href = (key: string) => (key === ALL ? `/payroll?m=${month}` : `/payroll?m=${month}&staff=${encodeURIComponent(key)}`)

  const choose = (e: MouseEvent, key: string) => {
    if (!isPlainClick(e)) return
    e.preventDefault()
    if (key === on) return
    startTransition(() => {
      setOn(key)
      router.push(href(key))
    })
  }

  return (
    // Phones: the tabs scroll sideways inside their own strip, never the page.
    <div ref={strip} className="-mx-4 max-w-[100vw] overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
      <nav ref={root} aria-label="Staff" className="group relative inline-flex gap-0.5 rounded-xl bg-subtle p-1">
        <span ref={pill} aria-hidden className="pointer-events-none absolute left-0 top-0 rounded-[9px] bg-card opacity-0 shadow-[0_1px_3px_rgba(13,26,26,0.08)]" />
        {tabs.map((t) => {
          const sel = t.key === on
          return (
            <Link
              key={t.key}
              href={href(t.key)}
              data-seg={t.key}
              onClick={(e) => choose(e, t.key)}
              aria-current={sel ? 'page' : undefined}
              className={cn(
                'relative inline-flex items-center gap-2 whitespace-nowrap rounded-[9px] px-3 py-[7px] text-[13px] transition-colors duration-300',
                sel
                  ? 'bg-card font-semibold text-text-primary shadow-[0_1px_3px_rgba(13,26,26,0.08)] group-data-[ready]:bg-transparent group-data-[ready]:shadow-none'
                  : 'font-medium text-text-secondary hover:text-text-primary',
              )}
            >
              {t.role && (
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-background text-[10.5px] font-semibold text-text-primary">
                  {t.label.charAt(0).toUpperCase()}
                </span>
              )}
              <SteadyLabel>{t.label}</SteadyLabel>
              {t.role && <span className="text-[11px] font-normal text-text-muted">{t.role}</span>}
            </Link>
          )
        })}
      </nav>
    </div>
  )
}
