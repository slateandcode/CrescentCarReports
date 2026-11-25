'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Search, X } from 'lucide-react'

/** Phone search across every day; submits to ?q=. */
export function InquirySearch({ initial }: { initial: string }) {
  const router = useRouter()
  const [q, setQ] = useState(initial)
  return (
    <form
      role="search"
      className="flex h-10 w-full items-center gap-2 rounded-xl border border-border bg-card px-3 focus-within:border-chart-1 sm:w-[270px]"
      onSubmit={(e) => {
        e.preventDefault()
        router.push(q.trim() ? `/marketing/inquiries?q=${encodeURIComponent(q.trim())}` : '/marketing/inquiries')
      }}
    >
      <Search size={15} className="shrink-0 text-text-muted" />
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        inputMode="tel"
        placeholder="Search a phone number, any day"
        aria-label="Search by phone"
        className="w-full self-stretch bg-transparent text-[13px] text-text-primary outline-none placeholder:text-text-muted"
      />
      {initial && (
        <button type="button" aria-label="Clear search" onClick={() => router.push('/marketing/inquiries')} className="text-text-muted hover:text-text-primary">
          <X size={15} />
        </button>
      )}
    </form>
  )
}
