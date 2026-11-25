'use client'

import { useState } from 'react'
import { Briefcase, Copy, Check, ShieldCheck, UserPlus, UserRound } from 'lucide-react'
import { createInvite } from '@/app/(app)/settings/actions'
import { Spinner } from '@/components/ui/Spinner'
import { cn } from '@/lib/utils'

/** 'manager' = Admin (like Khalid): an inspector with Admin switched on — the invite itself is an Inspector one. */
type InviteRole = 'inspector' | 'manager' | 'admin'

/**
 * Two choice cards instead of a native select (which drew an unstyled browser list).
 * role 'admin' is CEO-level access (payroll, P&L, Alaan) — said plainly so it isn't picked for an Admin / Trainer.
 */
const ROLES: { value: InviteRole; label: string; sub: string; Icon: typeof UserRound }[] = [
  { value: 'inspector', label: 'Inspector', sub: 'Own jobs, reports, cash and pay', Icon: UserRound },
  { value: 'manager', label: 'Admin', sub: 'Bookings, dispatch, cash · inspects too', Icon: Briefcase },
  { value: 'admin', label: 'CEO', sub: 'Full access — payroll, P&L, Alaan', Icon: ShieldCheck },
]

export function InviteForm() {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [invite, setInvite] = useState<{ url: string; email: string; asAdmin: boolean } | null>(null)
  const [copied, setCopied] = useState(false)
  const [role, setRole] = useState<InviteRole>('inspector')

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setInvite(null)
    // Keep the form: React clears e.currentTarget once the handler awaits.
    const form = e.currentTarget
    const result = await createInvite(new FormData(form)).catch(() => ({ ok: false as const, error: 'Could not reach the server. Try again.', url: '', email: '' }))
    setLoading(false)
    if (!result.ok) {
      setError(result.error || 'Could not create invite.')
      return
    }
    setInvite({ url: result.url || '', email: result.email || '', asAdmin: role === 'manager' })
    form.reset()
    setRole('inspector')
  }

  async function copy() {
    if (!invite) return
    try {
      await navigator.clipboard.writeText(invite.url)
    } catch {
      return // clipboard blocked (permissions / insecure context); the link stays visible to copy by hand
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="space-y-4">
      <form onSubmit={onSubmit} className="space-y-3">
        <input name="email" type="email" required placeholder="inspector@email.com" aria-label="Email" className="input-base" />
        {/* An Admin is invited as an Inspector; Admin is switched on from their member page once they've joined
            (the invite table only knows Inspector / CEO — storing "Admin" on the invite needs a database change). */}
        <input type="hidden" name="role" value={role === 'manager' ? 'inspector' : role} />
        <div role="radiogroup" aria-label="Role" className="grid grid-cols-1 gap-2">
          {ROLES.map(({ value, label, sub, Icon }) => {
            const on = role === value
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setRole(value)}
                className={cn(
                  'flex min-h-[60px] items-center gap-3 rounded-input border px-3.5 py-3 text-left transition-colors',
                  on ? 'border-accent bg-accent/10' : 'border-border bg-card hover:border-text-muted',
                )}
              >
                <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-full', on ? 'bg-accent/20 text-accent' : 'bg-subtle text-text-secondary')}>
                  <Icon size={17} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold text-text-primary">{label}</span>
                  <span className="block text-[12.5px] leading-snug text-text-secondary">{sub}</span>
                </span>
                <span aria-hidden className={cn('flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px]', on ? 'border-accent bg-accent' : 'border-text-muted')}>
                  {on && <Check size={11} strokeWidth={3.5} className="text-background" />}
                </span>
              </button>
            )
          })}
        </div>
        {role === 'manager' && (
          <p className="rounded-xl bg-subtle px-3.5 py-2.5 text-[12.5px] leading-snug text-text-secondary">
            Admins (like Khalid) join as an Inspector first — once they&rsquo;ve signed up, switch <span className="font-semibold text-text-primary">Admin</span> on from their member page.
          </p>
        )}
        {error && <p className="text-sm text-fail">{error}</p>}
        <button type="submit" disabled={loading} className="btn-primary">
          {loading ? <Spinner /> : <UserPlus size={18} />}
          Create invite link
        </button>
      </form>

      {invite && (
        <div className="rounded-input border border-pass/30 bg-pass-muted p-3">
          <p className="text-sm font-medium text-text-primary">
            Invite link for <span className="text-pass">{invite.email}</span> — share it securely. Expires in 7 days.
          </p>
          {invite.asAdmin && <p className="mt-1 text-[12.5px] text-text-secondary">After they sign up, open their member page and switch Admin on.</p>}
          <div className="mt-2 flex items-center gap-2">
            <input readOnly value={invite.url} className="input-base h-10 flex-1 text-xs" />
            <button onClick={copy} className="btn-secondary h-10 text-sm">
              {copied ? <Check size={15} className="text-pass" /> : <Copy size={15} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
