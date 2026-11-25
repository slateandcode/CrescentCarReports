import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { getTeamMembers } from '@/lib/team-data'
import type { InspectorProfile } from '@/lib/report-types'
import { WEEKDAYS } from '@/lib/booking-types'
import { RoleBadge, MemberStatusBadge } from './MemberBadges'

/** Admin-only team roster on the settings page. Each row links to the member's
 *  profile (name/email/role + assigned bookings + kick control). */
export async function TeamMembers({ currentUserId }: { currentUserId: string }) {
  const all = await getTeamMembers()
  // The developer has full access but isn't part of the inspection team.
  const members = all.filter((m) => m.role !== 'developer')
  const developers = all.filter((m) => m.role === 'developer')

  return (
    <section>
      <div className="mb-2.5 flex items-end justify-between gap-3 px-0.5">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-text-primary">Team members</h2>
          <p className="mt-0.5 text-[13px] text-text-secondary">Tap a member to see their profile and jobs.</p>
        </div>
        <span className="shrink-0 text-[13px] font-semibold tabular-nums text-text-secondary">{members.length}</span>
      </div>

      <div className="overflow-hidden rounded-card-lg border border-border bg-card">
        <ul className="divide-y divide-border">
          {members.map((m) => (
            <MemberRow key={m.id} m={m} currentUserId={currentUserId} />
          ))}
        </ul>

        {developers.length > 0 && (
          <div className="border-t border-border">
            <div className="bg-subtle px-4 py-2.5 sm:px-5">
              <h3 className="text-[13px] font-semibold text-text-primary">Developer</h3>
              <p className="text-[12.5px] text-text-secondary">Full access to everything, but not on the inspection team.</p>
            </div>
            <ul className="divide-y divide-border border-t border-border">
              {developers.map((m) => (
                <MemberRow key={m.id} m={m} currentUserId={currentUserId} />
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}

function MemberRow({ m, currentUserId }: { m: InspectorProfile; currentUserId: string }) {
  return (
    <li>
      <Link href={`/settings/members/${m.id}`} className="flex min-h-[60px] items-center gap-3 px-4 py-3 transition-colors hover:bg-card-hover sm:px-5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-subtle text-sm font-semibold uppercase text-text-primary">
          {(m.full_name || m.email).slice(0, 1)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-text-primary">
            {m.full_name}
            {m.id === currentUserId && <span className="ml-1.5 text-xs font-normal text-text-secondary">(you)</span>}
          </p>
          <p className="truncate text-[13px] text-text-secondary">
            {m.email}
            {m.day_off != null && m.role !== 'developer' && <span> · Day off: {WEEKDAYS[m.day_off]}</span>}
          </p>
        </div>
        <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {m.status === 'suspended' && <MemberStatusBadge status="suspended" />}
          <RoleBadge role={m.role} manager={Boolean(m.is_manager)} />
        </span>
        <ChevronRight size={16} className="shrink-0 text-text-secondary" aria-hidden="true" />
      </Link>
    </li>
  )
}
