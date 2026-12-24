import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/auth'
import { B2B_ACCOUNTS, B2B_IDS, dubaiDay, getB2BAccountPage, getB2BJobs, getCustomerInvoicing, getInvoiceDoc, getNextInvoiceNumber, parseAccount, type B2BAccountId } from '@/lib/alpha'
import { parsePeriod } from '@/lib/overview'
import { PageHeader } from '@/components/business/PageHeader'
import { PeriodControl } from '@/components/home/PeriodControl'
import { B2BAccount } from '@/components/alpha/B2BAccount'
import { CustomerInvoiceDialog } from '@/components/alpha/CustomerInvoiceDialog'
import { cn } from '@/lib/utils'

export const metadata = { title: 'B2B accounts · Business' }
export const dynamic = 'force-dynamic'

const accountHref = (id: B2BAccountId, m?: string) => {
  const q = new URLSearchParams({ ...(id === 'alpha' ? {} : { account: id }), ...(m ? { m } : {}) })
  return q.size ? `/alpha?${q}` : '/alpha'
}

/** One tab per client, on the month being looked at. */
function AccountTabs({ active, m }: { active: B2BAccountId; m?: string }) {
  return (
    <div className="border-b border-border">
      <nav aria-label="B2B accounts" className="-mb-px flex gap-6 overflow-x-auto scrollbar-hide sm:gap-7">
        {B2B_IDS.map((id) => {
          const on = id === active
          return (
            <Link
              key={id}
              href={accountHref(id, m)}
              aria-current={on ? 'page' : undefined}
              className={cn(
                'flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 pb-3 pt-1 text-sm transition-colors',
                on ? 'border-chart-1 font-semibold text-text-primary' : 'border-transparent font-medium text-text-secondary hover:text-text-primary',
              )}
            >
              {B2B_ACCOUNTS[id].title}
            </Link>
          )
        })}
      </nav>
    </div>
  )
}

/**
 * Business → B2B accounts: per client, the price lists, a month's inspections
 * (invoiced in two halves) and the invoices. `?invoice=<id>` opens an invoice;
 * `?report=<id>` (a report's Invoice button) bills that one report to its customer.
 */
export default async function AlphaPage({ searchParams }: { searchParams: Promise<{ account?: string; m?: string; report?: string; invoice?: string }> }) {
  const [, sp] = await Promise.all([requireAdmin(), searchParams])
  const id = parseAccount(sp.account)
  const [data, invoice, customer, nextNumber] = await Promise.all([
    getB2BAccountPage(id),
    sp.invoice ? getInvoiceDoc(sp.invoice) : null,
    // A side read: if it fails, only the dialog goes.
    sp.report ? getCustomerInvoicing(sp.report).catch(() => null) : null,
    sp.report ? getNextInvoiceNumber() : null,
  ])
  // A B2B report is billed with its client's half-month, not on its own.
  if (customer?.focus?.state === 'alpha') {
    const job = (await getB2BJobs()).find((j) => j.reportIds.includes(sp.report!))
    if (job) redirect(accountHref(job.account, job.date.slice(0, 7)))
  }

  const period = parsePeriod({ period: 'month', m: sp.m }, data.jobs.at(-1)?.date.slice(0, 7))
  const ym = period.anchor
  const m = sp.m ? ym : undefined
  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        crumb="Business / B2B accounts"
        title="B2B accounts"
        description="What we charge each client, their inspections, and their invoices."
        controls={<PeriodControl period={period} basePath={accountHref(id)} monthOnly />}
      />
      <AccountTabs active={id} m={m} />
      <B2BAccount
        key={`${id}|${ym}`}
        account={B2B_ACCOUNTS[id]}
        ym={ym}
        lastDay={new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()}
        today={dubaiDay()}
        book={data.book}
        jobs={data.jobs.filter((j) => j.date.startsWith(ym)).reverse()}
        invoices={data.invoices}
        customerInvoices={data.customerInvoices}
        numberOf={data.numberOf}
        opened={invoice ? { id: invoice.invoice.id, doc: invoice.doc } : null}
      />
      {customer && nextNumber && <CustomerInvoiceDialog jobs={customer.jobs} focus={customer.focus} nextNumber={nextNumber} />}
    </div>
  )
}
