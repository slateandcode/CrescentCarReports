'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { AlertCircle, Plus, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { checkInquiryPhone, createInquiry } from '@/app/(app)/marketing/actions'
import type { PhoneCheck } from '@/lib/marketing'
import {
  CONTACT_LABEL,
  FOLLOW_UP_LABEL,
  SOCIAL,
  needsCallCheck,
  SOURCES,
  formatPhone,
  normalizePhone,
  sourceLabel,
  type AdAttribution,
  type ContactMethod,
  type FollowUp,
  type Source,
} from '@/lib/marketing-types'
import { Segmented } from './Segmented'

/**
 * "Log an inquiry" (Figma: quick-add card on desktop, bottom sheet on phones).
 * As the phone is typed it is checked for a duplicate inquiry (same source,
 * last 30 days) and for being a past customer, so one person never counts as
 * two leads.
 */


interface FormState {
  phone: string
  source: Source
  attribution: AdAttribution | null
  contact: ContactMethod
  /** Required for leads in the call check, as in the client's form — no default. */
  followUp: FollowUp | null
  note: string
}

const EMPTY: FormState = { phone: '', source: 'google', attribution: null, contact: 'whatsapp', followUp: null, note: '' }

const defaultAttribution = (source: Source): FormState['attribution'] => (SOCIAL.includes(source) ? 'paid' : null)

const SOURCE_OPTS = SOURCES.map((s) => ({ value: s.key, label: s.label, color: s.color }))
const ATTR_OPTS = [
  { value: 'paid' as const, label: 'Paid ad' },
  { value: 'organic' as const, label: 'Organic' },
  { value: 'unsure' as const, label: 'Not sure' },
]
const CONTACT_OPTS = (Object.keys(CONTACT_LABEL) as ContactMethod[]).map((k) => ({ value: k, label: CONTACT_LABEL[k] }))
const FU_OPTS: { value: FollowUp; label: string }[] = (['called', 'no_answer', 'prefers_whatsapp', 'not_called_other'] as FollowUp[]).map((k) => ({
  value: k,
  label: FOLLOW_UP_LABEL[k],
}))

