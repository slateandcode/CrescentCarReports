'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { deleteInquiry } from '@/app/(app)/marketing/actions'
import { useDeferredDelete } from '@/components/ui/UndoToast'
import { CONTACT_LABEL, QUALITY_LABEL, formatPhone, sourceLabel, type InquiryView } from '@/lib/marketing-types'
import { InquiryDrawer } from './InquiryDrawer'

/** Inquiries matching a phone number on any day (opened from the app's search, `?q=`). */
export function InquiryResults({ q, inquiries, openId }: { q: string; inquiries: InquiryView[]; openId: string | null }) {
  const router = useRouter()
  const pathname = usePathname()
  const del = useDeferredDelete()
  const open = (id: string | null) => router.push(`${pathname}?q=${encodeURIComponent(q)}${id ? `&open=${encodeURIComponent(id)}` : ''}`, { scroll: false })
  const rows = inquiries.filter((i) => !del.isHidden(i.id))
  return (
    <div className="space-y-4">
      <p className="text-[13px] text-text-secondary">
        {rows.length} result{rows.length === 1 ? '' : 's'} for “{q}” across all days ·{' '}
        <Link href={pathname} className="font-semibold text-chart-1">
          Back to today
        </Link>
      </p>
      <section className="overflow-hidden rounded-card-lg border border-border bg-card">
        {rows.length === 0 && <p className="px-4 py-10 text-center text-[12.5px] text-text-secondary">No inquiries match that number.</p>}
        <ul className="divide-y divide-border">
          {rows.map((i) => (
            <li key={i.id}>
              <button type="button" onClick={() => open(i.id)} className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-3.5 text-left hover:bg-subtle/50">
                <span className="text-[15px] font-semibold tabular-nums text-text-primary">{formatPhone(i.phone)}</span>
                <span className="text-[12.5px] text-text-secondary">
                  {new Date(i.received_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dubai' })} · {sourceLabel(i.source)} · {CONTACT_LABEL[i.contact_method]}
                  {i.quality ? ` · ${QUALITY_LABEL[i.quality]}` : ''}
                </span>
                {i.notes && <span className="w-full truncate text-[12.5px] text-text-secondary">{i.notes}</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>
      {openId && !del.isHidden(openId) && (
        <InquiryDrawer
          key={openId}
          id={openId}
          onClose={() => open(null)}
          onDelete={(id, phone) => {
            open(null)
            del.remove(id, { label: formatPhone(phone), commit: () => deleteInquiry(id), onDone: () => router.refresh() })
          }}
        />
      )}
      {del.toast}
    </div>
  )
}
