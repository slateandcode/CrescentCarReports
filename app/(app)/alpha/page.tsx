import Link from 'next/link'
import { requireAdmin } from '@/lib/auth'
import { B2B_ACCOUNTS, B2B_IDS, getAlphaOverview, getCustomerInvoicing, longDate, parseAccount, weekdayDayMonth, type AgingBucket, type B2BAccountId } from '@/lib/alpha'
import { PageHeader } from '@/components/business/PageHeader'
import { Card, aed, num } from '@/components/marketing/ui'
import { GenerateInvoiceButton, GenerateInvoiceProvider } from '@/components/alpha/GenerateInvoice'
import { InvoiceHistory } from '@/components/alpha/InvoiceHistory'
import { StatusChip } from '@/components/alpha/StatusChip'
import { cn } from '@/lib/utils'
import { dayMonth } from '@/components/alpha/billing'

export const metadata = { title: 'B2B accounts · Business' }
export const dynamic = 'force-dynamic'

/** One page per B2B account (lib/b2b-accounts.ts), switched by `?account=` — same layout, its own figures. */
function AccountTabs({ active }: { active: B2BAccountId }) {
  return (
    <div className="border-b border-border">
      <nav aria-label="B2B accounts" className="-mb-px flex gap-6 overflow-x-auto scrollbar-hide sm:gap-7">
        {B2B_IDS.map((id) => {
          const on = id === active
          return (
            <Link
              key={id}
              href={id === 'alpha' ? '/alpha' : `/alpha?account=${id}`}
              aria-current={on ? 'page' : undefined}
              className={cn(
                'flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 pb-3 pt-1 text-sm transition-colors',
                on ? 'border-chart-1 font-semibold text-text-primary' : 'border-transparent font-medium text-text-secondary hover:text-text-primary',
              )}
            >
              {B2B_ACCOUNTS[id].customerName}
            </Link>
          )
        })}
      </nav>
    </div>
  )
}

/** A quieter figure in the summary panel — no box of its own; the panel's 1px gaps are the dividers. */
function Figure({ label, value, sub, tone = 'plain' }: { label: string; value: string; sub: string; tone?: 'plain' | 'red' | 'green' }) {
  return (
    <div className="flex min-w-0 flex-col bg-card px-4 py-4 sm:px-5">
      <p className="text-[13px] font-medium text-text-secondary">{label}</p>
      <p
        className={cn(
          'mt-1 truncate text-[20px] font-semibold leading-tight tracking-tight tabular-nums sm:text-[22px]',
          tone === 'red' ? 'text-fail' : tone === 'green' ? 'text-chart-positive' : 'text-text-primary',
        )}
      >
        {value}
      </p>
      <p className="mt-auto pt-1.5 text-[12px] leading-snug text-text-secondary">{sub}</p>
    </div>
  )
}

function SummaryRow({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-t border-border px-5 py-4 sm:px-[22px]">
      <span className="text-[13.5px] text-text-secondary">{label}</span>
      <span className="text-right">
        <span className="block text-[15px] font-semibold text-text-primary tabular-nums">{value}</span>
        {sub && <span className="block text-[11.5px] text-text-secondary">{sub}</span>}
      </span>
    </div>
  )
}

