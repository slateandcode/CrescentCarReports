'use client'

import { useEffect, useId, useRef } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Modal focus for a dialog panel (`tabIndex={-1}` on it): on open, focus moves
 * to its first field (else its first control, else the panel); Tab and
 * Shift+Tab wrap inside it; on close, focus returns to whatever opened it — if
 * that is still on the page (a refresh may have replaced it).
 */
export function useDialogFocus(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const opener = document.activeElement instanceof HTMLElement && !node.contains(document.activeElement) ? document.activeElement : null
    // Visible, enabled controls in DOM order, read at each Tab (fields come and go).
    const items = () => [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.hidden && el.getClientRects().length > 0)
    if (!node.contains(document.activeElement)) {
      const list = items()
      ;(list.find((el) => el.matches('input, select, textarea')) ?? list[0] ?? node).focus({ preventScroll: true })
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const list = items()
      if (!list.length) {
        e.preventDefault()
        node.focus({ preventScroll: true })
        return
      }
      const first = list[0]
      const last = list[list.length - 1]
      const active = document.activeElement
      const outside = !node.contains(active)
      if (e.shiftKey && (outside || active === first || active === node)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (outside || active === last)) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [ref])
}

/**
 * The small modal the Business pages share (cash batch handover, undo
 * collection, Alpha "Mark paid", edit cost): a centred card from `sm`, a bottom
 * sheet on phones. Esc and the backdrop close it — except while `busy`, so a
 * save in flight can't be dismissed half-way. Focus is held inside while open
 * and goes back to the opener on close (useDialogFocus).
 */
export function BusinessDialog({
  title,
  sub,
  onClose,
  busy = false,
  footer,
  actions,
  className,
  children,
}: {
  title: string
  sub?: React.ReactNode
  /** Small buttons beside the close button (e.g. previous / next day). */
  actions?: React.ReactNode
  onClose: () => void
  busy?: boolean
  footer?: React.ReactNode
  className?: string
  children: React.ReactNode
}) {
  const titleId = useId()
  const panel = useRef<HTMLDivElement>(null)
  useDialogFocus(panel)

  useEffect(() => {
    // A nested popup (e.g. the DatePicker) that handled Esc itself calls preventDefault.
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && !busy && onClose()
    document.addEventListener('keydown', k)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', k)
      document.body.style.overflow = overflow
    }
  }, [busy, onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center text-left sm:items-center sm:p-6" role="dialog" aria-modal aria-labelledby={titleId}>
      <button type="button" aria-label="Close" onClick={() => !busy && onClose()} className="absolute inset-0 animate-fade-in bg-black/40" />
      <div
        ref={panel}
        tabIndex={-1}
        className={cn(
          'relative flex max-h-[92dvh] outline-none w-full flex-col overflow-hidden rounded-t-card-lg bg-card shadow-2xl sm:max-h-[88vh] sm:max-w-[520px] sm:rounded-card-lg',
          className,
        )}
      >
        <header className="flex items-start gap-3 border-b border-border px-5 py-4 sm:px-6">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-[17px] font-semibold leading-tight text-text-primary">
              {title}
            </h2>
            {sub && <div className="mt-1 text-[12.5px] leading-snug text-text-muted">{sub}</div>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
          <button
            type="button"
            onClick={() => !busy && onClose()}
            disabled={busy}
            aria-label="Close"
            className="-mr-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-text-secondary hover:bg-subtle disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">{children}</div>
        {footer && <footer className="border-t border-border px-5 py-4 sm:px-6">{footer}</footer>}
      </div>
    </div>
  )
}

/** Field label used inside BusinessDialog forms. */
export function DialogLabel({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-muted">
      {children}
    </label>
  )
}
