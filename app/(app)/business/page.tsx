import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { requireAdmin } from '@/lib/auth'
import { businessPagesFor } from '@/lib/business-pages'
import { PageHeader } from '@/components/business/PageHeader'

export const metadata = { title: 'Business' }

/** Phone hub for the Business pages (desktop uses the nav dropdown). */
export default async function BusinessHubPage() {
  const { access } = await requireAdmin()
  return (
    <div className="space-y-5">
      <PageHeader title="Business" description={access === 'ceo' ? 'Marketing, running costs, payroll, cash, B2B billing and profit.' : 'Marketing, running costs, cash and B2B billing.'} />
      <div className="overflow-hidden rounded-card-lg border border-border bg-card">
        {businessPagesFor(access).map((p, i) => (
          <Link key={p.href} href={p.href} className={`flex items-center gap-3 px-5 py-4 transition-colors hover:bg-subtle ${i ? 'border-t border-border' : ''}`}>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-text-primary">{p.label}</span>
              <span className="block text-[13px] text-text-muted">{p.sub}</span>
            </span>
            <ChevronRight size={18} className="text-text-muted" />
          </Link>
        ))}
      </div>
    </div>
  )
}
