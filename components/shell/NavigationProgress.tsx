'use client'

import { useEffect, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { TopProgress } from '@/components/layout/LinkPending'

/**
 * App-wide click feedback (Fahad 2026-11-25): the moment ANY in-app link is
 * tapped — a report card, a booking, a job, a tab — a slim bar runs along the
 * top of the screen until the new page is on screen. LinkPending only covered
 * the nav; opening a report or a booking from a list sat still while the server
 * built the page, which read as "did my tap work?".
 *
 * Starts on a plain left-click of a same-origin <a> that goes to another path or
 * query (not a new tab, download, hash jump or external link); stops when the
 * URL changes, and after 20 s at most so a failed navigation can't leave it on.
 */
export function NavigationProgress() {
  const pathname = usePathname()
  const search = useSearchParams()
  const here = `${pathname}?${search.toString()}`
  const [on, setOn] = useState(false)
  // The URL changed — the new page is in: stop (React's "adjust state when a
  // prop changes" pattern, so coming back to a page later never re-shows it).
  const [shown, setShown] = useState(here)
  if (shown !== here) {
    setShown(here)
    setOn(false)
  }

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || a.target === '_blank' || a.hasAttribute('download') || a.dataset.noProgress !== undefined) return
      let url: URL
      try {
        url = new URL(a.href, location.href)
      } catch {
        return
      }
      if (url.origin !== location.origin) return
      if (url.pathname === location.pathname && url.search === location.search) return // same page / hash jump
      // API routes and files (PDFs, CSVs) download instead of navigating.
      if (url.pathname.startsWith('/api/') || /\.[a-z0-9]{2,5}$/i.test(url.pathname)) return
      setOn(true)
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [])

  useEffect(() => {
    if (!on) return
    const t = setTimeout(() => setOn(false), 20_000)
    return () => clearTimeout(t)
  }, [on])

  return on ? <TopProgress /> : null
}
