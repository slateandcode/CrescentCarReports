import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * "Business / Marketing": on phones a clear back button to the Business hub
 * (it's where the page was opened from); on desktop the trail, with Business a link.
 */
export function BusinessCrumb({ page }: { page: string }) {
  return (
    <>
      <Link
        href="/business"
        className="-ml-2 mb-1 inline-flex min-h-[40px] items-center gap-0.5 rounded-lg pl-1 pr-2.5 text-[14px] font-semibold text-text-secondary transition-colors hover:bg-subtle hover:text-text-primary md:hidden"
      >
        <ChevronLeft size={20} strokeWidth={2.25} aria-hidden /> Business
      </Link>
      <p className="hidden text-[13px] font-medium text-text-secondary md:block">
        <Link href="/business" className="transition-colors hover:text-text-primary hover:underline">
          Business
        </Link>{' '}
        / {page}
      </p>
    </>
  )
}

/**
 * Header for the Business pages (Operating costs, Cash control, Alpha, P&L) and
 * Bookings: breadcrumb, title, one-line description, then page controls on the
 * right (period control, primary action…). Matches the Figma page headers.
 */
export function PageHeader({
  crumb,
  title,
  description,
  controls,
  className,
}: {
  crumb?: string
  title: string
  description?: string
  controls?: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        {crumb?.startsWith('Business / ') ? <BusinessCrumb page={crumb.slice('Business / '.length)} /> : crumb && <p className="text-[13px] font-medium text-text-secondary">{crumb}</p>}
        <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-text-primary sm:text-[30px]">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-[13px] text-text-secondary">{description}</p>}
      </div>
      {controls && <div className="flex flex-wrap items-center gap-3">{controls}</div>}
    </div>
  )
}

/** Primary (gold) and secondary button classes shared by the Business pages. */
export const BTN_PRIMARY =
  'inline-flex items-center gap-2 rounded-xl bg-chart-2 px-4 py-2.5 text-[13px] font-semibold text-[#103C3B] transition hover:brightness-95 disabled:opacity-60'
export const BTN_SECONDARY =
  'inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-[13px] font-semibold text-text-primary transition hover:bg-subtle disabled:opacity-60'
export const BTN_TEAL =
  'inline-flex items-center justify-center gap-2 rounded-[10px] bg-chart-1 px-4 py-2.5 text-[13px] font-semibold text-card transition hover:brightness-110 disabled:opacity-60'
