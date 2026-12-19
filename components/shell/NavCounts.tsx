'use client'

import { createContext, useContext } from 'react'
import { cn } from '@/lib/utils'
import type { NavCounts } from '@/lib/nav-counts'

/**
 * Admin action counts (lib/nav-counts.ts), handed from the (app) layout to the
 * nav through context — the desktop nav sits inside TopBar, so this avoids
 * threading a prop through it.
 */
const Ctx = createContext<NavCounts | null>(null)

export function NavCountsProvider({ value, children }: { value: NavCounts | null; children: React.ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** { bookings, marketing } as plain numbers (0 = no badge). */
export function useNavCounts(): { bookings: number; marketing: number } {
  const c = useContext(Ctx)
  return { bookings: c?.bookings ?? 0, marketing: c?.marketing ?? 0 }
}

/** The Training badge's look (red pill, white count), shared by every nav count. */
export function CountBadge({ n, label, className }: { n: number; label: string; className?: string }) {
  if (n <= 0) return null
  return (
    <span
      aria-label={label}
      className={cn('flex h-4 min-w-4 items-center justify-center rounded-full bg-fail px-1 text-[10px] font-bold tabular-nums text-white', className)}
    >
      {n > 99 ? '99+' : n}
    </span>
  )
}

export const bookingsBadgeLabel = (n: number) => `${n} booking${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} action`

/** The red dot on the admin's Inquiries menu item while ad spend is due. */
export function DueDot({ show, className }: { show: boolean; className?: string }) {
  return show ? <span role="img" aria-label="Ad spend is due" className={cn('h-2 w-2 rounded-full bg-fail', className)} /> : null
}
