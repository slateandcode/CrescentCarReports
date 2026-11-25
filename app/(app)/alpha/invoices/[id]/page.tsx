import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { requireAdmin } from '@/lib/auth'
import { B2B_ACCOUNTS, accountOfInvoice, dubaiDay, getAlphaInvoice, longDate } from '@/lib/alpha'
import { Logo } from '@/components/ui/Logo'
import { PrintButton } from '@/components/alpha/PrintButton'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const d = await getAlphaInvoice(id)
  const account = d ? accountOfInvoice(d.invoice) : null
  return { title: d ? `${d.invoice.invoice_number} · ${account ? B2B_ACCOUNTS[account].name : 'Invoice'}` : 'Invoice · B2B accounts' }
}

const money = (v: number) => `AED ${v.toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/**
 * Printable A4 invoice. The document always renders light (it is paper), and
 * the app chrome (top bar, bottom nav, the toolbar here) is `no-print`.
 */
export default async function AlphaInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin()
  const { id } = await params
  const d = await getAlphaInvoice(id)
  if (!d) notFound()
  const { invoice: inv, lines } = d
  const total = lines.reduce((a, l) => a + l.amount, 0)
  // A customer invoice (039) bills one report: its inspection day, not a billing period.
  const single = inv.kind === 'customer' || inv.period_from === inv.period_to
  // Back to the page the invoice was made from: its account's tab (customer invoices live on Alpha's, the default).
  const account = accountOfInvoice(inv) ?? 'alpha'

  return (
    <div className="space-y-4 print:space-y-0">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link href={account === 'alpha' ? '/alpha' : `/alpha?account=${account}`} className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-text-secondary hover:text-text-primary">
          <ArrowLeft size={16} /> {B2B_ACCOUNTS[account].name}
        </Link>
        <PrintButton />
      </div>

      <article className="mx-auto w-full max-w-[210mm] rounded-xl border border-[#e2e2de] bg-white p-6 text-[#0D1A1A] shadow-[0_8px_32px_rgba(0,0,0,0.08)] sm:p-12 print:max-w-none print:rounded-none print:border-0 print:p-[16mm] print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-6 border-b border-[#e2e2de] pb-6">
          <div>
            <Logo variant="light" className="h-14 w-[190px]" />
            <p className="mt-3 text-[12px] leading-relaxed text-[#525252]">
              Crescent Car Check
              <br />
              Dubai, United Arab Emirates
            </p>
          </div>
          <div className="text-right">
            <h1 className="text-[28px] font-bold tracking-tight text-[#103C3B]">Invoice</h1>
            <p className="mt-1 text-[13px] font-semibold">{inv.invoice_number}</p>
            <p
              className={cn(
                'mt-2 text-[11.5px] font-bold uppercase tracking-[0.08em]',
                inv.status === 'paid' ? 'text-[#1F8A4C]' : inv.status === 'sent' ? 'text-[#B88600]' : 'text-[#8a8a8a]',
              )}
            >
              {inv.status}
            </p>
          </div>
        </header>

        <section className="grid grid-cols-1 gap-6 py-6 text-[13px] sm:grid-cols-2 print:grid-cols-2">
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#8a8a8a]">Bill to</p>
            <p className="mt-1.5 text-[15px] font-semibold">{inv.customer_name}</p>
            {inv.customer_phone && <p className="mt-0.5 text-[#525252] tabular-nums">{inv.customer_phone}</p>}
            {inv.description && <p className="mt-1 text-[#525252]">{inv.description}</p>}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 sm:justify-self-end print:justify-self-end">
            <dt className="text-[#8a8a8a]">Invoice no.</dt>
            <dd className="text-right font-semibold">{inv.invoice_number}</dd>
            <dt className="text-[#8a8a8a]">Invoice date</dt>
            <dd className="text-right font-semibold">{longDate(inv.issued_on)}</dd>
            <dt className="text-[#8a8a8a]">{single ? 'Inspection date' : 'Coverage'}</dt>
            <dd className="text-right font-semibold">{single ? longDate(inv.period_from) : `${longDate(inv.period_from)} – ${longDate(inv.period_to)}`}</dd>
            {inv.paid_at && (
              <>
                <dt className="text-[#8a8a8a]">Paid</dt>
                {/* The Dubai day, spelled by hand ("06 Sep 2026", never ICU's "Sept"). */}
                <dd className="text-right font-semibold">{longDate(dubaiDay(new Date(inv.paid_at)))}</dd>
              </>
            )}
          </dl>
        </section>

        <div className="overflow-x-auto print:overflow-visible">
          <table className="w-full min-w-[480px] border-collapse text-[12.5px] print:min-w-0">
            <thead>
              <tr className="border-y border-[#e2e2de] bg-[#f5f5f4] text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8a8a8a]">
                <th className="py-2.5 pl-3">#</th>
                <th className="py-2.5">Report ref</th>
                <th className="py-2.5">Inspection date</th>
                <th className="py-2.5">Vehicle</th>
                <th className="py-2.5 pr-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.reportId} className="break-inside-avoid border-b border-[#efeee9]">
                  <td className="py-2.5 pl-3 text-[#8a8a8a] tabular-nums">{i + 1}</td>
                  <td className="py-2.5 font-semibold">{l.reference}</td>
                  <td className="py-2.5 tabular-nums">{l.date ? longDate(l.date) : '–'}</td>
                  <td className="py-2.5">{l.vehicle}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{money(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <section className="mt-6 flex justify-end">
          <dl className="grid w-full max-w-[300px] grid-cols-[1fr_auto] gap-y-2 text-[13px]">
            <dt className="text-[#525252]">
              {lines.length} inspection{lines.length === 1 ? '' : 's'} × {money(inv.rate_aed)}
            </dt>
            <dd className="text-right tabular-nums">{money(total)}</dd>
            <dt className="border-t border-[#0D1A1A] pt-2 text-[15px] font-bold">Total</dt>
            <dd className="border-t border-[#0D1A1A] pt-2 text-right text-[15px] font-bold tabular-nums">{money(total)}</dd>
          </dl>
        </section>

        <footer className="mt-10 border-t border-[#e2e2de] pt-4 text-[11px] leading-relaxed text-[#8a8a8a]">
          Thank you for your business. Please quote {inv.invoice_number} with your payment.
        </footer>
      </article>
    </div>
  )
}
