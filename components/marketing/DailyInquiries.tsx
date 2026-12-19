'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { cn } from '@/lib/utils'
import { createInquiry, deleteInquiry, rateInquiry, updateInquiryDetails, type MarketingResult } from '@/app/(app)/marketing/actions'
import { TopProgress } from '@/components/layout/LinkPending'
import { DatePicker, shiftDay } from '@/components/ui/DatePicker'
import { Select } from '@/components/ui/Select'
import { useDeferredDelete } from '@/components/ui/UndoToast'
import { BG } from '@/components/home/charts'
import {
  AD_CHANNELS,
  CONTACT_LABEL,
  QUALITIES,
  QUALITY_LABEL,
  SOURCES,
  formatPhone,
  normalizePhone,
  sourceLabel,
  type AdChannel,
  type ContactMethod,
  type InquiryView,
  type LeadQuality,
  type Source,
} from '@/lib/marketing-types'
import { InquiryDrawer } from './InquiryDrawer'

const CARD = 'rounded-card-lg border border-border bg-card'
const LABEL = 'mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-text-secondary'
const SOURCE_OPTS = AD_CHANNELS.map((c) => ({ value: c.key, label: c.key === 'meta' ? 'Meta / Instagram' : c.label }))
const METHOD_OPTS = (['whatsapp', 'call', 'tiktok_dm', 'instagram_dm'] as ContactMethod[]).map((k) => ({ value: k, label: CONTACT_LABEL[k] }))
const DOT: Record<AdChannel, string> = { google: 'bg-chart-1', tiktok: 'bg-text-primary', meta: 'bg-accent' }
const QUALITY_CHIP: Record<LeadQuality, string> = { good: 'bg-pass-muted text-pass', low_intent: 'bg-attention-muted text-attention', irrelevant: 'bg-fail-muted text-fail' }
const QUALITY_TEXT: Record<LeadQuality, string> = { good: 'text-pass', low_intent: 'text-attention', irrelevant: 'text-fail' }
const OFFLINE = { ok: false, error: 'Could not reach the server. Check your connection and try again.' } as const

const dayText = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' })
const count = (n: number) => `${n} ${n === 1 ? 'inquiry' : 'inquiries'}`

/** A rating or note changed on screen, before the page's own data catches up. */
type Local = { quality?: LeadQuality | null; notes?: string }

/**
 * "Daily inquiry report" (client handover, Dec 2026): one line to log a lead, the
 * day's count per source, then every lead numbered under its source with a rating
 * and a note, and the day's report ready to copy. The same screen for the CEO and
 * the admin. Tapping a number opens the inquiry's details.
 */
