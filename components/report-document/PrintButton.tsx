'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Loader2, Printer } from 'lucide-react'

/**
 * Primary export: a server-rendered A4 PDF (reliable dimensions regardless of
 * the browser print dialog). If that fails — e.g. the host has no Chrome binary
 * — it falls back to the browser's own print/save dialog.
 */
export function PrintButton({
  reportId,
  className,
  label = 'Download PDF',
  busyLabel = 'Generating…',
  fallbackLabel = 'Print / Save PDF',
  beforeDownload,
}: {
  reportId: string
  className?: string
  label?: string
  busyLabel?: string
  fallbackLabel?: string
  /** Awaited before the PDF request fires. The editor passes its autosave
   *  flush here so a Download within the debounce window (or mid-save) renders
   *  what's on screen — e.g. the just-flipped branding toggle — instead of the
   *  last persisted snapshot. Best-effort: a failed flush never blocks the
   *  download (the editor already surfaces save errors on its own). */
  beforeDownload?: () => Promise<unknown>
}) {
  const [busy, setBusy] = useState(false)
  const [fallback, setFallback] = useState(false)
  // "Couldn't reach the server" notice after a probe that got no answer. Clears
  // itself; Download stays Download so the next tap simply retries.
  const [netError, setNetError] = useState(false)
  useEffect(() => {
    if (!netError) return
    const t = setTimeout(() => setNetError(false), 6000)
    return () => clearTimeout(t)
  }, [netError])

  // The route 302-redirects to a short-lived signed Supabase URL for the file
  // (the bytes never stream back through the Netlify function — that overflowed
  // the ~6 MB function-response limit on big reports and crashed it). `?download=1`
  // makes Supabase serve it as an attachment for desktop; iOS omits it so the PDF
  // opens inline in Safari's viewer.
  const inlineUrl = `/reports/${reportId}/pdf`
  const downloadUrl = `/reports/${reportId}/pdf?download=1`
  // Cap the probe so a slow/stuck serverless cold-start can't spin forever — the
  // "download just spins on phone" report. Generous enough for a real cold start
  // (which maxDuration on the route covers), then we fall back.
  const PROBE_TIMEOUT_MS = 40000

  // iOS Safari (incl. iPadOS, which reports as "MacIntel" + touch) ignores the
  // <a download> attribute and won't save a blob: URL, so the blob path below
  // silently does nothing on a phone. There we navigate straight to the server
  // route instead — iOS opens the PDF in its viewer with Share → Save / WhatsApp.
  function isAppleMobile() {
    if (typeof navigator === 'undefined') return false
    return (
      /iP(hone|ad|od)/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    )
  }

  async function fetchWithTimeout(url: string, init?: RequestInit) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS)
    try {
      return await fetch(url, { cache: 'no-store', signal: ctrl.signal, ...init })
    } finally {
      clearTimeout(timer)
    }
  }

  // Probe the route WITHOUT downloading the file: `redirect: 'manual'` stops at
  // the 302, so we confirm the server can serve the PDF (and, on a cache miss,
  // warm the render) without pulling ~26 MB over mobile data just to check. A 302
  // surfaces as an opaqueredirect response (ok=false, type='opaqueredirect'); a
  // real failure (render 500 / 404) comes back as a normal non-ok response.
  //
  // 'unauthorized' is called out separately because an opaque redirect carries no
  // status or headers: when a lapsed session was answered with a redirect to
  // /login it looked EXACTLY like success here, and we navigated the inspector to
  // the login page in place of their PDF. The proxy and the route now both answer
  // this path with a readable 401 instead — see lib/supabase/middleware.ts.
  type ProbeResult = 'ok' | 'unauthorized' | 'failed'

  async function probe(url: string): Promise<ProbeResult> {
    const res = await fetchWithTimeout(url, { redirect: 'manual' })
    if (res.type === 'opaqueredirect' || res.ok) return 'ok'
    if (res.status === 401) return 'unauthorized'
    return 'failed'
  }

  // Fallback when the server PDF is unavailable: print the CLEAN, paginated report
  // document — never the editor form. window.print() on the editor (the reported
  // "it just prints the editor page" bug) is replaced by navigating to the bare
  // preview surface with ?print=1, which auto-opens the print dialog there.
  function fallbackPrint() {
    if (typeof window === 'undefined') return
    if (window.location.pathname.includes(`/reports/${reportId}/preview`)) {
      window.print()
    } else {
      window.location.href = `/reports/${reportId}/preview?print=1`
    }
  }

  async function downloadPdf() {
    // iOS opens the PDF inline in its viewer (Share → Save / WhatsApp); desktop
    // gets the attachment URL so the browser saves it to disk. Either way we just
    // navigate and let the browser follow the route's 302 to the signed Supabase
    // URL — no blob, no cross-origin body read. Probe first (manual redirect, so we
    // don't pull the file twice) so a server-render failure falls back to the clean
    // print path instead of dropping the user on a raw error page; the probe also
    // warms a cache-miss render, so the hand-off navigation hits the cached copy.
    const target = isAppleMobile() ? inlineUrl : downloadUrl
    setBusy(true)
    try {
      // Persist any pending edits FIRST — the server renders from the DB, so
      // without this a click inside the autosave debounce would produce a PDF
      // of the previous save. Never throws (flush swallows its own errors), but
      // guard anyway so a surprise rejection degrades to the old behaviour
      // (render last-saved state) rather than aborting the download.
      if (beforeDownload) await beforeDownload().catch(() => {})
      // A probe that never got an answer (dropped connection, the 40s timeout
      // abort) says nothing about the server — it's the phone's signal. Falling
      // back to Print there turned Download into Print for the rest of the
      // session after a single dead zone; keep Download and say what happened.
      let result: ProbeResult | 'unreachable'
      try {
        result = await probe(target)
      } catch {
        result = 'unreachable'
      }
      if (result === 'unreachable') {
        setNetError(true)
        return
      }
      if (result === 'unauthorized') {
        // Session lapsed mid-shift — routine for inspectors on the road. Send them
        // to sign in and back to the report. The print fallback is NOT the answer
        // here: it navigates to the preview page, which just bounces to /login too,
        // with nothing explaining why the download vanished.
        window.location.href = `/login?redirect=${encodeURIComponent(`/reports/${reportId}/preview`)}`
        return
      }
      if (result !== 'ok') throw new Error('PDF unavailable')
      window.location.href = target
    } catch {
      // The server ANSWERED with a failure (render 500 / 404): its PDF is
      // unavailable — fall back to printing the clean report.
      setFallback(true)
      fallbackPrint()
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setNetError(false)
          void (fallback ? fallbackPrint() : downloadPdf())
        }}
        disabled={busy}
        className={className ?? 'btn-primary'}
        title={fallback ? 'Open the browser print dialog' : 'Download a print-ready A4 PDF'}
      >
        {busy ? (
          <Loader2 size={16} className="animate-spin" />
        ) : fallback ? (
          <Printer size={16} />
        ) : (
          <Download size={16} />
        )}
        {busy ? busyLabel : fallback ? fallbackLabel : label}
      </button>
      {/* Portalled + fixed: out of flow wherever the button sits (the editor's
          4-column action grid), and not trapped by that bar's backdrop-blur
          (which makes it the containing block for fixed children). Only ever
          set after a click, so `document` exists. */}
      {netError &&
        createPortal(
          <p
            role="alert"
            className="no-print fixed left-1/2 top-20 z-40 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 rounded-card border border-fail/30 bg-card px-3 py-2.5 text-center text-sm font-medium text-fail shadow-lg"
          >
            Couldn’t reach the server — try again.
          </p>,
          document.body,
        )}
    </>
  )
}
