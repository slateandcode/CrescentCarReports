'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { setMemberManager } from './actions'

/** CEO only: give an inspector the admin console (Bookings, Cash, Marketing, Costs, Alpha, Training review). */
export function ManagerToggle({ memberId, manager }: { memberId: string; manager: boolean }) {
  const router = useRouter()
  const [on, setOn] = useState(manager)
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const toggle = () => {
    const next = !on
    setOn(next)
    setError(null)
    start(async () => {
      const r = await setMemberManager(memberId, next).catch(() => ({ ok: false as const, error: 'Could not reach the server. Try again.' }))
      if (!r.ok) {
        setOn(!next)
        setError(r.error ?? 'Could not save.')
        return
      }
      router.refresh()
    })
  }

  return (
    <div>
      <label className="inline-flex min-h-[44px] cursor-pointer select-none items-center gap-3 text-sm text-text-primary">
        <input type="checkbox" checked={on} onChange={toggle} disabled={pending} className="peer sr-only" />
        <span className="relative h-5 w-9 shrink-0 rounded-full border border-border bg-subtle transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-3.5 after:w-3.5 after:rounded-full after:bg-card after:shadow after:transition-transform peer-checked:border-chart-1 peer-checked:bg-chart-1 peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-accent/40" />
        Admin / Trainer — runs the admin console and still inspects
        {pending && <Loader2 size={14} className="animate-spin text-text-muted" />}
      </label>
      {error && <p className="mt-2 text-xs text-fail">{error}</p>}
    </div>
  )
}