export function DailyInquiries({ inquiries: all, day, today, openId, autoFocus }: { inquiries: InquiryView[]; day: string; today: string; openId: string | null; autoFocus: boolean }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [loading, go] = useTransition()
  const [saving, save] = useTransition()
  const del = useDeferredDelete()
  const phoneRef = useRef<HTMLInputElement>(null)
  const [phone, setPhone] = useState('')
  const [source, setSource] = useState<AdChannel>('google')
  const [method, setMethod] = useState<ContactMethod>('whatsapp')
  const [error, setError] = useState<{ text: string; duplicate?: MarketingResult['duplicate'] } | null>(null)
  const [tab, setTab] = useState<AdChannel>('google')
  const [copied, setCopied] = useState(false)
  const [local, setLocal] = useState<Record<string, Local>>({})

  useEffect(() => {
    if (autoFocus) phoneRef.current?.focus()
  }, [autoFocus])
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2500)
    return () => clearTimeout(t)
  }, [copied])

  const url = (patch: Record<string, string | null>) => {
    const q = new URLSearchParams(params.toString())
    q.delete('add')
    for (const [k, v] of Object.entries(patch)) {
      if (v) q.set(k, v)
      else q.delete(k)
    }
    return `${pathname}${q.size ? `?${q}` : ''}`
  }
  const goDay = (d: string) => {
    if (d !== day && d <= today) go(() => router.push(url({ day: d === today ? null : d, open: null }), { scroll: false }))
  }
  const setOpen = (id: string | null) => router.push(url({ open: id }), { scroll: false })

  // Oldest first, so a lead keeps its number all day.
  const rows = all
    .filter((i) => !del.isHidden(i.id))
    .map((i) => ({ ...i, ...local[i.id] }))
    .sort((a, b) => a.received_at.localeCompare(b.received_at))
  const of = (s: Source) => rows.filter((i) => i.source === s)
  // A lead from a referral or another source can't be added here any more; older ones still show.
  const others = SOURCES.filter((s) => !AD_CHANNELS.some((c) => c.key === s.key) && of(s.key).length > 0)

  const add = (force = false) => {
    if (saving) return
    const norm = normalizePhone(phone)
    if (!norm) return setError({ text: phone.trim() ? 'Enter a valid phone number.' : 'Enter the customer phone / WhatsApp number.' })
    save(async () => {
      const r: MarketingResult = await createInquiry({ phone: norm, source, contactMethod: method, day, force }).catch(() => OFFLINE)
      if (!r.ok) return setError({ text: r.error ?? 'Could not save.', duplicate: r.duplicate })
      setPhone('')
      setError(null)
      setTab(source)
      phoneRef.current?.focus()
      router.refresh()
    })
  }
  const rate = async (i: InquiryView, q: LeadQuality) => {
    const before = i.quality ?? null
    const next = before === q ? null : q
    const put = (v: LeadQuality | null) => setLocal((l) => ({ ...l, [i.id]: { ...l[i.id], quality: v } }))
    put(next)
    const r: { ok: boolean; error?: string } = await rateInquiry(i.id, next).catch(() => OFFLINE)
    if (!r.ok) {
      put(before)
      setError({ text: r.error ?? 'Could not save the rating.' })
    }
  }
  const remove = (id: string, number: string) => {
    if (openId === id) setOpen(null)
    del.remove(id, { label: formatPhone(number), commit: () => deleteInquiry(id), onDone: () => router.refresh() })
  }

  const line = (i: InquiryView, n: number) =>
    `${n + 1}. ${formatPhone(i.phone)} — ${CONTACT_LABEL[i.contact_method]}${i.quality ? ` · ${QUALITY_LABEL[i.quality]}` : ''}${i.notes?.trim() ? ` · ${i.notes.replace(/\s+/g, ' ').trim()}` : ''}`
  const sections = [...AD_CHANNELS.map((c) => ({ key: c.key as Source, label: c.label })), ...others]
  const report = [
    `DAILY INQUIRY REPORT — ${dayText(day, { day: 'numeric', month: 'long', year: 'numeric' }).toUpperCase()}`,
    '',
    `Total inquiries: ${rows.length}`,
    ...sections.map((s) => `${s.label}: ${of(s.key).length}`),
    ...sections.flatMap((s) => ['', `${s.label.toUpperCase()} (${of(s.key).length})`, ...(of(s.key).length ? of(s.key).map(line) : ['No inquiries.'])]),
  ].join('\n')

  const list = (items: InquiryView[]) => (
    <ul className="divide-y divide-border">
      {items.map((i, n) => (
        <li key={i.id} className={cn('flex gap-3 px-4 py-4', openId === i.id && 'bg-subtle/50')}>
          <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-bold tabular-nums', i.quality ? QUALITY_CHIP[i.quality] : 'bg-subtle text-text-secondary')}>{n + 1}</span>
          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => setOpen(i.id)}
                  aria-label={`Open inquiry from ${formatPhone(i.phone)}`}
                  className="block max-w-full truncate text-left text-[15px] font-semibold leading-7 tabular-nums text-text-primary hover:underline"
                >
                  {formatPhone(i.phone)}
                </button>
                <p className="text-[12px] text-text-secondary">
                  {CONTACT_LABEL[i.contact_method]}
                  {i.is_returning && ' · Returning customer'}
                  {i.effective_outcome === 'booked' && <span className="font-semibold text-pass"> · Booked</span>}
                </p>
              </div>
              <button type="button" aria-label={`Delete inquiry from ${formatPhone(i.phone)}`} onClick={() => remove(i.id, i.phone)} className="-mr-1 h-7 w-7 shrink-0 rounded-lg text-text-muted hover:bg-fail-muted hover:text-fail">
                ×
              </button>
            </div>
            <div role="group" aria-label="How good was this lead?" className="mt-2.5 flex rounded-lg bg-subtle p-0.5">
              {QUALITIES.map((q) => (
                <button
                  key={q.key}
                  type="button"
                  aria-pressed={i.quality === q.key}
                  onClick={() => rate(i, q.key)}
                  className={cn('h-8 flex-1 rounded-md text-[11.5px]', i.quality === q.key ? cn('bg-card font-bold shadow-sm', QUALITY_TEXT[q.key]) : 'font-medium text-text-secondary hover:text-text-primary')}
                >
                  {q.label}
                </button>
              ))}
            </div>
            <Note key={i.id + (openId === i.id)} id={i.id} value={i.notes ?? ''} onSaved={(notes) => setLocal((l) => ({ ...l, [i.id]: { ...l[i.id], notes } }))} />
          </div>
        </li>
      ))}
    </ul>
  )

  return (
    <div className="space-y-4">
      {loading && <TopProgress />}
      <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
        <div>
          <h2 className="text-lg font-semibold text-text-primary">Daily inquiry report</h2>
          <p className="hidden text-[13px] text-text-secondary lg:block">Record each inquiry once, select where the customer came from.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-xl border border-border bg-card p-1">
            <button type="button" aria-label="Previous day" onClick={() => goDay(shiftDay(day, -1))} className="h-10 w-8 rounded-lg text-lg text-text-secondary hover:bg-subtle lg:w-10">
              ‹
            </button>
            <DatePicker
              value={day}
              max={today}
              label="Pick a date"
              onChange={goDay}
              display={dayText(day, { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '')}
              buttonClassName="h-10 min-w-[96px] justify-center border-transparent px-3 text-[14px] font-semibold hover:bg-subtle lg:min-w-[150px]"
            />
            <button type="button" aria-label="Next day" disabled={day >= today} onClick={() => goDay(shiftDay(day, 1))} className="h-10 w-8 rounded-lg text-lg text-text-secondary hover:bg-subtle disabled:opacity-30 lg:w-10">
              ›
            </button>
          </div>
          {(
            [
              ['Today', today],
              ['Yesterday', shiftDay(today, -1)],
            ] as const
          ).map(([l, d]) => (
            <button
              key={l}
              type="button"
              aria-pressed={day === d}
              onClick={() => goDay(d)}
              className={cn('h-12 rounded-xl border px-2.5 text-[13px] font-semibold lg:px-4', day === d ? 'border-accent bg-accent text-black' : 'border-border bg-card text-text-secondary')}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      <form
        className={cn(CARD, 'p-4')}
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <div className="grid grid-cols-2 items-end gap-3 lg:grid-cols-[1.6fr_1fr_1fr_auto]">
          <label className="col-span-2 lg:col-span-1">
            <span className={LABEL}>Phone / WhatsApp</span>
            <input
              ref={phoneRef}
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value)
                setError(null)
              }}
              inputMode="tel"
              autoComplete="off"
              placeholder="+971 50 123 4567"
              aria-label="Phone number"
              className="input-base text-sm"
            />
          </label>
          <div className="min-w-0">
            <span className={LABEL}>Source</span>
            <Select
              label="Source"
              value={source}
              options={SOURCE_OPTS}
              onChange={(v) => {
                setSource(v)
                setError(null)
              }}
              buttonClassName="h-11 text-sm"
            />
          </div>
          <div className="min-w-0">
            <span className={LABEL}>Inquiry</span>
            <Select label="Inquiry" value={method} options={METHOD_OPTS} onChange={setMethod} buttonClassName="h-11 text-sm" />
          </div>
          <button type="submit" disabled={saving} className="btn-primary col-span-2 h-11 px-4 text-sm lg:col-span-1">
            {saving ? 'Saving…' : '+ Add inquiry'}
          </button>
        </div>
        {error && (
          <div role="alert" className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] font-medium text-fail">
            <p>
              {error.text}
              {error.duplicate && ` (${dayText(error.duplicate.received_at.slice(0, 10), { day: 'numeric', month: 'short' })}, ${sourceLabel(error.duplicate.source)})`}
            </p>
            {error.duplicate && (
              <>
                <button type="button" onClick={() => setOpen(error.duplicate!.id)} className="min-h-9 font-semibold text-text-primary underline underline-offset-2">
                  Open that inquiry
                </button>
                <button type="button" disabled={saving} onClick={() => add(true)} className="min-h-9 font-semibold text-text-secondary underline underline-offset-2">
                  Log it anyway
                </button>
              </>
            )}
          </div>
        )}
      </form>

      <div className="hidden grid-cols-4 gap-3 lg:grid">
        {[['Total inquiries', rows.length] as const, ...AD_CHANNELS.map((c) => [`${c.label} inquiries`, of(c.key).length] as const)].map(([l, n]) => (
          <div key={l} className={cn(CARD, 'px-4 py-3')}>
            <p className="text-[12.5px] text-text-secondary">{l}</p>
            <p className="text-[24px] font-semibold tabular-nums text-text-primary">{n}</p>
          </div>
        ))}
      </div>

      <div role="tablist" aria-label="Source" className={cn(CARD, 'grid grid-cols-3 gap-1 p-1.5 lg:hidden')}>
        {AD_CHANNELS.map((c) => (
          <button key={c.key} type="button" role="tab" aria-selected={tab === c.key} onClick={() => setTab(c.key)} className={cn('h-11 rounded-xl text-[13.5px] font-semibold', tab === c.key ? 'bg-accent text-black' : 'text-text-secondary')}>
            {c.label} <span className="ml-1 tabular-nums opacity-70">{of(c.key).length}</span>
          </button>
        ))}
      </div>

      <div className={cn('grid items-start gap-3 transition-opacity lg:grid-cols-3', loading && 'opacity-60')}>
        {AD_CHANNELS.map((c) => (
          <section key={c.key} aria-label={`${c.label} inquiries`} className={cn(CARD, 'overflow-hidden lg:block', tab !== c.key && 'hidden')}>
            <div className="hidden items-center gap-2 border-b border-border px-4 py-3 lg:flex">
              <span aria-hidden className={cn('h-2 w-2 rounded-full', DOT[c.key])} />
              <h3 className="text-[15px] font-semibold text-text-primary">{c.label}</h3>
              <span className="ml-auto text-[12px] text-text-secondary">{count(of(c.key).length)}</span>
            </div>
            {of(c.key).length === 0 ? <p className="px-4 py-10 text-center text-[12.5px] text-text-secondary">No {c.label} inquiries recorded.</p> : list(of(c.key))}
          </section>
        ))}
        {others.map((s) => (
          <section key={s.key} aria-label={`${s.label} inquiries`} className={cn(CARD, 'overflow-hidden')}>
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
              <span aria-hidden className={cn('h-2 w-2 rounded-full', s.color ? BG[s.color] : 'bg-text-muted')} />
              <h3 className="text-[15px] font-semibold text-text-primary">{s.label}</h3>
              <span className="ml-auto text-[12px] text-text-secondary">{count(of(s.key).length)}</span>
            </div>
            {list(of(s.key))}
          </section>
        ))}
      </div>

      {rows.length > 0 && (
        <section className={cn(CARD, 'flex flex-wrap items-center justify-between gap-3 p-4')}>
          <div>
            <h3 className="text-[15px] font-semibold text-text-primary">Daily inquiry report</h3>
            <p className="text-[12px] text-text-secondary">Google, TikTok and Meta together.</p>
          </div>
          <button
            type="button"
            onClick={() =>
              navigator.clipboard
                .writeText(report)
                .then(() => setCopied(true))
                .catch(() => setError({ text: 'Copying was blocked. Select the text below instead.' }))
            }
            className="btn-primary h-10 px-4 text-sm"
          >
            {copied ? 'Copied' : 'Copy report'}
          </button>
          <pre className="w-full whitespace-pre-wrap rounded-xl bg-surface p-3 font-sans text-[12.5px] leading-relaxed text-text-secondary [overflow-wrap:anywhere]">{report}</pre>
        </section>
      )}

      {openId && !del.isHidden(openId) && (
        <InquiryDrawer
          key={openId}
          id={openId}
          onClose={() => {
            // Notes and source may have changed in there: show the saved values again.
            setLocal(({ [openId]: _, ...rest }) => rest)
            setOpen(null)
            router.refresh()
          }}
          onDelete={remove}
        />
      )}
      {del.toast}
    </div>
  )
}

