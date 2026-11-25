'use client'

import Link from 'next/link'
import { ArrowRight, CalendarDays, FileText, Megaphone, ReceiptText } from 'lucide-react'
import { dayLabel, highlightRanges, type Group, type ParsedQuery, type SearchResponse } from '@/lib/search'
import { cn } from '@/lib/utils'

export type Option = { kind: 'link'; key: string; href: string } | { kind: 'fill'; key: string; text: string }

type GroupKey = 'bookings' | 'reports' | 'inquiries' | 'invoices'
const ORDER: GroupKey[] = ['bookings', 'reports', 'inquiries', 'invoices']
const TITLE: Record<GroupKey, string> = { bookings: 'Bookings', reports: 'Reports', inquiries: 'Inquiries', invoices: 'Invoices' }
const PAGE: Record<GroupKey, string> = { bookings: 'Bookings', reports: 'Reports', inquiries: 'Inquiries', invoices: 'B2B accounts' }

const hrefOf = (g: GroupKey, item: { id: string; href?: string }) =>
  item.href ?? (g === 'bookings' ? `/bookings/${encodeURIComponent(item.id)}` : g === 'invoices' ? `/alpha/invoices/${encodeURIComponent(item.id)}` : '#')

/** Every keyboard stop, in the order ResultGroups renders them. */
export function flatten(res: SearchResponse): Option[] {
  const out: Option[] = []
  for (const g of ORDER) {
    const group = res[g] as Group<{ id: string; href?: string }>
    for (const item of group.items) out.push({ kind: 'link', key: `${g}:${item.id}`, href: hrefOf(g, item) })
    if (group.seeAll) out.push({ kind: 'link', key: `${g}:all`, href: group.seeAll })
  }
  return out
}

/** `text` with the parts the query matched marked. */
export function Hl({ text, q, mode = 'text' }: { text: string | null | undefined; q: ParsedQuery; mode?: 'text' | 'phone' }) {
  if (!text) return null
  const ranges = highlightRanges(text, q, mode)
  if (!ranges.length) return <>{text}</>
  const parts: React.ReactNode[] = []
  let at = 0
  ranges.forEach(([s, e], i) => {
    if (s > at) parts.push(text.slice(at, s))
    parts.push(
      <mark key={i} className="rounded-[3px] bg-accent/25 px-px text-text-primary">
        {text.slice(s, e)}
      </mark>,
    )
    at = e
  })
  if (at < text.length) parts.push(text.slice(at))
  return <>{parts}</>
}

type Tone = 'accent' | 'pass' | 'attention' | 'fail' | 'muted' | 'plain'
const TONE: Record<Tone, string> = {
  accent: 'border-accent/40 bg-accent-muted text-accent',
  pass: 'border-pass/30 bg-pass-muted text-pass',
  attention: 'border-attention/30 bg-attention-muted text-attention',
  fail: 'border-fail/30 bg-fail-muted text-fail',
  muted: 'border-border bg-surface text-text-muted',
  plain: 'border-border bg-surface text-text-secondary',
}
const BOOKING_TONE: Record<string, Tone> = {
  pending_payment: 'muted',
  paid_new: 'accent',
  time_confirmed: 'plain',
  inspection_in_progress: 'attention',
  report_sent: 'pass',
  cancelled: 'fail',
}
const REPORT_TONE: Record<string, Tone> = { draft: 'attention', completed: 'pass', archived: 'muted' }
const INQUIRY_TONE: Record<string, Tone> = { Open: 'accent', Booked: 'pass', Lost: 'muted' }
const INVOICE_TONE: Record<string, Tone> = { draft: 'muted', sent: 'attention', paid: 'pass' }

function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={cn('inline-flex shrink-0 items-center whitespace-nowrap rounded-tag border px-1.5 py-px text-[11px] font-semibold capitalize', TONE[tone])}>{children}</span>
}

/** "a · b · c" with empty parts dropped. */
function Facts({ children }: { children: React.ReactNode[] }) {
  const parts = children.filter((c) => c !== null && c !== false && c !== '' && c !== undefined)
  return (
    <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-text-secondary">
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && <span className="px-1 text-text-muted">·</span>}
          {p}
        </span>
      ))}
    </p>
  )
}

const dubaiTime = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'Asia/Dubai', hour: 'numeric', minute: '2-digit' })
const dubaiDate = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date(iso))