/** Receivables aging: unpaid invoices by days since issue, drafts separate. */
function AgingStrip({ buckets, withCustomer, name }: { buckets: AgingBucket[]; withCustomer: boolean; name: string }) {
  const unpaid = buckets.reduce((a, b) => a + b.total, 0)
  const count = buckets.reduce((a, b) => a + b.count, 0)
  return (
    <section className="overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3.5 sm:px-[22px]">
        <h2 className="text-[15px] font-semibold text-text-primary">Receivables aging</h2>
        <p className="text-[12px] text-text-secondary">
          {count === 0 ? 'Nothing outstanding' : `${aed(unpaid)} unpaid · ${count} invoice${count === 1 ? '' : 's'}`}
          {withCustomer ? ` · ${name} and customer invoices` : ''} · age = days since the invoice date
        </p>
      </div>
      <div className="grid grid-cols-2 gap-px border-t border-border bg-border sm:grid-cols-5">
        {buckets.map((b) => {
          const late = b.count > 0 && (b.key === '31-60' || b.key === '61-90')
          const veryLate = b.count > 0 && b.key === '90+'
          return (
            <div key={b.key} className={cn('flex flex-col gap-0.5 bg-card px-5 py-3 sm:px-[22px]', b.key === 'draft' && 'col-span-2 sm:col-span-1')}>
              <span className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-text-secondary">
                <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', veryLate ? 'bg-fail' : late ? 'bg-attention' : b.key === 'draft' ? 'bg-text-muted' : 'bg-chart-2')} />
                {b.label}
              </span>
              <span
                className={cn(
                  'whitespace-nowrap text-[17px] font-semibold tabular-nums',
                  veryLate ? 'text-fail' : late ? 'text-attention' : b.count ? 'text-text-primary' : 'text-text-muted',
                )}
              >
                {aed(b.total)}
              </span>
              <span className="text-[11.5px] text-text-secondary">
                {b.count} invoice{b.count === 1 ? '' : 's'}
              </span>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export default async function AlphaPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams
  // ?generate=1&report=<id>: a report card's Invoice action. The customer list is a side read — if it fails, only that option goes.
  const focusId = sp.generate === '1' && sp.report ? sp.report : null
  const account = B2B_ACCOUNTS[parseAccount(sp.account)]
  const name = account.name
  const [, o, customer] = await Promise.all([requireAdmin(), getAlphaOverview(account.id), getCustomerInvoicing(focusId).catch(() => null)])
  const cycle = o.nextCycle
  const ready = o.readyCycle
  const readyBatchValue = o.readyBatch.length * o.rate
  const readyValue = o.uninvoiced.length * o.rate
  const recent = o.recentAlpha
  const issued = o.alphaIssued

  return (
    <GenerateInvoiceProvider
      data={{
        account,
        presets: o.presets,
        ready: ready?.invoiceDate ?? null,
        today: o.today,
        uninvoiced: o.uninvoiced,
        nextNumber: o.nextNumber,
        rate: o.rate,
        customer: customer?.supported ? { jobs: customer.jobs } : null,
        focus: customer?.focus ?? (focusId ? { reportId: focusId, reference: null, state: 'missing' } : null),
      }}
      initialOpen={sp.generate === '1'}
    >
      <div className="space-y-5 sm:space-y-6">
        <PageHeader
          crumb="Business / B2B accounts"
          title="B2B accounts"
          description={`${account.customerName} inspections, the 1st / 15th billing batch, invoices, and what is outstanding or paid.`}
          controls={<GenerateInvoiceButton label={`Generate ${name} invoice`} />}
        />

        <AccountTabs active={account.id} />

        {/* The account in one panel, in v591's order: volume this month, the current (uninvoiced) batch and
            its value, invoices issued, then what the account owes and has paid; the 1st / 15th billing cycle
            and what is ready to bill now close the panel. */}
        <section aria-label={`${name} account`} className="grid grid-cols-2 gap-px overflow-hidden rounded-card-lg border border-border bg-border md:grid-cols-3 xl:grid-cols-6">
          <Figure label={`${name} inspections — ${o.monthLabel}`} value={num(o.monthJobs)} sub={`Completed ${name} jobs`} />
          {/* v591 "Current Alpha batch": every uninvoiced job (client: alphaNextBatch = all uninvoiced). */}
          <Figure label={`Current ${name} batch`} value={num(o.uninvoiced.length)} sub={`Inspections not invoiced yet${o.overdue > 0 ? ` · ${o.overdue} from an earlier cycle` : ''}`} />
          <Figure label="Current batch value" value={aed(readyValue || null)} sub={`At AED ${o.rate} per inspection`} />
          <Figure
            label={`${name} invoices issued`}
            value={num(issued)}
            sub={o.customerInvoices ? `All time · + ${o.customerInvoices} customer invoice${o.customerInvoices === 1 ? '' : 's'}` : 'All time'}
          />
          <Figure label={`${name} outstanding`} value={aed(o.outstanding)} sub="Draft + sent" tone={o.outstanding > 0 ? 'red' : 'plain'} />
          <Figure label={`${name} paid`} value={aed(o.paid)} sub="Recorded as paid" tone={o.paid > 0 ? 'green' : 'plain'} />

          {/* Ready to bill now: the closed cycle's share of the batch — the next invoice to raise. */}
          <div className="col-span-full flex flex-col gap-3 bg-chart-1/[0.06] px-5 py-4 sm:flex-row sm:items-center sm:gap-8 sm:px-6">
            <div className="min-w-0 sm:flex-1">
              <p className="text-[13px] font-medium text-text-secondary">Ready to invoice now</p>
              <p className="mt-0.5 text-[13px] text-text-secondary">
                <span className="font-semibold text-text-primary">
                  {num(o.readyBatch.length)} inspection{o.readyBatch.length === 1 ? '' : 's'}
                </span>{' '}
                {ready ? `up to ${dayMonth(ready.to)} · invoice dated ${dayMonth(ready.invoiceDate)}` : '· no closed cycle yet'}
              </p>
            </div>
            <p className="text-[26px] font-semibold leading-none tracking-tight text-text-primary tabular-nums sm:shrink-0 sm:text-right">{aed(readyBatchValue || null)}</p>
          </div>

          {/* Billing cycle */}
          <div className="col-span-full flex flex-col gap-3 bg-card px-5 py-4 sm:flex-row sm:items-center sm:gap-8 sm:px-6">
            <div className="min-w-0 sm:flex-1">
              <h2 className="text-[13.5px] font-semibold text-text-primary">{name} billing cycle · 1st and 15th</h2>
              <p className="mt-0.5 text-[12.5px] leading-snug text-text-secondary">
                Invoice on the 1st for inspections from the 15th to the end of the previous month, and on the 15th for inspections from the 1st to the 14th — so
                same-day jobs are never missed or double-counted.
              </p>
            </div>
            <div className="sm:shrink-0 sm:text-right">
              <p className="text-[12px] text-text-secondary">Next invoice</p>
              <p className="text-[15px] font-semibold text-text-primary">
                {weekdayDayMonth(cycle.invoiceDate)} · {cycle.coverage}
              </p>
              <p className="text-[12px] text-text-secondary">
                {o.currentBatch.length} job{o.currentBatch.length === 1 ? '' : 's'} so far · cycle in progress
              </p>
            </div>
          </div>
        </section>

        <AgingStrip buckets={o.aging} withCustomer={o.customerInvoices > 0} name={name} />

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-6">
          {/* Uninvoiced */}
          <section className="overflow-hidden rounded-card-lg border border-border bg-card">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-5 pb-4 pt-5 sm:px-[22px]">
              <div>
                <h2 className="text-base font-semibold leading-tight text-text-primary">{account.customerName} — uninvoiced inspections</h2>
                <p className="mt-1 text-[12.5px] leading-tight text-text-secondary">
                  Completed {name} reports not on any invoice yet
                  {o.overdue > 0 && (
                    <span className="font-semibold text-fail">
                      {' '}
                      · {o.overdue} from an earlier cycle
                    </span>
                  )}
                </p>
              </div>
              <GenerateInvoiceButton label={`Generate ${name} invoice`} icon={false} className="border border-border bg-card px-3.5 py-2 text-text-primary hover:bg-subtle hover:brightness-100" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] border-collapse text-[13px]">
                <thead>
                  <tr className="bg-subtle/50 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
                    <th className="py-2.5 pl-5 sm:pl-[22px]">Date</th>
                    <th className="py-2.5">Report</th>
                    <th className="py-2.5">Vehicle</th>
                    <th className="py-2.5 pr-5 text-right sm:pr-[22px]">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {o.uninvoiced.length === 0 && (
                    <tr className="border-t border-border">
                      <td colSpan={4} className="px-5 py-10 text-center text-text-secondary">
                        {o.jobsAllTime ? `Every completed ${name} inspection is on an invoice.` : `No completed ${name} inspections yet.`}
                      </td>
                    </tr>
                  )}
                  {o.uninvoiced.map((j) => (
                    <tr key={j.reportId} className="border-t border-border">
                      <td className="py-3 pl-5 text-text-secondary tabular-nums sm:pl-[22px]">
                        <span className="flex items-center gap-2 whitespace-nowrap">
                          {dayMonth(j.date)}
                          {ready && j.date < ready.from ? (
                            <span className="rounded-full bg-fail-muted px-1.5 py-px text-[10.5px] font-semibold text-fail">Overdue</span>
                          ) : ready && j.date <= ready.to ? (
                            <span className="rounded-full bg-chart-2/15 px-1.5 py-px text-[10.5px] font-semibold text-text-primary">Ready</span>
                          ) : (
                            <span className="rounded-full bg-subtle px-1.5 py-px text-[10.5px] font-semibold text-text-secondary">This cycle</span>
                          )}
                        </span>
                      </td>
                      <td className="py-3">
                        {j.href ? (
                          <Link href={j.href} className="-my-2.5 inline-flex min-h-9 items-center font-semibold text-chart-1 hover:underline">
                            {j.reference}
                          </Link>
                        ) : (
                          <span className="font-semibold text-chart-1">{j.reference}</span>
                        )}
                        {j.duplicates > 0 && (
                          <span className="ml-1.5 text-[11px] text-text-secondary" title="Training reports for the same car and day are billed once">
                            +{j.duplicates} training
                          </span>
                        )}
                      </td>
                      <td className="py-3 text-text-primary">{j.vehicle}</td>
                      <td className="py-3 pr-5 text-right font-semibold text-text-primary tabular-nums sm:pr-[22px]">{aed(o.rate)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-border bg-subtle/35">
                    <td className="py-3 pl-5 font-semibold text-text-primary sm:pl-[22px]">All uninvoiced</td>
                    <td />
                    <td className="py-3 text-[12.5px] text-text-secondary">
                      {o.uninvoiced.length} inspection{o.uninvoiced.length === 1 ? '' : 's'}
                    </td>
                    <td className="py-3 pr-5 text-right text-[14px] font-bold text-text-primary tabular-nums sm:pr-[22px]">{aed(readyValue)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {/* Account summary */}
          <Card className="self-start p-0 sm:p-0">
            <div className="px-5 pb-4 pt-5 sm:px-[22px]">
              <h2 className="text-base font-semibold leading-tight text-text-primary">{name} account summary</h2>
              <p className="mt-1 text-[12.5px] leading-tight text-text-secondary">All time</p>
            </div>
            <SummaryRow label={`${name} jobs all time`} value={num(o.jobsAllTime)} sub="inspections" />
            <SummaryRow label="Billable value all time" value={aed(o.billableAllTime)} sub="invoiced + uninvoiced at the default rate" />
            <SummaryRow
              label="Most recent invoice"
              value={recent ? recent.invoice_number : 'No invoice yet'}
              sub={
                recent ? (
                  <span className="mt-1 inline-flex items-center gap-2">
                    {longDate(recent.issued_on)} <StatusChip status={recent.status} />
                  </span>
                ) : undefined
              }
            />
            {/* Every uninvoiced job of the account (client: alphaNextBatch = all uninvoiced); the closed cycle's share underneath. */}
            <SummaryRow
              label="Current uninvoiced batch"
              value={`${num(o.uninvoiced.length)} job${o.uninvoiced.length === 1 ? '' : 's'}`}
              sub={
                <>
                  {aed(readyValue || null)} at AED {o.rate}
                  <span className="block">
                    {ready
                      ? `${num(o.readyBatch.length)} ready to bill (to ${dayMonth(ready.to)}) · ${num(o.uninvoiced.length - o.readyBatch.length)} in the running cycle`
                      : 'No closed cycle yet'}
                  </span>
                </>
              }
            />
          </Card>
        </div>

        <InvoiceHistory invoices={o.invoices} />
      </div>
    </GenerateInvoiceProvider>
  )
}
