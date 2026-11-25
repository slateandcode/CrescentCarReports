'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, Loader2, MessageCircle } from 'lucide-react'
import { cn, normalizePhoneForWa } from '@/lib/utils'
import { markNoticeHandled } from '@/app/(app)/bookings/actions'
import type { NoticeView } from '@/lib/bookings-data'
import { NOTICE_TITLES } from '@/lib/customer-notices'
import { agoText } from './bits'

/**
 * Customer updates (v414, v591): ready-made messages for customers whose
 * unpaid time went to someone who paid first, or whose payment was stopped.
 * No WhatsApp API — "Open WhatsApp" fills the chat; "Mark handled" once sent.
 * Messages waiting to go out are the first thing on the board when there are any.
 */
export function CustomerUpdates({ notices, serverNow }: { notices: NoticeView[]; serverNow: number }) {
  if (!notices.length) return null
  return (
    // Shown only while there's a customer to tell (not part of v591's page) — in v591's panel style.
    <section className="overflow-hidden rounded-[13px] border border-chart-5/40 bg-card">
      <header className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-[var(--bk-rule)] bg-chart-5/[0.06] px-3 py-2">
        <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-text-primary">
          <span className="h-[7px] w-[7px] rounded-full bg-chart-5" />
          Customer updates to send
          <span className="rounded-full bg-chart-5/15 px-1.5 text-[11px] font-semibold tabular-nums">{notices.length}</span>
        </h3>
        <p className="text-[11px] text-[var(--bk-sum-label)]">Ready-made — send on WhatsApp, then mark handled.</p>
      </header>
      <ul className="divide-y divide-border">
        {notices.map((n) => (
          <Notice key={n.id} n={n} serverNow={serverNow} />
        ))}
      </ul>
    </section>
  )
}

function Notice({ n, serverNow }: { n: NoticeView; serverNow: number }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [full, setFull] = useState(false)
  const phone = normalizePhoneForWa(n.phone)
  return (
    // Phones: name, message, buttons stacked; wider screens put the buttons on the right of the message.
    <li className="flex flex-col gap-2.5 px-3 py-2.5 sm:flex-row sm:items-start sm:gap-5">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <Link href={`/bookings/${n.bookingId}`} className="-my-1.5 inline-block py-1.5 text-[14px] font-semibold text-text-primary hover:underline">
            {n.customer}
          </Link>
          <span className="text-[12px] text-text-secondary">
            {NOTICE_TITLES[n.kind]} · {agoText(n.createdAt, serverNow)}
          </span>
        </p>
        {/* The message itself, as it will read in WhatsApp — two lines until opened. */}
        <p className={cn('mt-1.5 max-w-3xl whitespace-pre-line border-l-2 border-chart-5/60 pl-3 text-[13px] leading-snug text-text-primary', !full && 'line-clamp-2')}>{n.message}</p>
        {n.message.length > 140 && (
          <button type="button" onClick={() => setFull(!full)} className="-mb-2 ml-3 min-h-9 text-[12px] font-semibold text-chart-1 hover:underline">
            {full ? 'Show less' : 'Read the whole message'}
          </button>
        )}
        {error && <p className="mt-1 text-[12px] font-medium text-fail">{error}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {phone && (
          <a
            href={`https://wa.me/${phone}?text=${encodeURIComponent(n.message)}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-[10px] bg-chart-2 px-3 text-[12.5px] font-semibold text-[#103C3B] hover:brightness-95"
          >
            <MessageCircle size={13} /> Open WhatsApp
          </a>
        )}
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null)
              const r = await markNoticeHandled(n.id).catch(() => ({ ok: false, error: 'Could not reach the server.' }))
              if (!r.ok) return setError(r.error ?? 'Could not save.')
              router.refresh()
            })
          }
          className="inline-flex min-h-9 items-center gap-1.5 rounded-[10px] border border-border px-3 text-[12.5px] font-semibold text-text-primary hover:bg-subtle disabled:opacity-60"
        >
          {pending ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Mark handled
        </button>
      </div>
    </li>
  )
}
