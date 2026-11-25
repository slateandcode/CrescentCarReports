'use client'

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { cn } from '@/lib/utils'

// Nothing of the dialog (or the search action) loads until it's first opened;
// hovering / focusing the button warms the chunk so the first open is instant.
const loadDialog = () => import('./SearchDialog')
const SearchDialog = dynamic(loadDialog, { ssr: false })

/** Typing somewhere already — "/" and Ctrl/Cmd+K belong to that field. */
function typingIn(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || !(el instanceof HTMLElement)) return false
  return el.isContentEditable || el.matches('input, textarea, select, [contenteditable=""], [contenteditable="true"]')
}

/**
 * The top bar's search button (admin console only — the caller decides) plus
 * its shortcuts: "/" and Ctrl/Cmd+K, ignored while typing in a field or while
 * another dialog is open.
 */
export function SearchTrigger({ className }: { className?: string }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (open || e.defaultPrevented || e.isComposing || e.altKey) return
      const slash = e.key === '/' && !e.ctrlKey && !e.metaKey
      const cmdK = (e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey) && !e.shiftKey
      if (!slash && !cmdK) return
      if (typingIn(e.target) || typingIn(document.activeElement)) return
      if (document.querySelector('[aria-modal="true"], [aria-modal=""]')) return
      e.preventDefault()
      setOpen(true)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        onPointerEnter={() => void loadDialog()}
        onFocus={() => void loadDialog()}
        aria-label="Search"
        aria-haspopup="dialog"
        aria-keyshortcuts="/ Control+K Meta+K"
        title="Search  ( / or Ctrl K )"
        className={cn(
          'inline-flex h-10 min-w-10 items-center justify-center gap-2 rounded-input border border-border bg-card px-2.5 text-sm font-medium text-text-secondary transition-colors hover:border-border-hover hover:text-text-primary',
          className,
        )}
      >
        <Search size={17} aria-hidden />
        <kbd aria-hidden className="hidden rounded-[5px] border border-border bg-surface px-1.5 font-sans text-[11px] leading-[18px] text-text-muted xl:inline">
          /
        </kbd>
      </button>
      {open && <SearchDialog onClose={close} />}
    </>
  )
}
