'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LinkPending } from './LinkPending'
import { Briefcase, LayoutDashboard, FileText, CalendarDays, ClipboardList, Settings, Wallet, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CountBadge, bookingsBadgeLabel, marketingBadgeLabel, useNavCounts } from '@/components/shell/NavCounts'
import type { Access } from '@/lib/auth'

type NavItem = { href: string; label: string; icon: LucideIcon; show: Access[]; ceoLabel?: string; match?: string[] }

const ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Home', icon: LayoutDashboard, show: ['ceo', 'manager', 'inspector'] },
  // The admin console: a Business hub (Marketing, Operating costs, Cash, Alpha — plus Payroll and P&L for the CEO).
  { href: '/business', label: 'Business', icon: Briefcase, show: ['ceo', 'manager'], match: ['/marketing', '/operating-costs', '/payroll', '/cash', '/alpha', '/pnl'] },
  { href: '/reports', label: 'Reports', icon: FileText, show: ['ceo', 'manager', 'inspector'] },
  // v591: inspectors run Bookings too (not trainees — see `bookings`).
  { href: '/bookings', label: 'Bookings', icon: CalendarDays, show: ['ceo', 'manager', 'inspector'] },
  // The manager's own jobs are on Home (with a link to all of them).
  { href: '/my-jobs', label: 'My Jobs', icon: ClipboardList, show: ['inspector'] },
  // My salary is linked from the My cash header; My costs (fuel & travel) has a My cash · My costs strip on its page.
  { href: '/cash', label: 'My cash', icon: Wallet, show: ['inspector'], match: ['/my-salary', '/operating-costs'] },
  { href: '/settings', label: 'Settings', icon: Settings, show: ['ceo', 'manager', 'inspector'] },
]

/** App-like sticky bottom nav for phones. New Report lives in the Reports header. */
/** `bookings` false: a trainee — no Bookings tab (v591). */
export function MobileBottomNav({ access, bookings = true }: { access: Access; bookings?: boolean }) {
  const pathname = usePathname()
  // Admin action counts (lib/nav-counts.ts): Bookings, and Marketing on the Business tab.
  const counts = useNavCounts()
  // Hide on the report editor/preview — those have their own sticky action bars.
  if (/\/reports\/[^/]+\/(edit|preview)/.test(pathname)) return null

  const items = ITEMS.filter((i) => i.show.includes(access) && (bookings || i.href !== '/bookings'))

  return (
    <nav className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 backdrop-blur md:hidden">
      <div
        className={cn(
          'mx-auto grid max-w-md items-center px-2 pb-[env(safe-area-inset-bottom)] pt-1.5',
          items.length === 6 ? 'grid-cols-6' : items.length === 5 ? 'grid-cols-5' : items.length === 4 ? 'grid-cols-4' : 'grid-cols-3',
        )}
      >
        {items.map(({ href, label, ceoLabel, icon, match }) => (
          <NavTab
            key={href}
            href={href}
            label={(access === 'ceo' && ceoLabel) || label}
            icon={icon}
            active={[href, ...(match ?? [])].some((h) => isActive(pathname, h))}
            count={href === '/bookings' ? counts.bookings : href === '/business' ? counts.marketing : 0}
            countLabel={href === '/bookings' ? bookingsBadgeLabel(counts.bookings) : marketingBadgeLabel(counts.marketing)}
          />
        ))}
      </div>
    </nav>
  )
}

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(href + '/')
}

function NavTab({
  href,
  label,
  icon: Icon,
  active,
  count = 0,
  countLabel = '',
}: {
  href: string
  label: string
  icon: React.ComponentType<{ size?: number }>
  active: boolean
  /** An action count (admins): a small numbered pill. */
  count?: number
  countLabel?: string
}) {
  return (
    <Link
      href={href}
      className={cn(
        'relative flex min-h-[48px] flex-col items-center justify-center gap-1 py-2 text-[11px] font-medium transition-colors',
        active ? 'text-accent' : 'text-text-muted hover:text-text-secondary',
      )}
    >
      <LinkPending variant="tab" />
      <CountBadge n={count} label={countLabel} className="absolute left-[calc(50%+4px)] top-1" />
      <Icon size={20} />
      {label}
    </Link>
  )
}
