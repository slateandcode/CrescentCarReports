'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'

const STATUS_TABS = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'completed', label: 'Completed' },
  { value: 'archived', label: 'Archived' },
] as const

const PACKAGE_TABS = [
  { value: 'all', label: 'All packages' },
  { value: 'standard', label: 'Standard' },
  { value: 'premium', label: 'Premium' },
  { value: 'supercar', label: 'Supercar' },
  // Alpha and Cash & Cars are Premium under the B2B account's brand (report_brand), as the client lists Alpha.
  { value: 'alpha', label: 'Alpha' },
  { value: 'cashandcars', label: 'Cash & Cars' },
  { value: 'comprehensive', label: 'Comprehensive' },
] as const

// Client mockup v456: newest inspection first is the default (the URL leaves it out).
const SORTS = [
  // Short enough to read whole in a phone's half-width select.
  { value: 'inspection', label: 'Inspection date' },
  { value: 'updated', label: 'Recently updated' },
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
] as const

export function ReportFilters() {
  const router = useRouter()
  const params = useSearchParams()
  const [, startTransition] = useTransition()
  const [search, setSearch] = useState(params.get('search') ?? '')

  const status = params.get('status') ?? 'all'
  const pkg = params.get('pkg') ?? 'all'
  const sort = params.get('sort') ?? 'inspection'

  // The query this control last ASKED for. Each change is a transition, so the
  // URL (and `params`) only catch up once the server render lands — slow on
  // mobile data. Building the next query from `params` (or window.location)
  // therefore dropped a filter tapped within the search debounce: the debounced
  // update rebuilt from the pre-tap query and replaced it away.
  const intended = useRef(params.toString())
  // Queries we've pushed that haven't landed yet, oldest first. A `params` that
  // isn't one of them is a navigation from elsewhere (back button, a link) and
  // becomes the new baseline.
  const inFlight = useRef<string[]>([])
  useEffect(() => {
    const now = params.toString()
    const i = inFlight.current.indexOf(now)
    if (i === -1) {
      intended.current = now
      inFlight.current = []
    } else {
      inFlight.current = inFlight.current.slice(i + 1)
    }
  }, [params])

  function update(next: Record<string, string>) {
    const sp = new URLSearchParams(intended.current)
    for (const [k, v] of Object.entries(next)) {
      if (!v || v === 'all' || (k === 'sort' && v === 'inspection')) sp.delete(k)
      else sp.set(k, v)
    }
    const qs = sp.toString()
    if (qs === intended.current) return
    intended.current = qs
    inFlight.current.push(qs)
    startTransition(() => router.replace(`/reports?${qs}`))
  }

  // Debounce the search box.
  useEffect(() => {
    const current = new URLSearchParams(intended.current).get('search') ?? ''
    if (search === current) return
    const t = setTimeout(() => update({ search }), 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search])

  return (
    <div className="space-y-2.5">
      <div className="relative">
        <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-text-secondary" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search ref, customer, plate…"
          className="input-base pl-11 pr-11"
        />
        {search && (
          <button
            onClick={() => setSearch('')}
            className="absolute right-0.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-text-secondary hover:text-text-primary"
            aria-label="Clear search"
          >
            <X size={16} />
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {/* Status: one segmented control (same look as the period control above), not a row of boxes. */}
        <div role="group" aria-label="Status" className="flex min-w-0 gap-0.5 overflow-x-auto rounded-input bg-subtle p-[3px] scrollbar-hide">
          {STATUS_TABS.map((t) => (
            <Chip key={t.value} active={status === t.value} onClick={() => update({ status: t.value })}>
              {t.label}
            </Chip>
          ))}
        </div>

        <div className="flex w-full min-w-0 items-center gap-2 sm:ml-auto sm:w-auto">
          <select
            value={pkg}
            onChange={(e) => update({ pkg: e.target.value })}
            className="input-base h-11 min-h-0 w-auto min-w-0 flex-1 py-1.5 text-sm sm:flex-none"
            aria-label="Filter by package"
          >
            {PACKAGE_TABS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
          <select
            value={sort}
            onChange={(e) => update({ sort: e.target.value })}
            // A bigger share of a phone row than the package filter: "Inspection date" is the longer label.
            className="input-base h-11 min-h-0 w-auto min-w-0 flex-[1.2] py-1.5 text-sm sm:flex-none"
            aria-label="Sort"
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  )
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'min-h-[38px] flex-auto whitespace-nowrap rounded-[8px] px-3.5 text-[13.5px] font-medium transition-colors',
        active ? 'bg-card font-semibold text-text-primary shadow-[0_1px_3px_rgba(13,26,26,0.12)]' : 'text-text-secondary hover:text-text-primary',
      )}
    >
      {children}
    </button>
  )
}
