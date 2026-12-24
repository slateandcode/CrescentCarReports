import { notFound, redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/auth'
import { accountOfInvoice, getAlphaInvoice } from '@/lib/alpha'

export const dynamic = 'force-dynamic'

/** An invoice's own address (search, older links): opens it over its client's page. */
export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin()
  const d = await getAlphaInvoice((await params).id)
  if (!d) notFound()
  const account = accountOfInvoice(d.invoice) ?? 'alpha'
  const q = new URLSearchParams({ ...(account === 'alpha' ? {} : { account }), m: d.invoice.period_from.slice(0, 7), invoice: d.invoice.id })
  redirect(`/alpha?${q}`)
}
