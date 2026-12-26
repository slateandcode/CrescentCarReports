'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Banknote, Briefcase, CalendarDays, ChevronDown, ClipboardList, FileText, LayoutDashboard, ListChecks, MessageSquare, Settings, Wallet, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { businessPagesFor } from '@/lib/business-pages'
import { LinkPending } from './LinkPending'
import { CountBadge, DueDot, bookingsBadgeLabel, useNavCounts } from '@/components/shell/NavCounts'
import type { Access } from '@/lib/auth'

type NavItem = { href: string; label: string; icon: LucideIcon }

const HOME: NavItem = { href: '/dashboard', label: 'Home', icon: LayoutDashboard }
// Everyone but the CEO lands on their tasks.
const TODO: NavItem = { href: '/dashboard', label: 'To do', icon: ListChecks }
const REPORTS: NavItem = { href: '/reports', label: 'Reports', icon: FileText }
const BOOKINGS: NavItem = { href: '/bookings', label: 'Bookings', icon: CalendarDays }
const SETTINGS: NavItem = { href: '/settings', label: 'Settings', icon: Settings }

/**
 * Each role's menu, in order (client handover, Dec 2026). The CEO runs the
 * business (its menu sits second, right after Home); the admin logs the
 * leads and inspects; inspectors and trainees see their own work.
 */
const NAV: Record<Access, NavItem[]> = {
  ceo: [HOME, BOOKINGS, REPORTS, SETTINGS],
  manager: [
    TODO,
    { href: '/marketing/inquiries', label: 'Leads', icon: MessageSquare },
    { href: '/my-jobs', label: 'My jobs', icon: ClipboardList },
    BOOKINGS,
    REPORTS,
    // Everyone's cash, the admin's own card first.
    { href: '/cash', label: 'My cash', icon: Wallet },
    { href: '/my-salary', label: 'My pay', icon: Banknote },
    SETTINGS,
  ],
  inspector: [
    TODO,
    { href: '/my-jobs', label: 'My jobs', icon: ClipboardList },
    // v591: inspectors run Bookings too (not trainees — see `bookings`).
    BOOKINGS,
    REPORTS,
    // Their car, company travel and fuel allowance (My costs) is linked from the My cash header.
    { href: '/cash', label: 'My cash', icon: Wallet },
    { href: '/my-salary', label: 'My pay', icon: Banknote },
    // v591: no Training page — trainee reports are compared from Reports (↔ Compare).
    SETTINGS,
  ],
}

const isActive = (pathname: string, href: string) => pathname === href || pathname.startsWith(href + '/')

/** When the labelled bar doesn't fit, labels go in this order (the gear needs no word; then least-visited); after the list, all of them. */
const DROP_ORDER = ['/settings', '/my-salary', '/my-jobs', '/reports']

/** `bookings` false: a trainee — no Bookings page (v591). */
export function DesktopNav({ access, bookings = true }: { access: Access; bookings?: boolean }) {
  const pathname = usePathname()
  // Admin action counts (lib/nav-counts.ts) — always 0 for inspectors.
  const counts = useNavCounts()
  const items = NAV[access].filter((n) => bookings || n.href !== '/bookings')
  // Labels from xl up, icons + hover titles below. The header is capped at max-w-6xl, so for the
  // manager (console + his own work) the bar is measured: if it overflows, labels drop one at a
  // time (DROP_ORDER), never all at once — switching roles no longer wipes every label.
  const navRef = useRef<HTMLElement>(null)
  const [drop, setDrop] = useState(0)
  useLayoutEffect(() => {
    const row = navRef.current?.parentElement
    if (!row) return
    if (row.scrollWidth > row.clientWidth + 1 && drop <= DROP_ORDER.length) setDrop((d) => d + 1)
  }, [drop, access])
  // Start over (all labels) whenever the room changes: the window, or the logo / right-hand
  // controls (e.g. the role switch's spinner while it loads). The nav itself isn't watched —
  // dropping a label resizes it, which would loop.
  useEffect(() => {
    const nav = navRef.current
    const row = nav?.parentElement
    if (!nav || !row) return
    const others = [row, ...Array.from(row.children).filter((c) => c !== nav)]
    const size = () => others.map((el) => Math.round(el.getBoundingClientRect().width)).join(',')
    let last = size()
    const ro = new ResizeObserver(() => {
      const now = size()
      if (now !== last) {
        last = now
        setDrop(0)
      }
    })
    others.forEach((el) => ro.observe(el))
    return () => ro.disconnect()
  }, [])
  const allIcons = drop > DROP_ORDER.length
  const labelCls = (href?: string) =>
    allIcons || (href && DROP_ORDER.slice(0, drop).includes(href)) ? 'sr-only' : 'sr-only xl:not-sr-only'
  const linkCls = (active: boolean) =>
    cn(
      'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-input px-2.5 py-2 text-[13px] font-medium transition-colors',
      active ? 'bg-accent-muted text-accent' : 'text-text-secondary hover:bg-card hover:text-text-primary',
    )
  return (
    <nav ref={navRef} className="hidden shrink-0 items-center gap-0.5 md:flex">
      {items.map(({ href, label, icon: Icon }, i) => (
          <span key={href} className="contents">
            {/* Tablets (md–lg): icons only, so the bar never runs off the screen. */}
            <Link href={href} title={label} className={cn(linkCls(isActive(pathname, href)), 'relative')}>
              <LinkPending />
              <Icon size={16} className="relative" />
              <span className={cn(labelCls(href), 'relative')}>{label}</span>
              {href === '/bookings' && <CountBadge n={counts.bookings} label={bookingsBadgeLabel(counts.bookings)} className="absolute -right-0.5 -top-0.5" />}
              {href === '/marketing/inquiries' && <DueDot show={counts.marketing > 0} className="absolute right-1 top-1" />}
            </Link>
            {/* Business sits second, right after Home. */}
            {access === 'ceo' && i === 0 && <BusinessMenu access={access} pathname={pathname} linkCls={linkCls} labelCls={labelCls()} />}
          </span>
      ))}
    </nav>
  )
}

function BusinessMenu({
  access,
  pathname,
  linkCls,
  labelCls,
}: {
  access: Access
  pathname: string
  linkCls: (a: boolean) => string
  labelCls: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const pages = businessPagesFor(access)
  const active = pages.some((p) => isActive(pathname, 'section' in p ? p.section : p.href)) || pathname === '/business'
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
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={cn(linkCls(active), 'relative')}>
        <Briefcase size={16} />
        <span className={labelCls}>Business</span>
        <ChevronDown size={14} className={cn('transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-40 mt-2 w-64 animate-scale-in rounded-2xl border border-border bg-card p-1.5 shadow-[0_12px_40px_rgba(0,0,0,0.18)]">
          {pages.map((p) => (
            <Link
              key={p.href}
              href={p.href}
              role="menuitem"
              onClick={() => setOpen(false)}
              className={cn('relative block rounded-xl px-3 py-2.5 transition-colors hover:bg-subtle', isActive(pathname, 'section' in p ? p.section : p.href) && 'bg-subtle')}
            >
              <LinkPending />
              <span className="relative block text-sm font-semibold text-text-primary">{p.label}</span>
              <span className="relative block text-xs text-text-muted">{p.sub}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
