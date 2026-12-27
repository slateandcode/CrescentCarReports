'use client'

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useDialogFocus } from '@/components/business/Dialog'
import { InvoiceDocument, type InvoiceDoc } from './InvoiceDocument'

/** While the sheet is open, printing prints the sheet and nothing else (this @page beats the report's zero margin). */
const PRINT_CSS =
  '@media print{body>*:not(#invoice-overlay){display:none!important}#invoice-overlay{position:static!important;overflow:visible!important;background:#fff!important}.no-print{display:none!important}html,body{width:auto!important}:root,html,body{background:#fff!important;color-scheme:light!important}@page{size:A4;margin:12mm;background:#fff}}'

/** 210mm at 96dpi: a phone shows the whole sheet scaled to its width. */
const SHEET_PX = 794

/**
 * An invoice or receipt on screen, over the page: Close, the document's own
 * controls (`bar`) and Download PDF (the browser's print, A4). Mount it to open it.
 */
export function InvoiceOverlay(props: { doc: InvoiceDoc; onClose: () => void; bar?: ReactNode }) {
  // An invoice's own link opens it with the page, which is first drawn on the server, where there is no body to put it in.
  const inBrowser = useSyncExternalStore(noChange, () => true, () => false)
  return inBrowser ? <Sheet {...props} /> : null
}

const noChange = () => () => {}

function Sheet({ doc, onClose, bar }: { doc: InvoiceDoc; onClose: () => void; bar?: ReactNode }) {
  const [zoom, setZoom] = useState(1)
  const root = useRef<HTMLDivElement>(null)
  useDialogFocus(root)

  useEffect(() => {
    const fit = () => setZoom(Math.min(1, (window.innerWidth - 16) / SHEET_PX))
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  // Esc closes (an open dropdown takes its own Esc first); the page behind doesn't scroll.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose()
    }
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = before
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  // The browser names the saved PDF after the page title.
  const download = () => {
    const title = document.title
    document.title = doc.number
    const restore = () => {
      document.title = title
      window.removeEventListener('afterprint', restore)
    }
    window.addEventListener('afterprint', restore)
    window.print()
  }

  return createPortal(
    <div
      id="invoice-overlay"
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={`${doc.kind === 'receipt' ? 'Receipt' : 'Invoice'} ${doc.number}`}
      tabIndex={-1}
      className="fixed inset-0 z-[100] overflow-y-auto bg-[#1b1b1b]/70 outline-none"
    >
      <style>{PRINT_CSS}</style>
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 bg-[#111] px-4 py-3">
        <button type="button" onClick={onClose} className="inline-flex h-10 items-center rounded-xl border border-white/25 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/10">
          Close
        </button>
        {bar ?? (
          <p className="hidden text-[13px] text-white/70 sm:block">
            {doc.number} · {doc.customer}
          </p>
        )}
        <button type="button" onClick={download} className="btn-primary inline-flex h-10 items-center px-5 text-sm">
          Download PDF
        </button>
      </div>
      <div className="flex justify-center py-2 sm:p-6 print:block print:p-0">
        <div style={{ zoom }} className="print:![zoom:1]">
          <InvoiceDocument doc={doc} />
        </div>
      </div>
    </div>,
    document.body,
  )
}
