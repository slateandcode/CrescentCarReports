'use client'

import { useLinkStatus } from 'next/link'

/**
 * Instant click feedback for navigation links. Render it INSIDE a <Link>: the
 * moment the link is clicked it lights up and a slim bar runs along the top of
 * the screen, until the new page is ready — so a click never looks ignored
 * while the server builds the page (Fahad 2026-10-13).
 */
export function LinkPending({ variant = 'pill' }: { variant?: 'pill' | 'tab' | 'bar' }) {
  const { pending } = useLinkStatus()
  if (!pending) return null
  return (
    <>
      {variant === 'pill' && <span aria-hidden className="pointer-events-none absolute inset-0 animate-pulse rounded-[inherit] bg-accent-muted" />}
      {variant === 'tab' && <span aria-hidden className="pointer-events-none absolute inset-x-4 top-0 h-[3px] animate-pulse rounded-b-full bg-accent" />}
      <TopProgress />
    </>
  )
}

/** A slim indeterminate bar across the very top of the screen. */
export function TopProgress() {
  return (
    <span aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-[3px] overflow-hidden bg-accent/20">
      <span className="absolute inset-y-0 left-0 w-1/3 animate-[nav-progress_1.1s_ease-in-out_infinite] rounded-full bg-accent" />
    </span>
  )
}
