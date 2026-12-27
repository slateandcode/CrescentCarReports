'use client'

import { useEffect, useRef } from 'react'
import { useDialogFocus } from '@/components/business/Dialog'
import styles from './ask.module.css'

/** The small centred question box of My Jobs. Esc, the backdrop and × close it, except mid-save. */
export function AskDialog({ title, onClose, busy = false, children }: { title: string; onClose: () => void; busy?: boolean; children: React.ReactNode }) {
  const panel = useRef<HTMLDivElement>(null)
  useDialogFocus(panel)
  useEffect(() => {
    // A dropdown inside that handled Esc itself calls preventDefault.
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && !busy && onClose()
    document.addEventListener('keydown', key)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', key)
      document.body.style.overflow = overflow
    }
  }, [busy, onClose])
  return (
    <div className={styles.ask} onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="animate-fade-in-up">
        <h2>{title}</h2>
        {children}
        <button type="button" className={styles.x} onClick={onClose} disabled={busy} aria-label="Close">
          ×
        </button>
      </div>
    </div>
  )
}