export function ResultGroups({
  res,
  q,
  listId,
  activeIdx,
  optionId,
  onHover,
  onLinkClick,
}: {
  res: SearchResponse
  q: ParsedQuery
  listId: string
  activeIdx: number
  optionId: (i: number) => string
  onHover: (i: number) => void
  onLinkClick: (e: React.MouseEvent) => void
}) {
  let n = 0
  const today = res.today

  const row = (key: string, href: string, icon: React.ReactNode, title: React.ReactNode, pill: React.ReactNode, facts: React.ReactNode[]) => {
    const i = n++
    return (
      <Link
        key={key}
        href={href}
        id={optionId(i)}
        role="option"
        aria-selected={i === activeIdx}
        tabIndex={-1}
        prefetch={false}
        onClick={onLinkClick}
        onMouseMove={() => i !== activeIdx && onHover(i)}
        className={cn('flex items-start gap-3 rounded-input px-3 py-2.5 outline-none', i === activeIdx ? 'bg-subtle' : 'hover:bg-subtle/60')}
      >
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface text-text-muted">{icon}</span>
        <span className="block min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <span className="min-w-0 truncate text-[14.5px] font-semibold leading-snug text-text-primary">{title}</span>
            {pill}
          </span>
          <Facts>{facts}</Facts>
        </span>
      </Link>
    )
  }

  const footer = (g: GroupKey, group: Group<unknown>) => {
    if (!group.seeAll) return null
    const i = n++
    const label = g === 'bookings' ? `Showing ${group.items.length} of ${group.total} · Open Bookings` : `See all ${group.total} in ${PAGE[g]}`
    return (
      <Link
        key={`${g}:all`}
        href={group.seeAll}
        id={optionId(i)}
        role="option"
        aria-selected={i === activeIdx}
        tabIndex={-1}
        prefetch={false}
        onClick={onLinkClick}
        onMouseMove={() => i !== activeIdx && onHover(i)}
        className={cn(
          'flex min-h-10 items-center justify-between gap-2 rounded-input px-3 text-[13px] font-medium text-text-secondary outline-none',
          i === activeIdx ? 'bg-subtle text-text-primary' : 'hover:bg-subtle/60',
        )}
      >
        <span>{label}</span>
        <ArrowRight size={14} aria-hidden />
      </Link>
    )
  }

  const section = (g: GroupKey, body: React.ReactNode[]) => {
    const group = res[g] as Group<unknown>
    if (!group.items.length) return null
    const headId = `${listId}-${g}`
    return (
      <div key={g} role="group" aria-labelledby={headId} className="pb-1.5">
        <div className="flex items-baseline justify-between px-3 pb-1 pt-2.5">
          <p id={headId} className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-muted">
            {TITLE[g]}
          </p>
          <p className="text-[11px] tabular-nums text-text-muted">{group.total}</p>
        </div>
        {body}
        {footer(g, group)}
      </div>
    )
  }

  const showPhone = !!q.phone

  return (
    <div role="listbox" id={listId} aria-label="Search results">
      {section(
        'bookings',
        res.bookings.items.map((b) =>
          row(
            `bookings:${b.id}`,
            hrefOf('bookings', b),
            <CalendarDays size={15} aria-hidden />,
            <Hl text={b.customer} q={q} />,
            <Pill tone={BOOKING_TONE[b.status] ?? 'plain'}>{b.statusLabel}</Pill>,
            [
              <span key="r" className="font-mono text-[12px] text-text-primary">
                <Hl text={b.id} q={q} />
              </span>,
              showPhone && b.phone ? (
                <span key="p" className="tabular-nums">
                  <Hl text={b.phone} q={q} mode="phone" />
                  {b.seller && <span className="ml-1 text-text-muted">(seller)</span>}
                </span>
              ) : null,
              b.car ? <Hl key="c" text={b.car} q={q} /> : null,
              b.plate && q.plate ? <Hl key="pl" text={b.plate} q={q} /> : null,
              <span key="d" className="tabular-nums">
                {[dayLabel(b.date, today), b.time].filter(Boolean).join(', ')}
              </span>,
              b.inspector,
            ],
          ),
        ),
      )}
      {section(
        'reports',
        res.reports.items.map((r) =>
          row(
            `reports:${r.id}`,
            r.href,
            <FileText size={15} aria-hidden />,
            <Hl text={r.car} q={q} />,
            <Pill tone={REPORT_TONE[r.status] ?? 'plain'}>{r.status}</Pill>,
            [
              <span key="r" className="font-mono text-[12px] text-text-primary">
                <Hl text={r.reference} q={q} />
              </span>,
              r.customer ? <Hl key="c" text={r.customer} q={q} /> : null,
              showPhone && r.phone ? (
                <span key="p" className="tabular-nums">
                  <Hl text={r.phone} q={q} mode="phone" />
                </span>
              ) : null,
              r.plate ? <Hl key="pl" text={r.plate} q={q} /> : null,
              r.date ? (
                <span key="d" className="tabular-nums">
                  {dayLabel(r.date, today)}
                </span>
              ) : (
                'Not inspected yet'
              ),
            ],
          ),
        ),
      )}
      {section(
        'inquiries',
        res.inquiries.items.map((i) =>
          row(
            `inquiries:${i.id}`,
            i.href,
            <Megaphone size={15} aria-hidden />,
            <span className="tabular-nums">
              <Hl text={i.phone} q={q} mode="phone" />
            </span>,
            <Pill tone={INQUIRY_TONE[i.status]}>{i.status}</Pill>,
            [i.source, i.contact, <span key="d" className="tabular-nums">{`${dayLabel(dubaiDate(i.receivedAt), today)}, ${dubaiTime(i.receivedAt)}`}</span>],
          ),
        ),
      )}
      {section(
        'invoices',
        res.invoices.items.map((v) =>
          row(
            `invoices:${v.id}`,
            hrefOf('invoices', v),
            <ReceiptText size={15} aria-hidden />,
            <span className="font-mono text-[13.5px]">
              <Hl text={v.number} q={q} />
            </span>,
            <Pill tone={INVOICE_TONE[v.status] ?? 'plain'}>{v.status}</Pill>,
            [v.customer, `Issued ${dayLabel(v.issuedOn, today)}`, <span key="t" className="tabular-nums">{`AED ${v.total.toLocaleString('en-US')}`}</span>],
          ),
        ),
      )}
    </div>
  )
}
