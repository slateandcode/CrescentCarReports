'use client'

import { useEffect, useRef, useState } from 'react'
import { Download, Lock } from 'lucide-react'
import { cn } from '@/lib/utils'
import { loadMonthReport, loadPeriodReport, saveReportComments } from '@/app/(app)/marketing/actions'
import { LEAD_QUALITY_LABEL, dayLabel, viewDays, type LeadQualityNote, type MonthView, type ReportComments, type ReportWho } from '@/lib/marketing-halves'

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  // Phones read the file after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
const FAILED = 'Could not create the report. Check your connection and try again.'

/**
 * The month report: optional comments (saved as they're typed, printed last), then
 * the PDF download. Locked until the period is over and its ad spend is in.
 */
export function MonthReportCard({ who, ym, view, today, hasSpend, leads, comments }: { who: ReportWho; ym: string; view: MonthView; today: string; hasSpend: boolean; leads: number; comments: ReportComments }) {
  const [c, setC] = useState(comments)
  const [status, setStatus] = useState<{ text: string; bad?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const job = useRef<{ timer: ReturnType<typeof setTimeout>; value: ReportComments } | null>(null)
  const opens = viewDays(ym, view).end
  const ready = today >= opens

  const send = async () => {
    if (!job.current) return true
    clearTimeout(job.current.timer)
    const { value } = job.current
    job.current = null
    const r: { ok: boolean; error?: string } = await saveReportComments(who, ym, view, value).catch(() => ({ ok: false, error: 'Comments not saved. Check your connection.' }))
    if (!r.ok) setStatus({ text: r.error ?? 'Comments not saved.', bad: true })
    return r.ok
  }
  const latest = useRef(send)
  useEffect(() => {
    latest.current = send
  })
  useEffect(() => {
    const flush = () => void latest.current()
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [])
  const change = (p: Partial<ReportComments>) => {
    const value = { ...c, ...p }
    setC(value)
    setStatus(null)
    if (job.current) clearTimeout(job.current.timer)
    job.current = { value, timer: setTimeout(() => void latest.current(), 700) }
  }
  const make = async () => {
    setBusy(true)
    setStatus({ text: 'Creating…' })
    try {
      if (!(await send())) return
      const [r, pdf] = await Promise.all([loadMonthReport(who, ym, view), import('@/lib/marketing-pdf')])
      if (!r.ok) return setStatus({ text: r.error, bad: true })
      const name = pdf.monthFileName(who, ym, view)
      download(name, pdf.monthReportPdf(r.data))
      setStatus({ text: `Downloaded ${name}` })
    } catch (e) {
      console.error(e)
      setStatus({ text: FAILED, bad: true })
    } finally {
      setBusy(false)
    }
  }
  const includes =
    who === 'all'
      ? 'All channels together, with a side-by-side comparison. Comments are added if you write any.'
      : `Summary, profit calculation and ${leads} lead${leads === 1 ? '' : 's'}. Comments are added if you write any.`
  const label = 'mb-2 block text-[13.5px] font-semibold text-text-primary'
  return (
    <section className="space-y-5 rounded-card-lg border border-border bg-card p-5">
      <div>
        <h3 className="text-[17px] font-semibold text-text-primary">
          Manager’s comments <span className="text-[13px] font-normal text-text-secondary">(optional)</span>
        </h3>
        <p className="mt-0.5 text-[13px] text-text-secondary">Anything you add appears at the end of the report.</p>
      </div>
      <div>
        <p className={label}>Lead quality</p>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(LEAD_QUALITY_LABEL) as LeadQualityNote[]).map((q) => (
            <button
              key={q}
              type="button"
              aria-pressed={c.leadQuality === q}
              onClick={() => change({ leadQuality: c.leadQuality === q ? null : q })}
              className={cn('h-10 rounded-full border px-4 text-[13px] font-semibold', c.leadQuality === q ? 'border-accent bg-accent text-black' : 'border-border bg-surface text-text-secondary hover:bg-subtle')}
            >
              {LEAD_QUALITY_LABEL[q]}
            </button>
          ))}
        </div>
        <input aria-label="Lead quality detail" value={c.leadNote} maxLength={2000} onChange={(e) => change({ leadNote: e.target.value })} placeholder="What are you seeing?" className="input-base mt-2 text-sm" />
      </div>
      <label className="block">
        <span className={label}>Notes</span>
        <textarea rows={3} value={c.notes} maxLength={2000} onChange={(e) => change({ notes: e.target.value })} placeholder="What should be kept, stopped or changed?" className="input-base !h-auto w-full py-3 text-sm" />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <p role="status" className={cn('min-w-0 flex-1 text-[12.5px]', status?.bad ? 'font-medium text-fail' : 'text-text-secondary')}>
          {status?.text ?? (!ready ? `Opens on ${dayLabel(opens)}.` : !hasSpend ? who === 'all' ? 'Enter the ad spend on each channel page first.' : 'Enter the ad spend at the top first.' : includes)}
        </p>
        <button type="button" onClick={make} disabled={!ready || !hasSpend || busy} className="btn-primary h-12 text-sm disabled:opacity-40">
          {ready ? <Download size={16} /> : <Lock size={16} />} Download PDF report
        </button>
      </div>
    </section>
  )
}

/** Quarterly / annual report: any time, marked "so far" until the period is over. */
export function PeriodReportCard({ who, kind, year, quarter, today }: { who: ReportWho; kind: 'quarter' | 'year'; year: number; quarter: number; today: string }) {
  const [status, setStatus] = useState<{ text: string; bad?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const last = kind === 'quarter' ? new Date(Date.UTC(year, quarter * 3, 0)).toISOString().slice(0, 10) : `${year}-12-31`
  const running = today <= last
  const make = async () => {
    setBusy(true)
    setStatus({ text: 'Creating…' })
    try {
      const [r, pdf] = await Promise.all([loadPeriodReport(kind, year), import('@/lib/marketing-pdf')])
      if (!r.ok) return setStatus({ text: r.error, bad: true })
      const soFar = running ? ` (so far, up to ${dayLabel(today)})` : ''
      const name = pdf.periodFileName(who, kind, year, quarter)
      download(name, kind === 'quarter' ? pdf.quarterReportPdf(who, year, quarter, r.records, soFar) : pdf.yearReportPdf(who, year, r.records, soFar))
      setStatus({ text: `Downloaded ${name}` })
    } catch (e) {
      console.error(e)
      setStatus({ text: FAILED, bad: true })
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-card-lg border border-border bg-card p-5">
      <div className="min-w-0">
        <h3 className="text-[17px] font-semibold text-text-primary">
          {kind === 'quarter' ? 'Quarterly' : 'Annual'} report · {kind === 'quarter' ? `Q${quarter} ${year}` : year}
        </h3>
        <p role="status" className={cn('mt-0.5 text-[13px]', status?.bad ? 'font-medium text-fail' : 'text-text-secondary')}>
          {status?.text ?? `Compared with the three ${kind === 'quarter' ? 'quarters' : 'years'} before.${running ? ' Not finished yet, so it is marked “so far”.' : ''}`}
        </p>
      </div>
      <button type="button" onClick={make} disabled={busy} className="btn-primary h-12 text-sm disabled:opacity-40">
        <Download size={16} /> Download PDF report
      </button>
    </section>
  )
}