/** The note under a lead: saves itself a moment after the last key, and on leaving the field or the page. */
function Note({ id, value, onSaved }: { id: string; value: string; onSaved: (v: string) => void }) {
  // While it's being edited the typed text shows; otherwise whatever is saved.
  const [draft, setDraft] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const job = useRef<{ timer: ReturnType<typeof setTimeout>; text: string } | null>(null)
  const text = draft ?? value

  const push = async (v: string) => {
    if (job.current) clearTimeout(job.current.timer)
    job.current = null
    if (v === value) return setFailed(false)
    const r: { ok: boolean } = await updateInquiryDetails(id, { notes: v }).catch(() => OFFLINE)
    setFailed(!r.ok)
    if (!r.ok) return
    onSaved(v)
    // Nothing typed since: back to showing the saved note.
    setDraft((d) => (d === v ? null : d))
  }
  useEffect(() => {
    const flush = () => {
      if (!job.current) return
      clearTimeout(job.current.timer)
      const { text: t } = job.current
      job.current = null
      void updateInquiryDetails(id, { notes: t }).catch(() => {})
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [id])
  return (
    <>
      <textarea
        aria-label="Note about this lead"
        rows={text.length > 34 ? 2 : 1}
        value={text}
        maxLength={2000}
        placeholder="Add a note…"
        onChange={(e) => {
          const v = e.target.value
          setDraft(v)
          if (job.current) clearTimeout(job.current.timer)
          job.current = { text: v, timer: setTimeout(() => void push(v), 700) }
        }}
        onBlur={() => draft !== null && void push(draft)}
        className="mt-2 block w-full resize-none border-0 border-b border-transparent bg-transparent p-0 text-[12.5px] leading-snug text-text-primary outline-none placeholder:text-text-muted focus:border-accent"
      />
      {failed && <p className="mt-1 text-[11.5px] font-medium text-fail">Not saved. Check your connection and edit it again.</p>}
    </>
  )
}
