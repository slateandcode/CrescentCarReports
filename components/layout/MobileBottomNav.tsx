'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LinkPending } from './LinkPending'
import { Banknote, Briefcase, LayoutDashboard, FileText, CalendarDays, ClipboardList, ListChecks, MessageSquare, Settings, Wallet, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CountBadge, DueDot, bookingsBadgeLabel, useNavCounts } from '@/components/shell/NavCounts'
import type { Access } from '@/lib/auth'

type NavItem = { href: string; label: string; icon: LucideIcon; match?: string[] }

const HOME: NavItem = { href: '/dashboard', label: 'Home', icon: LayoutDashboard }
// Everyone but the CEO lands on their tasks.
const TODO: NavItem = { href: '/dashboard', label: 'To do', icon: ListChecks }
const REPORTS: NavItem = { href: '/reports', label: 'Reports', icon: FileText }
const BOOKINGS: NavItem = { href: '/bookings', label: 'Bookings', icon: CalendarDays }
const SETTINGS: NavItem = { href: '/settings', label: 'Settings', icon: Settings }

/** Each role's tabs, in order (client handover, Dec 2026). */
const ITEMS: Record<Access, NavItem[]> = {
  ceo: [
    HOME,
    // A hub: Marketing, Operating costs, Payroll, P&L, Cash, B2B accounts.
    { href: '/business', label: 'Business', icon: Briefcase, match: ['/jobs', '/marketing', '/operating-costs', '/payroll', '/cash', '/alpha', '/pnl'] },
    BOOKINGS,
    REPORTS,
    SETTINGS,
  ],
  // Everyone but the CEO: Settings is the gear in the header.
  manager: [
    TODO,
    { href: '/marketing/inquiries', label: 'Leads', icon: MessageSquare },
    { href: '/my-jobs', label: 'My jobs', icon: ClipboardList },
    BOOKINGS,
    REPORTS,
    { href: '/cash', label: 'My cash', icon: Wallet },
    { href: '/my-salary', label: 'My pay', icon: Banknote },
  ],
  inspector: [
    TODO,
    { href: '/my-jobs', label: 'My jobs', icon: ClipboardList },
    // v591: inspectors run Bookings too (not trainees — see `bookings`).
    BOOKINGS,
    REPORTS,
    // My costs (fuel & travel) is linked from the My cash header.
    { href: '/cash', label: 'My cash', icon: Wallet, match: ['/operating-costs'] },
    { href: '/my-salary', label: 'My pay', icon: Banknote },
  ],
}
const COLS: Record<number, string> = { 4: 'grid-cols-4', 5: 'grid-cols-5', 6: 'grid-cols-6', 7: 'grid-cols-7' }

/** App-like sticky bottom nav for phones. New Report lives in the Reports header. */
/** `bookings` false: a trainee — no Bookings tab (v591). */
export function MobileBottomNav({ access, bookings = true }: { access: Access; bookings?: boolean }) {
  const pathname = usePathname()
  // Admin action counts (lib/nav-counts.ts).
  const counts = useNavCounts()
  // Hidden on a report's preview, which has its own bar. The editor's buttons sit above this menu (ReportEditorBars).
  if (/\/reports\/[^/]+\/preview/.test(pathname)) return null

  // People who inspect write their reports from My Jobs.
  const from = access !== 'ceo' && /\/edit$/.test(pathname) ? '/my-jobs' : pathname
  const items = ITEMS[access].filter((i) => bookings || i.href !== '/bookings')
  const tight = items.length > 5

  return (
    <nav className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 backdrop-blur md:hidden">
      <div
        className={cn(
          'mx-auto grid max-w-md items-center px-2 pb-[env(safe-area-inset-bottom)] pt-1.5',
          COLS[items.length] ?? 'grid-cols-5',
        )}
      >
        {items.map(({ href, label, icon, match }) => (
          <NavTab
            key={href}
            href={href}
            label={label}
            icon={icon}
            active={[href, ...(match ?? [])].some((h) => isActive(from, h))}
            count={href === '/bookings' ? counts.bookings : 0}
            countLabel={bookingsBadgeLabel(counts.bookings)}
            due={href === '/marketing/inquiries' && counts.marketing > 0}
            tight={tight}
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
  due = false,
  tight = false,
}: {
  href: string
  label: string
  icon: React.ComponentType<{ size?: number }>
  active: boolean
  /** An action count (admins): a small numbered pill. */
  count?: number
  countLabel?: string
  /** The red dot: ad spend is due. */
  due?: boolean
  /** Six or seven tabs: smaller labels, so none of them wraps. */
  tight?: boolean
}) {
  return (
    <Link
      href={href}
      className={cn(
        'relative flex min-h-[48px] flex-col items-center justify-center gap-1 whitespace-nowrap py-2 font-medium transition-colors',
        tight ? 'text-[9.5px]' : 'text-[11px]',
        active ? 'text-accent' : 'text-text-muted hover:text-text-secondary',
      )}
    >
      <LinkPending variant="tab" />
      <CountBadge n={count} label={countLabel} className="absolute left-[calc(50%+4px)] top-1" />
      <DueDot show={due} className="absolute left-[calc(50%+8px)] top-1.5" />
      <Icon size={20} />
      {label}
    </Link>
  )
}
