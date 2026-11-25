import Link from 'next/link'
import { ProductLogo } from '@/components/ui/Logo'
import { LogoutButton } from '@/components/auth/LogoutButton'
import { DesktopNav } from './DesktopNav'
import { DemoRoleSwitch } from './DemoRoleSwitch'
import { SearchTrigger } from '@/components/search/SearchTrigger'
import { IS_DEMO } from '@/lib/env'
import type { Access } from '@/lib/auth'
import type { InspectorProfile } from '@/lib/report-types'
import type { DemoRole } from '@/lib/demo'

const demoRoleOf = (id: string): DemoRole => (id === 'demo-k' ? 'manager' : id === 'demo-f' ? 'inspector' : id === 'demo-a' ? 'trainee' : 'ceo')

export function TopBar({ profile, access, roleLabel, bookings = true }: { profile: InspectorProfile; access: Access; roleLabel?: string; bookings?: boolean }) {
  return (
    <header className="no-print sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
        <Link href="/dashboard" aria-label="Home" className="shrink-0">
          <ProductLogo />
        </Link>

        <DesktopNav key={access} access={access} bookings={bookings} />

        {/* shrink-0: if the bar is too full it must overflow (DesktopNav measures that and drops labels), not squeeze these. */}
        <div className="ml-auto flex shrink-0 items-center gap-3">
          {/* Global search: the admin console only (CEO + manager), never inspectors. */}
          {profile.role === 'admin' && access !== 'inspector' && <SearchTrigger />}
          {IS_DEMO && <DemoRoleSwitch current={demoRoleOf(profile.id)} />}
          {/* Name and role only where the row has room (sm, below the desktop nav). The header is capped at
              max-w-6xl, so with the full nav, search and the role switch it overflowed at every desktop width;
              who you are is on Settings and the role switch. */}
          <div className="hidden text-right sm:block md:hidden">
            <p className="text-sm font-semibold leading-tight text-text-primary">{profile.full_name}</p>
            <p className="text-xs capitalize leading-tight text-text-muted">{roleLabel ?? profile.role}</p>
          </div>
          {/* Full button only where there's room; tablets (md) carry the icon nav, so icon-only there too. */}
          <LogoutButton className="hidden sm:max-md:inline-flex lg:inline-flex" />
          <LogoutButton label="" className="w-11 justify-center sm:max-md:hidden lg:hidden" />
        </div>
      </div>
    </header>
  )
}