function useInquiryForm(day: string | undefined, onSaved: () => void) {
  const router = useRouter()
  const [f, setF] = useState<FormState>(EMPTY)
  const [check, setCheck] = useState<PhoneCheck | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const norm = normalizePhone(f.phone)
  const social = SOCIAL.includes(f.source)
  // Paid-channel (Google / TikTok / Meta) WhatsApp / DM leads get the call-back question (needsCallCheck); phone-ins count as called.
  const askCall = needsCallCheck(f.source, f.contact)

  useEffect(() => {
    if (!norm) return
    let live = true
    const t = setTimeout(async () => {
      const r = await checkInquiryPhone(norm, f.source)
      if (live) setCheck(r)
    }, 350)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [norm, f.source])

  const set = (p: Partial<FormState>) => {
    setError(null)
    if ('phone' in p || 'source' in p) setCheck(null)
    // Picking TikTok / Meta pre-selects "Paid ad" (most of those leads come from ads); still changeable.
    if (p.source && !('attribution' in p)) p = { ...p, attribution: defaultAttribution(p.source) }
    setF((s) => ({ ...s, ...p }))
  }

  const submit = (force = false) => {
    if (!norm) return setError('Enter a valid phone number.')
    if (social && !f.attribution) return setError('Say whether it came from an ad.')
    if (askCall && !f.followUp) return setError('Select the call follow-up status.')
    if (askCall && f.followUp === 'not_called_other' && !f.note.trim()) return setError('Add a short reason for not calling.')
    if (check?.duplicate && !force) return setError('This number already inquired — update that inquiry or choose “Log anyway”.')
    start(async () => {
      const res = await createInquiry({
        phone: norm,
        source: f.source,
        adAttribution: social ? f.attribution : null,
        contactMethod: f.contact,
        followUp: askCall ? f.followUp : null,
        followUpNote: f.note,
        day,
        force,
      }).catch(() => ({ ok: false, error: 'Could not reach the server. Check your connection and try again.', duplicate: undefined }))
      if (!res.ok) {
        // The server found the duplicate first: show its notice with "Log anyway".
        if (res.duplicate) setCheck((c) => ({ returningInspections: c?.returningInspections ?? 0, duplicate: res.duplicate ?? null }))
        return setError(res.error ?? 'Could not save.')
      }
      setF({ ...EMPTY, source: f.source, attribution: defaultAttribution(f.source), contact: f.contact })
      setCheck(null)
      onSaved()
      router.refresh()
    })
  }
  return { f, set, norm, social, askCall, check: norm ? check : null, error, pending, submit }
}

function Notices({ check, onOpen, onForce }: { check: PhoneCheck | null; onOpen: (id: string) => void; onForce: () => void }) {
  if (!check) return null
  const d = check.duplicate
  return (
    <>
      {d && (
        <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-chart-2 bg-chart-2/15 px-3.5 py-2.5">
          <AlertCircle size={18} className="shrink-0 text-chart-2" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold text-text-primary">
              This number already inquired on{' '}
              {new Date(d.received_at).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Dubai' })} · {sourceLabel(d.source)} ·{' '}
              {d.follow_up ? FOLLOW_UP_LABEL[d.follow_up] : 'not called yet'}
            </p>
            <p className="text-xs text-text-secondary">Logging it again would count the same person twice.</p>
          </div>
          <button type="button" onClick={() => onOpen(d.id)} className="rounded-lg bg-chart-1 px-3 py-1.5 text-[12.5px] font-semibold text-card">
            Update that inquiry
          </button>
          <button type="button" onClick={onForce} className="text-[12.5px] font-semibold text-text-secondary hover:text-text-primary">
            Log anyway
          </button>
        </div>
      )}
      {check.returningInspections > 0 && (
        <p className="rounded-[10px] bg-chart-2/15 px-3.5 py-2 text-[12.5px] font-medium text-text-primary">
          <b className="font-semibold">Returning customer</b> · {check.returningInspections} past inspection{check.returningInspections > 1 ? 's' : ''}. It’s logged, but not counted as a new lead.
        </p>
      )}
    </>
  )
}

const Label = ({ children }: { children: React.ReactNode }) => (
  <span className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">{children}</span>
)

export function QuickAddInquiry({ day, isToday, autoFocus }: { day: string; isToday: boolean; autoFocus: boolean }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [sheet, setSheet] = useState(false)
  const phoneRef = useRef<HTMLInputElement>(null)
  const form = useInquiryForm(isToday ? undefined : day, () => {
    setSheet(false)
    phoneRef.current?.focus()
  })
  const openInquiry = (id: string) => {
    const q = new URLSearchParams(params.toString())
    q.set('open', id)
    q.delete('add')
    setSheet(false)
    router.push(`${pathname}?${q.toString()}`, { scroll: false })
  }

  // Esc closes the phone sheet.
  useEffect(() => {
    if (!sheet) return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && setSheet(false)
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [sheet])

  useEffect(() => {
    if (!autoFocus) return
    if (window.matchMedia('(min-width: 768px)').matches) {
      phoneRef.current?.focus()
      return
    }
    // ?add=1 on a phone (header "Log inquiry" link) opens the sheet after mount.
    const t = setTimeout(() => setSheet(true), 0)
    return () => clearTimeout(t)
  }, [autoFocus])

  const { f, set, social, askCall, check, error, pending, submit } = form
  const phoneHint = form.norm && f.phone.replace(/\D/g, '') !== form.norm ? formatPhone(form.norm) : null

  return (
    <>
      {/* Desktop card */}
      <form
        className="hidden rounded-card-lg border border-border bg-card p-5 md:block"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold text-text-primary">Log an inquiry{!isToday && <span className="font-medium text-text-secondary"> · back-logging to this day</span>}</h2>
          <span className="text-xs text-text-muted">Press Enter to save</span>
        </div>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-4">
          <label className="block">
            <Label>Phone / WhatsApp</Label>
            <span className="flex h-[42px] w-[210px] items-center gap-2 rounded-[10px] border border-border bg-card px-3 focus-within:border-chart-1 focus-within:ring-2 focus-within:ring-chart-1/20">
              <span className="text-[13px] font-semibold text-text-secondary">+971</span>
              <input
                ref={phoneRef}
                value={f.phone}
                onChange={(e) => set({ phone: e.target.value })}
                inputMode="tel"
                placeholder="50 123 4567"
                aria-label="Phone number"
                className="w-full self-stretch bg-transparent text-[13px] font-medium text-text-primary outline-none placeholder:text-text-muted"
              />
            </span>
          </label>
          <div>
            <Label>Source</Label>
            <Segmented label="Source" options={SOURCE_OPTS} value={f.source} onChange={(v) => set({ source: v })} />
          </div>
          {social && (
            <div>
              <Label>From an ad?</Label>
              <Segmented label="From an ad?" options={ATTR_OPTS} value={f.attribution} onChange={(v) => set({ attribution: v })} />
            </div>
          )}
          <div>
            <Label>Inquiry</Label>
            <Segmented label="Inquiry" options={CONTACT_OPTS} value={f.contact} onChange={(v) => set({ contact: v })} />
          </div>
          {askCall && (
            <div>
              <Label>Call follow-up</Label>
              <Segmented label="Call follow-up" options={FU_OPTS} value={f.followUp} onChange={(v) => set({ followUp: v })} />
            </div>
          )}
          {askCall && f.followUp === 'not_called_other' && (
            <label className="block">
              <Label>Reason</Label>
              <input value={f.note} onChange={(e) => set({ note: e.target.value })} placeholder="e.g. abroad until Monday" className="input-base h-[42px] min-h-0 w-[220px] py-0 text-[13px]" />
            </label>
          )}
          <button type="submit" disabled={pending} className="ml-auto inline-flex h-[42px] items-center rounded-[10px] bg-chart-1 px-[18px] text-[13px] font-semibold text-card disabled:opacity-60">
            {pending ? 'Saving…' : 'Add inquiry'}
          </button>
        </div>
        <div className="mt-3 space-y-2 empty:hidden">
          {phoneHint && <p className="text-xs text-text-secondary">Will save as {phoneHint}</p>}
          <Notices check={check} onOpen={openInquiry} onForce={() => submit(true)} />
          {error && <p className="text-[12.5px] font-medium text-fail">{error}</p>}
        </div>
      </form>

      {/* Phone: floating button + bottom sheet */}
      <button
        type="button"
        onClick={() => setSheet(true)}
        className="fixed bottom-24 right-4 z-30 inline-flex items-center gap-2 rounded-full bg-chart-2 px-5 py-3.5 text-[15px] font-bold text-[#103C3B] shadow-[0_6px_18px_rgba(0,0,0,0.22)] md:hidden"
      >
        <Plus size={18} strokeWidth={3} /> Log inquiry
      </button>
      {sheet && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal aria-label="Log an inquiry">
          <button type="button" aria-label="Close" className="absolute inset-0 bg-black/45" onClick={() => setSheet(false)} />
          <form
            className="absolute inset-x-0 bottom-0 max-h-[92dvh] animate-fade-in-up overflow-y-auto rounded-t-3xl bg-card px-5 pb-[max(1.75rem,env(safe-area-inset-bottom))] pt-2.5"
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border" />
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-[19px] font-semibold tracking-tight text-text-primary">Log an inquiry</h2>
              <button type="button" onClick={() => setSheet(false)} className="flex h-9 w-9 items-center justify-center rounded-full text-text-secondary" aria-label="Cancel">
                <X size={20} />
              </button>
            </div>
            <div className="space-y-[18px]">
              <label className="block">
                <Label>Phone / WhatsApp</Label>
                <span className="flex h-[50px] items-center gap-2.5 rounded-xl border-2 border-chart-1 bg-card px-3.5">
                  <span className="text-base font-semibold text-text-secondary">+971</span>
                  <input
                    value={f.phone}
                    onChange={(e) => set({ phone: e.target.value })}
                    inputMode="tel"
                    autoFocus
                    placeholder="50 123 4567"
                    aria-label="Phone number"
                    className="w-full self-stretch bg-transparent text-base font-medium text-text-primary outline-none placeholder:text-text-muted"
                  />
                </span>
              </label>
              <div>
                <Label>Source</Label>
                <Segmented pills label="Source" options={SOURCE_OPTS} value={f.source} onChange={(v) => set({ source: v })} />
              </div>
              {social && (
                <div>
                  <Label>From an ad?</Label>
                  <Segmented pills label="From an ad?" options={ATTR_OPTS} value={f.attribution} onChange={(v) => set({ attribution: v })} />
                </div>
              )}
              <div>
                <Label>Inquiry</Label>
                <Segmented pills label="Inquiry" options={CONTACT_OPTS} value={f.contact} onChange={(v) => set({ contact: v })} />
              </div>
              {askCall && (
                <div>
                  <Label>Call follow-up</Label>
                  <Segmented pills label="Call follow-up" options={FU_OPTS} value={f.followUp} onChange={(v) => set({ followUp: v })} />
                </div>
              )}
              {askCall && f.followUp === 'not_called_other' && (
                <input value={f.note} onChange={(e) => set({ note: e.target.value })} placeholder="Why not called?" className="input-base" aria-label="Reason" />
              )}
              <Notices check={check} onOpen={openInquiry} onForce={() => submit(true)} />
              {error && <p className="text-[13px] font-medium text-fail">{error}</p>}
              <button type="submit" disabled={pending} className={cn('w-full rounded-[14px] bg-chart-2 py-[15px] text-base font-bold text-[#103C3B]', pending && 'opacity-60')}>
                {pending ? 'Saving…' : 'Save inquiry'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  )
}
