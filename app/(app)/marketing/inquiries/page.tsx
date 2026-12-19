import Link from 'next/link'
import { CircleAlert } from 'lucide-react'
import { isCeo, requireAdmin } from '@/lib/auth'
import { dubaiToday, dueHalves, getFirstMarketingMonth, getInquiriesForDay, getSpendHalves, isValidDay, searchInquiries } from '@/lib/marketing'
import { halfName, lateText } from '@/lib/marketing-halves'
import { loadPeriod } from '@/lib/overview'
import { MarketingHeader } from '@/components/marketing/ui'
import { DailyInquiries } from '@/components/marketing/DailyInquiries'
import { InquiryResults } from '@/components/marketing/InquiryResults'
import { AdminSpend } from '@/components/marketing/AdminSpend'
import { SpendReminder } from '@/components/marketing/SpendReminder'
import { pushKey } from '@/lib/push'
import { cn } from '@/lib/utils'

export const metadata = { title: 'Daily inquiries · Marketing' }
export const dynamic = 'force-dynamic'

/**
 * Daily inquiries. The CEO gets it as the first Marketing tab; for the admin this is
 * the whole Marketing page: the daily log and the half-month Ad spend they send, with
 * no revenue or profit anywhere (client handover, Dec 2026).
 */
export default async function InquiriesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [session, sp] = await Promise.all([requireAdmin(), searchParams])
  const ceo = isCeo(session)
  const today = dubaiToday()
  const day = isValidDay(sp.day) && sp.day <= today ? sp.day : today
  const q = (sp.q ?? '').trim()
  const spendTab = !ceo && sp.tab === 'spend'

  const [list, todays, period, halves] = await Promise.all([
    spendTab ? [] : q ? searchInquiries(q) : getInquiriesForDay(day),
    ceo && (q || day !== today) ? getInquiriesForDay(today) : null,
    // The CEO's tabs keep the period picked on the other Marketing pages.
    ceo ? loadPeriod(sp, getFirstMarketingMonth(), async () => null).then(([p]) => p) : null,
    ceo ? [] : getSpendHalves(),
  ])

  const inquiries = q ? (
    <InquiryResults q={q} inquiries={list} openId={sp.open ?? null} />
  ) : (
    <DailyInquiries key={day} inquiries={list} day={day} today={today} openId={sp.open ?? null} autoFocus={sp.add === '1'} />
  )

  if (ceo)
    return (
      <div className="space-y-6">
        <MarketingHeader active="inquiries" inquiriesToday={(todays ?? list).length} period={period ?? undefined} />
        {inquiries}
      </div>
    )

  const due = dueHalves(halves, today)
  const tabs = [
    { label: 'Daily inquiries', href: '/marketing/inquiries', on: !spendTab },
    { label: 'Ad spend', href: '/marketing/inquiries?tab=spend', on: spendTab },
  ]
  return (
    <div className="space-y-4">
      <h1 className="text-[28px] font-semibold tracking-tight text-text-primary">Marketing</h1>
      <nav aria-label="Marketing" className="grid grid-cols-2 gap-1 rounded-[12px] bg-subtle p-1 sm:inline-grid">
        {tabs.map((t) => (
          <Link
            key={t.label}
            href={t.href}
            aria-current={t.on ? 'page' : undefined}
            className={cn('flex h-11 items-center justify-center gap-2 rounded-[9px] px-5 text-[14px]', t.on ? 'bg-card font-semibold text-text-primary shadow-sm' : 'font-medium text-text-secondary')}
          >
            {t.label}
            {t.label === 'Ad spend' && due.length > 0 && <span role="img" aria-label="due" className="h-2 w-2 rounded-full bg-fail" />}
          </Link>
        ))}
      </nav>
      {!spendTab && due[0] && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-card-lg bg-fail-muted px-4 py-3">
          <CircleAlert size={18} aria-hidden className="shrink-0 text-fail" />
          <p className="min-w-0 flex-1 text-[13.5px] font-semibold text-fail">
            Ad spend for {halfName(due[0].ym, due[0].line)} is {lateText(due[0].due, today)}.
          </p>
          <Link href="/marketing/inquiries?tab=spend" className="btn-primary h-10 px-4 text-sm">
            Enter it
          </Link>
        </div>
      )}
      {spendTab ? (
        <>
          <AdminSpend halves={halves} today={today} />
          <SpendReminder publicKey={pushKey()} />
        </>
      ) : (
        inquiries
      )}
    </div>
  )
}
