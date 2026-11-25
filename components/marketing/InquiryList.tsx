'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Check, ChevronDown, MoreHorizontal, Phone } from 'lucide-react'
import { cn, normalizePhoneForWa } from '@/lib/utils'
import { BG } from '@/components/home/charts'
import { deleteInquiry, logFollowUp } from '@/app/(app)/marketing/actions'
import { useDeferredDelete } from '@/components/ui/UndoToast'
import {
  ATTRIBUTION_LABEL,
  CONTACT_LABEL,
  FOLLOW_UP_COLOR,
  FOLLOW_UP_LABEL,
  LOST_LABEL,
  SOURCES,
  needsCallCheck,
  formatPhone,
  sourceColor,
  sourceLabel,
  type FollowUp,
  type InquiryView,
  type Source,
} from '@/lib/marketing-types'
import { InquiryDrawer } from './InquiryDrawer'

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' })
const dayShort = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dubai' })

/**
 * Inquiry log: table on desktop, cards on phones. Row click opens the drawer (?open=id).
 * Deleting from the drawer closes it and hides the row with a 6 s Undo; the
 * delete is sent when that window closes (or at once if the page is left).
 */
export function InquiryList({ inquiries: all, openId, showDate }: { inquiries: InquiryView[]; openId: string | null; showDate: boolean }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const del = useDeferredDelete()
  const setOpen = (id: string | null) => {
    const q = new URLSearchParams(params.toString())
    if (id) q.set('open', id)
    else q.delete('open')
    router.push(`${pathname}${q.size ? `?${q}` : ''}`, { scroll: false })
  }
  const remove = (id: string, phone: string) => {
    setOpen(null)
    del.remove(id, { label: formatPhone(phone), commit: () => deleteInquiry(id), onDone: () => router.refresh() })
  }
  const inquiries = all.filter((i) => !del.isHidden(i.id))
  const total = inquiries.length

  if (!total) {
    return (
      <div className="rounded-card-lg border border-dashed border-border bg-card px-6 py-12 text-center">
        <p className="text-sm font-semibold text-text-primary">No inquiries here yet</p>
        <p className="mt-1 text-[13px] text-text-secondary">Log one above as soon as a WhatsApp or call comes in.</p>
        {del.toast}
      </div>
    )
  }

  return (
    <>
      {/* Desktop table. Every cell keeps padding on its right, so when the table is squeezed
          (it can't scroll sideways — the follow-up menu has to overflow it) the # and Time
          columns shrink to their content but never run together ("215:57"). The wider cells
          wrap instead (Returning chip, booking id, lost reason). */}
      <div className="hidden overflow-visible rounded-card-lg border border-border bg-card md:block">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="bg-subtle/50 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
              <th className="w-12 whitespace-nowrap rounded-tl-card-lg py-2.5 pl-[18px] pr-3">#</th>
              <th className="w-[76px] whitespace-nowrap py-2.5 pr-4">{showDate ? 'When' : 'Time'}</th>
              <th className="py-2.5 pr-3">Phone · via</th>
              <th className="py-2.5 pr-3">Source</th>
              <th className="py-2.5 pr-3">Call follow-up</th>
              <th className="py-2.5 pr-3 lg:rounded-tr-card-lg xl:rounded-none">Outcome</th>
              {/* The "···" hint is decoration (the whole row opens); it gives way on laptops where the list sits beside the day summary. */}
              <th className="w-10 rounded-tr-card-lg lg:hidden xl:table-cell" />
            </tr>
          </thead>
          <tbody>
            {inquiries.map((i, idx) => (
              <tr
                key={i.id}
                onClick={() => setOpen(i.id)}
                // Keyboard: Tab to a row, Enter / Space opens it (the controls inside keep their own keys).
                tabIndex={0}
                aria-label={`Open inquiry from ${formatPhone(i.phone)}`}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault()
                    setOpen(i.id)
                  }
                }}
                className={cn(
                  'cursor-pointer border-t border-border outline-none transition-colors hover:bg-subtle/40 focus-visible:bg-subtle/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-chart-1/50',
                  openId === i.id && 'bg-teal-soft/[0.07]',
                )}
              >
                <td className="whitespace-nowrap py-3 pl-[18px] pr-3 text-xs font-medium text-text-secondary tabular-nums">{total - idx}</td>
                <td className="whitespace-nowrap py-3 pr-4 font-medium text-text-secondary tabular-nums">
                  {showDate && <span className="block text-[11px] font-medium text-text-secondary">{dayShort(i.received_at)}</span>}
                  {time(i.received_at)}
                </td>
                <td className="py-3 pr-3">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="flex items-center gap-2 whitespace-nowrap">
                      <span className="font-medium text-text-primary tabular-nums">{formatPhone(i.phone)}</span>
                      <WaLink phone={i.phone} />
                    </span>
                    {i.is_returning && <span className="whitespace-nowrap rounded-full bg-chart-2/15 px-2 py-0.5 text-[11px] font-semibold text-text-primary">Returning</span>}
                  </span>
                  <span className="text-xs text-text-secondary">via {CONTACT_LABEL[i.contact_method]}</span>
                </td>
                <td className="py-3 pr-3">
                  <SourceChip i={i} stacked />
                </td>
                <td className="py-3 pr-3" onClick={(e) => e.stopPropagation()}>
                  {tracked(i) ? <FollowUpMenu inquiry={i} /> : <NoCheck i={i} />}
                </td>
                <td className="py-3 pr-3">
                  <OutcomeCell i={i} />
                </td>
                <td className="py-3 pr-3 text-text-muted lg:hidden xl:table-cell">
                  <MoreHorizontal size={16} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="border-t border-border px-[18px] py-3 text-xs text-text-secondary" title="“Booked” fills in automatically when the same phone pays for a job">
          Click a row to open the full inquiry
        </p>
      </div>

      {/* Phone cards */}
      <div className="space-y-2.5 md:hidden">
        {inquiries.map((i) => (
          <div key={i.id} className="rounded-2xl border border-border bg-card p-3.5" onClick={() => setOpen(i.id)}>
            <div className="flex items-center gap-2">
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-text-primary tabular-nums">{formatPhone(i.phone)}</p>
                <p className="text-xs text-text-secondary">
                  {showDate ? `${dayShort(i.received_at)} · ` : ''}
                  {time(i.received_at)} · {CONTACT_LABEL[i.contact_method]}
                </p>
              </div>
              <div className="ml-auto flex gap-2" onClick={(e) => e.stopPropagation()}>
                <a href={`https://wa.me/${normalizePhoneForWa(i.phone)}`} target="_blank" rel="noreferrer" className="flex h-[38px] items-center rounded-[10px] bg-subtle px-3 text-xs font-bold text-chart-positive">
                  WA
                </a>
                <a href={`tel:+${i.phone}`} className="flex h-[38px] items-center gap-1 rounded-[10px] bg-subtle px-3 text-xs font-bold text-text-primary">
                  <Phone size={13} /> Call
                </a>
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <SourceChip i={i} />
              {i.is_returning && <span className="rounded-full bg-chart-2/15 px-2 py-0.5 text-[11px] font-semibold text-text-primary">Returning</span>}
              <OutcomeCell i={i} />
            </div>
            <div className="mt-3" onClick={(e) => e.stopPropagation()}>
              {!tracked(i) ? (
                <NoCheck i={i} />
              ) : i.follow_up === null && i.effective_outcome === 'open' ? <QuickFollowUp id={i.id} /> : (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-text-secondary">Follow-up:</span>
                  <FollowUpMenu inquiry={i} />
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {openId && !del.isHidden(openId) && <InquiryDrawer id={openId} onClose={() => setOpen(null)} onDelete={remove} />}
      {del.toast}
    </>
  )
}

/**
 * The day's inquiries one column per channel (client mockup v515 "Daily inquiries"):
 * Google | TikTok | Meta always, Referral / Other only when they have entries. Each row
 * is #, phone, how they got in touch and the call status; a row opens the drawer
 * (edit / delete with Undo), as the table does. Phones: the columns stack.
 */
export function InquiryColumns({ inquiries: all, openId }: { inquiries: InquiryView[]; openId: string | null }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const del = useDeferredDelete()
  const setOpen = (id: string | null) => {
    const q = new URLSearchParams(params.toString())
    if (id) q.set('open', id)
    else q.delete('open')
    router.push(`${pathname}${q.size ? `?${q}` : ''}`, { scroll: false })
  }
  const remove = (id: string, phone: string) => {
    setOpen(null)
    del.remove(id, { label: formatPhone(phone), commit: () => deleteInquiry(id), onDone: () => router.refresh() })
  }
  const inquiries = all.filter((i) => !del.isHidden(i.id))
  const columns = SOURCES.map((s) => ({ ...s, rows: inquiries.filter((i) => i.source === s.key) })).filter((c) => AD_SOURCES.includes(c.key) || c.rows.length > 0)

  return (
    <>
      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {columns.map((c) => (
          <section key={c.key} aria-label={`${c.label} inquiries`} className="min-w-0 rounded-card-lg border border-border bg-card">
            <header className="flex items-baseline gap-2 border-b border-border px-4 py-3">
              <span className={cn('h-2 w-2 shrink-0 self-center rounded-full', c.color ? BG[c.color] : 'bg-text-muted')} />
              <h3 className="text-[15px] font-semibold text-text-primary">{c.label}</h3>
              <span className="ml-auto text-[12.5px] tabular-nums text-text-secondary">
                {c.rows.length} {c.rows.length === 1 ? 'inquiry' : 'inquiries'}
              </span>
            </header>
            {c.rows.length === 0 ? (
              <p className="px-4 py-5 text-[13px] text-text-secondary">None this day</p>
            ) : (
              <ol className="divide-y divide-border">
                {c.rows.map((i, idx) => (
                  <li
                    key={i.id}
                    onClick={() => setOpen(i.id)}
                    tabIndex={0}
                    aria-label={`Open inquiry from ${formatPhone(i.phone)}`}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        setOpen(i.id)
                      }
                    }}
                    className={cn(
                      'flex cursor-pointer flex-wrap items-start gap-x-2.5 gap-y-2 px-4 py-2.5 outline-none transition-colors last:rounded-b-card-lg hover:bg-subtle/40 focus-visible:bg-subtle/60',
                      openId === i.id && 'bg-teal-soft/[0.07]',
                    )}
                  >
                    <span className="w-5 shrink-0 pt-px text-xs font-medium text-text-secondary tabular-nums">{c.rows.length - idx}</span>
                    {/* Never narrower than the number: the status chip wraps under it instead of over it. */}
                    <div className="min-w-[10.5rem] flex-1">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="whitespace-nowrap text-[14px] font-semibold text-text-primary tabular-nums">{formatPhone(i.phone)}</span>
                        <WaLink phone={i.phone} />
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] text-text-secondary">
                        <span className="tabular-nums">{time(i.received_at)}</span>·<span>{CONTACT_LABEL[i.contact_method]}</span>
                        {i.ad_attribution && <>· <span>{ATTRIBUTION_LABEL[i.ad_attribution]}</span></>}
                        {i.is_returning && <span className="rounded-full bg-chart-2/15 px-1.5 text-[11px] font-semibold text-text-primary">Returning</span>}
                        {i.effective_outcome !== 'open' && <OutcomeCell i={i} />}
                      </p>
                    </div>
                    <div className="ml-auto shrink-0" onClick={(e) => e.stopPropagation()}>
                      {tracked(i) ? <FollowUpMenu inquiry={i} tinted align="right" /> : <NoCheck i={i} />}
                    </div>
                    {/* Phones: one tap logs the call result, as on the old cards. */}
                    {tracked(i) && i.follow_up === null && i.effective_outcome === 'open' && (
                      <div className="w-full pl-[30px] md:hidden" onClick={(e) => e.stopPropagation()}>
                        <QuickFollowUp id={i.id} />
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
        ))}
      </div>
      {openId && !del.isHidden(openId) && <InquiryDrawer id={openId} onClose={() => setOpen(null)} onDelete={remove} />}
      {del.toast}
    </>
  )
}

/** The three ad channels always get a column, even on a quiet day. */
const AD_SOURCES: Source[] = ['google', 'tiktok', 'meta']

/** Call status as the client colours it: called = good, no answer = neutral, not called = needs doing. */
const STATUS_TINT = (f: FollowUp | null) =>
  f === 'called' ? 'bg-pass-muted text-pass' : f === 'no_answer' ? 'bg-subtle text-text-primary' : 'bg-attention-muted text-attention'

function WaLink({ phone }: { phone: string }) {
  return (
    <a
      href={`https://wa.me/${normalizePhoneForWa(phone)}`}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => e.stopPropagation()}
      title="Open WhatsApp chat"
      // The badge stays small; the link around it is a 36px tap target (negative margins keep the row as it was).
      className="group -mx-1.5 -my-2.5 inline-flex min-h-9 items-center px-1.5"
    >
      <span className="rounded-md border border-chart-positive px-1.5 py-px text-[9.5px] font-bold text-chart-positive group-hover:bg-chart-positive/10">WA</span>
    </a>
  )
}

function SourceChip({ i, stacked }: { i: InquiryView; stacked?: boolean }) {
  const c = sourceColor(i.source)
  return (
    <span className={cn('inline-flex whitespace-nowrap', stacked ? 'flex-col items-start gap-0.5' : 'items-center gap-1.5')}>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-2 py-[3px] text-[11.5px] font-semibold text-text-primary">
        <span className={cn('h-1.5 w-1.5 rounded-full', c ? BG[c] : 'bg-text-muted')} />
        {sourceLabel(i.source)}
      </span>
      {i.ad_attribution && <span className="text-[11.5px] font-medium text-text-secondary">{ATTRIBUTION_LABEL[i.ad_attribution]}</span>}
    </span>
  )
}

/** The status pill, then its detail (booking id / lost reason) — the detail wraps under it when the column is narrow. */
function OutcomeCell({ i }: { i: InquiryView }) {
  if (i.effective_outcome === 'booked')
    return (
      <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-teal-soft/10 px-2 py-[3px] text-[11.5px] font-semibold text-chart-1">
          <span className="h-1.5 w-1.5 rounded-full bg-chart-1" />
          Booked
        </span>
        {i.matched_booking && <span className="whitespace-nowrap text-[11.5px] font-medium text-text-secondary tabular-nums">{i.matched_booking.id}</span>}
      </span>
    )
  if (i.effective_outcome === 'lost')
    return (
      <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <span className="rounded-full bg-subtle px-2 py-[3px] text-[11.5px] font-semibold text-text-secondary">Lost</span>
        {i.lost_reason && <span className="whitespace-nowrap text-[11.5px] text-text-secondary">{LOST_LABEL[i.lost_reason]}</span>}
      </span>
    )
  return <span className="text-[12.5px] font-medium text-text-secondary">Open</span>
}

const FU_KEYS: FollowUp[] = ['called', 'no_answer', 'prefers_whatsapp', 'not_called_other']

/** Inline follow-up dropdown. Every pick is saved as a new call attempt. */
/** Shows a call-back control: leads in the check (needsCallCheck), or any lead a call was already logged on. */
const tracked = (i: InquiryView) => needsCallCheck(i.source, i.contact_method) || i.follow_up !== null

function NoCheck({ i }: { i: InquiryView }) {
  return <span className="text-xs text-text-secondary">{i.contact_method === 'call' ? 'Phoned in' : '–'}</span>
}

/** `tinted`: the button wears the status colour (Daily inquiries columns). `align`: which edge the menu opens from. */
function FollowUpMenu({ inquiry, tinted = false, align = 'left' }: { inquiry: InquiryView; tinted?: boolean; align?: 'left' | 'right' }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [other, setOther] = useState(false)
  const [note, setNote] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const ref = useRef<HTMLDivElement>(null)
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

  const save = (f: FollowUp, n?: string) =>
    start(async () => {
      const r = await logFollowUp(inquiry.id, f, n)
      if (!r.ok) return setErr(r.error ?? 'Could not save')
      setOpen(false)
      setOther(false)
      setNote('')
      router.refresh()
    })

  const f = inquiry.follow_up
  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o)
          setErr(null)
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        // The pill keeps its size; the button around it is a 36px tap target.
        className={cn('-my-[5px] inline-flex min-h-9 items-center', pending && 'opacity-60')}
      >
        <span
          className={cn(
            'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-[11.5px] font-semibold',
            tinted ? STATUS_TINT(f) : f ? 'bg-subtle text-text-primary' : 'bg-chart-2/15 text-text-primary',
          )}
        >
          {!tinted && <span className={cn('h-1.5 w-1.5 rounded-full', f ? BG[FOLLOW_UP_COLOR[f]] : 'bg-chart-2')} />}
          {f ? FOLLOW_UP_LABEL[f] : 'Not called yet'}
          <ChevronDown size={11} className="text-text-muted" />
        </span>
      </button>
      {open && (
        <div role="menu" className={cn('absolute top-full z-20', align === 'right' ? 'right-0' : 'left-0', 'mt-1.5 w-64 animate-scale-in rounded-xl border border-border bg-card p-1.5 shadow-[0_8px_24px_rgba(13,26,26,0.16)]')}>
          {FU_KEYS.map((k) =>
            k === 'not_called_other' && other ? (
              <form
                key={k}
                className="space-y-1.5 p-1.5"
                onSubmit={(e) => {
                  e.preventDefault()
                  save(k, note)
                }}
              >
                <input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why not called?" className="input-base min-h-0 py-2 text-[13px]" />
                <button type="submit" disabled={pending || !note.trim()} className="w-full rounded-lg bg-chart-1 py-1.5 text-[12.5px] font-semibold text-card disabled:opacity-50">
                  Save reason
                </button>
              </form>
            ) : (
              <button
                key={k}
                type="button"
                role="menuitem"
                disabled={pending}
                onClick={() => (k === 'not_called_other' ? setOther(true) : save(k))}
                className={cn('flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-subtle', f === k && 'bg-subtle font-semibold')}
              >
                <span className={cn('h-[7px] w-[7px] rounded-full', BG[FOLLOW_UP_COLOR[k]])} />
                <span className="flex-1">{k === 'not_called_other' ? `${FOLLOW_UP_LABEL[k]}…` : FOLLOW_UP_LABEL[k]}</span>
                {f === k && <Check size={13} className="text-chart-1" />}
              </button>
            ),
          )}
          <p className="mt-1 border-t border-border px-2.5 pb-1 pt-2 text-[11px] text-text-muted">{err ?? 'Each change is saved as a call attempt'}</p>
        </div>
      )}
    </div>
  )
}

/** Phone cards: one tap logs the call result. */
function QuickFollowUp({ id }: { id: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const opts: [FollowUp, string][] = [
    ['called', 'Called'],
    ['no_answer', 'No answer'],
    ['prefers_whatsapp', 'Prefers WA'],
  ]
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {opts.map(([k, l]) => (
        <button
          key={k}
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null)
              const r = await logFollowUp(id, k).catch(() => ({ ok: false, error: 'Could not reach the server. Check your connection and try again.' }))
              if (!r.ok) return setError(r.error ?? 'Could not save.')
              router.refresh()
            })
          }
          className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-[10px] border border-border bg-card text-[12.5px] font-semibold text-text-primary disabled:opacity-60"
        >
          <span className={cn('h-[7px] w-[7px] rounded-full', BG[FOLLOW_UP_COLOR[k]])} />
          {l}
        </button>
      ))}
      {error && <p className="col-span-3 text-[12px] text-fail">{error}</p>}
    </div>
  )
}
