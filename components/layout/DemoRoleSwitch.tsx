'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, useTransition } from 'react'
import { Check, ChevronDown, Eye, Loader2 } from 'lucide-react'
import type { DemoRole } from '@/lib/demo'
import { cn } from '@/lib/utils'

const ROLES: { value: DemoRole; short: string; name: string; sub: string }[] = [
  { value: 'ceo', short: 'CEO', name: 'CEO', sub: 'Everything, including payroll and P&L' },
  { value: 'manager', short: 'Khalid', name: 'Khalid · Admin / Trainer', sub: 'Bookings, dispatch, cash and his own jobs' },
  { value: 'inspector', short: 'Fahad', name: 'Fahad · Inspector', sub: 'My jobs, reports, cash and salary' },
  { value: 'trainee', short: 'Abdullah', name: 'Abdullah · Trainee', sub: 'Training inspections and feedback' },
]

function rememberRole(role: DemoRole) {
  document.cookie = `demo_as=${role}; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax`
}

/** Preview mode only: browse the app as each v456 role (sets the demo_as cookie). */
export function DemoRoleSwitch({ current }: { current: DemoRole }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const active = ROLES.find((r) => r.value === current) ?? ROLES[0]

  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', key)
    }
  }, [open])

  const choose = (role: DemoRole) => {
    setOpen(false)
    if (role === current) return
    rememberRole(role)
    start(() => {
      router.push('/dashboard')
      router.refresh()
    })
  }

  return (
    // Every width: the full pill where the top bar has room (sm–md, lg+); an icon-only
    // 36px button on phones and tablets (where the icon nav fills the bar) — same menu.
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Previewing as ${active.name}. Change role`}
        title={`Previewing as ${active.short}`}
        disabled={pending}
        onClick={() => setOpen((o) => !o)}
        className="flex h-9 w-9 items-center justify-center gap-1.5 rounded-full border border-accent/30 bg-accent-muted text-[12px] font-semibold text-accent transition-colors hover:border-accent/60 disabled:opacity-70 sm:max-md:h-8 sm:max-md:w-auto sm:max-md:pl-2.5 sm:max-md:pr-2 lg:h-8 lg:w-auto lg:pl-2.5 lg:pr-2"
      >
        {pending ? <Loader2 size={14} className="animate-spin" /> : <Eye size={14} />}
        {/* "Preview" only where the bar is roomy (sm–md); on desktop the eye says it and the space goes to nav labels. */}
        <span className="hidden text-accent/70 sm:max-md:inline">Preview</span>
        <span className="hidden sm:max-md:inline lg:inline">{active.short}</span>
        <ChevronDown size={13} className={cn('hidden transition-transform sm:max-md:block lg:block', open && 'rotate-180')} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-2rem)] origin-top-right animate-scale-in rounded-2xl border border-border bg-card p-1.5 shadow-[0_12px_40px_rgba(0,0,0,0.18)]">
          <p className="px-3 pb-1.5 pt-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">View the app as</p>
          {ROLES.map((r) => {
            const on = r.value === current
            return (
              <button
                key={r.value}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                onClick={() => choose(r.value)}
                className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-subtle', on && 'bg-subtle')}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-text-primary">{r.name}</span>
                  <span className="block text-xs text-text-muted">{r.sub}</span>
                </span>
                {on && <Check size={16} className="shrink-0 text-accent" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
