import { format } from 'date-fns'
import Link from 'next/link'
import { ChevronRight, ShieldCheck } from 'lucide-react'
import { requireUser } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { businessPagesFor } from '@/lib/business-pages'
import { cn, isPast } from '@/lib/utils'
import { IS_DEMO } from '@/lib/env'
import { LogoutButton } from '@/components/auth/LogoutButton'
import { ProfileForm } from '@/components/settings/ProfileForm'
import { PreferencesForm } from '@/components/settings/PreferencesForm'
import { InviteForm } from '@/components/settings/InviteForm'
import { TeamMembers } from '@/components/settings/TeamMembers'

export const metadata = { title: 'Settings' }
export const dynamic = 'force-dynamic'

/** A settings section: its heading and one line of why above the panel, not inside a box of its own. */
function Section({ title, sub, children, className }: { title: string; sub?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={className}>
      <div className="mb-2.5 px-0.5">
        <h2 className="text-[15px] font-semibold text-text-primary">{title}</h2>
        {sub && <p className="mt-0.5 text-[13px] text-text-secondary">{sub}</p>}
      </div>
      {children}
    </section>
  )
}

/**
 * Settings: the person's own profile leads (who they are, their role, sign
 * out), then — for the CEO / manager — the team and invites; the device's
 * appearance last.
 */
export default async function SettingsPage() {
  const { profile, developer, manager, access } = await requireUser()
  const isAdmin = profile.role === 'admin'
  // Invites and team access are the CEO's; the manager sees the team (days off, home bases).
  const isCeo = access === 'ceo'

  // The CEO sees outstanding invites.
  let invites: { id: string; email: string; role: string; expires_at: string; used_at: string | null }[] = []
  if (isCeo && !IS_DEMO) {
    const supabase = await createClient()
    const { data } = await supabase
      .from('inspector_invites')
      .select('id, email, role, expires_at, used_at')
      .order('created_at', { ascending: false })
      .limit(20)
    invites = data || []
  }
  const roleLabel = developer ? 'Developer · full access' : manager ? 'Admin · inspector' : isCeo ? 'CEO' : profile.role

  return (
    <div className="mx-auto max-w-2xl space-y-7">
      <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-text-primary sm:text-[30px]">Settings</h1>

      {IS_DEMO && (
        <div className="rounded-card border border-accent/30 bg-accent-muted p-3 text-sm text-accent">
          Preview mode — Supabase isn’t connected, so changes here aren’t saved and invites are
          disabled. Add your Supabase keys to <span className="font-mono">.env.local</span> to go live.
        </div>
      )}

      {/* You: name, role and sign-out up top, then the details you can change. */}
      <section aria-label="Your profile" className="overflow-hidden rounded-card-lg border border-border bg-card">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 pb-4 pt-5">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-subtle text-lg font-semibold uppercase text-text-primary">
            {(profile.full_name || profile.email).slice(0, 1)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-semibold leading-tight text-text-primary">{profile.full_name || profile.email}</p>
            <p className="mt-0.5 inline-flex items-center gap-1.5 text-[13px] capitalize text-text-secondary">
              <ShieldCheck size={14} className="text-accent" /> {roleLabel}
            </p>
          </div>
          <LogoutButton className="min-h-[44px]" />
        </div>
        <div className="border-t border-border px-5 py-5">
          <h2 className="mb-3 text-[15px] font-semibold text-text-primary">Your profile</h2>
          <ProfileForm profile={profile} />
        </div>
      </section>

      {/* The admin's menu holds their daily work; these two stay a tap away. */}
      {manager && (
        <Section title="More pages">
          <div className="overflow-hidden rounded-card-lg border border-border bg-card">
            {businessPagesFor(access)
              .filter((p) => p.href === '/operating-costs' || p.href === '/alpha')
              .map((p, i) => (
                <Link key={p.href} href={p.href} className={cn('flex items-center gap-3 px-5 py-4 transition-colors hover:bg-subtle', i > 0 && 'border-t border-border')}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold text-text-primary">{p.label}</span>
                    <span className="block text-[13px] text-text-muted">{p.sub}</span>
                  </span>
                  <ChevronRight size={18} className="text-text-muted" />
                </Link>
              ))}
          </div>
        </Section>
      )}

      {isAdmin && <TeamMembers currentUserId={profile.id} />}

      {isCeo && (
        <Section title="Invite a team member" sub="Invite-only: generate a secure sign-up link.">
          <div className="rounded-card-lg border border-border bg-card p-5">
            <InviteForm />

            {invites.length > 0 && (
              <div className="mt-6 border-t border-border pt-4">
                <h3 className="mb-1 text-[13px] font-semibold text-text-secondary">Recent invites</h3>
                <ul className="divide-y divide-border">
                  {invites.map((inv) => {
                    const expired = isPast(inv.expires_at)
                    const state = inv.used_at ? 'Used' : expired ? 'Expired' : 'Pending'
                    return (
                      <li key={inv.id} className="flex items-center gap-3 py-2.5 text-sm">
                        <span className="min-w-0 flex-1 truncate text-text-primary">{inv.email}</span>
                        {/* role 'admin' is CEO access; Admin / Trainers are invited as inspectors. */}
                        <span className="hidden text-text-secondary sm:inline">{inv.role === 'admin' ? 'CEO' : 'Inspector'}</span>
                        <span
                          className={cn(
                            'font-medium',
                            state === 'Used' ? 'text-pass' : state === 'Expired' ? 'text-text-muted' : 'text-attention',
                          )}
                        >
                          {state}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </div>
        </Section>
      )}

      <Section title="Preferences">
        <div className="rounded-card-lg border border-border bg-card p-5">
          <PreferencesForm />
        </div>
      </Section>

      <p className="text-center text-xs text-text-muted">
        Member since {format(new Date(profile.created_at), 'MMMM yyyy')} · Crescent Car Reports by Crescent Car Check
      </p>
    </div>
  )
}
