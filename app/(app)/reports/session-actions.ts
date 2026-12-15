'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getSessionUser } from '@/lib/auth'
import { IS_DEMO } from '@/lib/env'
import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { computeCounts } from '@/lib/report-utils'
import { generatePublicId } from '@/lib/utils'
import { isCashDue } from '@/lib/booking-types'
import { isB2B } from '@/lib/b2b-accounts'
import { blankSessionChecklist, linkReportToSession, loadSessionForAction, reportPrefill, type EnrichedSession, type SessionBooking } from '@/lib/training'

/**
 * "Start my report" on an assigned training inspection (My Jobs). v591 removed
 * the Training page and its review / feedback workflow; this is the one session
 * action left. Server actions are public endpoints, so it re-checks who is
 * asking: only the session's main inspector or its trainee.
 */

export interface TrainingActionResult {
  ok: boolean
  error?: string
  /** A cash job: confirm the cash is in hand before the report starts. */
  code?: 'CASH_GATE'
}

const NO_SESSION = 'This training session no longer exists.'
const SESSION_ID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|demo-[\w-]+)$/i

async function who() {
  const s = await getSessionUser()
  if (!s) return null
  return { id: s.id, admin: s.profile.role === 'admin', name: s.profile.full_name }
}

/** RLS messages → what the person should read. */
function friendly(message: string): string {
  if (message.includes('TRAINING_LINK_FORBIDDEN')) return 'This report can’t be linked to that training session.'
  return message
}

// ── Start a side's report ────────────────────────────────────────────────────

const CASH_RPC_ERRORS: [string, string][] = [
  ['NOT_YET', 'Cash can only be confirmed on the inspection day.'],
  ['FORBIDDEN', 'Only the assigned inspector can confirm this cash.'],
  ['CANCELLED', 'This booking was cancelled.'],
  ['MONTH_FINALIZED', 'This month’s cash is already finalized. Ask the CEO to reopen it, then try again.'],
]

const openHref = (id: string, status: string | null | undefined) => (status === 'completed' ? `/reports/${id}/preview` : `/reports/${id}/edit`)

/**
 * "Start my report" on a training session. The trainee gets an internal
 * training report; the main inspector gets (or reopens) the booking's
 * customer report. Both start blank — every item needs an explicit answer —
 * prefilled from the booking. Redirects into the editor.
 */
export async function startSessionReport(sessionId: string, opts: { cashCollected?: boolean } = {}): Promise<TrainingActionResult> {
  const user = await who()
  if (!user) return { ok: false, error: 'Sign in again to start this report.' }
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return { ok: false, error: NO_SESSION }
  const e = await loadSessionForAction(sessionId)
  if (!e || e.row.cancelled_at) return { ok: false, error: NO_SESSION }
  const side = e.row.trainee_id === user.id ? 'trainee' : e.row.main_inspector_id === user.id ? 'main' : null
  if (!side) return { ok: false, error: 'Only the main inspector and the trainee start reports for this session.' }
  const b = e.booking
  if (!b) return { ok: false, error: 'The booking for this session is missing.' }

  if (side === 'trainee') {
    if (e.trainee) redirect(openHref(e.trainee.id, e.trainee.status))
    if (b.booking_status === 'cancelled') return { ok: false, error: 'This booking was cancelled.' }
    const id = await createTraineeReport(e, b, user.id)
    if (typeof id !== 'string') return id
    revalidatePath('/reports')
    redirect(`/reports/${id}/edit`)
  }

  // Main inspector: the booking's own customer report.
  const existing = b.report_id ?? e.main?.id ?? null
  if (existing) {
    await linkReportToSession(b.id, existing)
    redirect(openHref(existing, e.main?.id === existing ? e.main.status : null))
  }
  if (b.booking_status === 'cancelled') return { ok: false, error: 'This booking was cancelled.' }
  // Completed already without a linked report: never start a duplicate customer report (v343).
  if (b.booking_status === 'report_sent') return { ok: false, error: 'This job’s report is already completed.' }
  const id = await createMainReport(e, b, user, opts.cashCollected === true)
  if (typeof id !== 'string') return id
  revalidatePath('/reports')
  revalidatePath('/my-jobs')
  revalidatePath('/bookings')
  redirect(`/reports/${id}/edit`)
}

async function createTraineeReport(e: EnrichedSession, b: SessionBooking, userId: string): Promise<string | TrainingActionResult> {
  const pkg = b.package_id
  const checklist = blankSessionChecklist(pkg)
  if (IS_DEMO) {
    const [{ demoCreateReport, demoSaveReport, demoDeleteReport }, { demoClaimSessionReport }] = await Promise.all([import('@/lib/demo'), import('@/lib/training-demo')])
    const r = demoCreateReport(pkg, 'crescent')
    demoSaveReport(r.id, { ...reportPrefill(b), inspector_id: userId, report_role: 'training', training_session_id: e.row.id, checklist })
    const holder = demoClaimSessionReport(e.row.id, 'trainee', r.id)
    if (holder !== r.id) demoDeleteReport(r.id)
    return holder ?? r.id
  }
  // The session row is claimed as the service role (the trainee can't update sessions under RLS).
  if (!isServiceConfigured()) return { ok: false, error: 'Ask an admin to start this report.' }
  const supabase = await createClient()
  const { data: reference, error: refErr } = await supabase.rpc('next_report_reference')
  if (refErr || !reference) return { ok: false, error: 'Could not allocate a report reference.' }
  const { data: report, error } = await supabase
    .from('inspection_reports')
    .insert({
      report_reference: reference,
      public_id: generatePublicId(),
      inspector_id: userId,
      status: 'draft',
      ...reportPrefill(b),
      report_brand: 'crescent',
      report_role: 'training',
      training_session_id: e.row.id,
      checklist,
      critical_findings: [],
      photos: [],
      counts: computeCounts(pkg, checklist),
    })
    .select('id')
    .single()
  if (error || !report) return { ok: false, error: friendly(error?.message || 'Could not create the report.') }
  const id = report.id as string
  // Claim the session's trainee slot atomically: a double tap can't leave two reports.
  const svc = createServiceClient()
  const { data: claimed, error: claimErr } = await svc.from('training_sessions').update({ trainee_report_id: id }).eq('id', e.row.id).is('trainee_report_id', null).select('id').maybeSingle()
  if (claimErr || !claimed) {
    await svc.from('inspection_reports').delete().eq('id', id)
    if (claimErr) return { ok: false, error: `Could not link the report: ${claimErr.message}` }
    const { data: fresh } = await svc.from('training_sessions').select('trainee_report_id').eq('id', e.row.id).maybeSingle()
    return (fresh?.trainee_report_id as string | undefined) ?? { ok: false, error: 'Could not start the report. Please try again.' }
  }
  return id
}

async function createMainReport(e: EnrichedSession, b: SessionBooking, user: { id: string; admin: boolean }, cashCollected: boolean): Promise<string | TrainingActionResult> {
  const pkg = b.package_id
  const checklist = blankSessionChecklist(pkg)
  const brand = isB2B(b.customer_source) ? b.customer_source : 'crescent'
  // The client's cash gate, as on My Jobs: the money is in hand before the report starts.
  // Only the main inspector gets here, so it applies to the manager doing his own
  // job too (his profile reads as admin): skipping it left his cash job "to
  // collect" forever, with the money never entering custody.
  const cashGate = (!user.admin || b.assigned_inspector === user.id) && isCashDue({ payment_method: b.payment_method, cash_collected_at: b.cash_collected_at, booking_status: b.booking_status })

  if (IS_DEMO) {
    const [{ demoCreateReport, demoSaveReport }, { demoBookingsState }, { demoClaimSessionReport }] = await Promise.all([
      import('@/lib/demo'),
      import('@/lib/bookings-demo'),
      import('@/lib/training-demo'),
    ])
    const live = demoBookingsState().bookings.find((x) => x.id === b.id)
    if (!live) return { ok: false, error: 'Booking not found.' }
    if (cashGate) {
      if (!cashCollected) return { ok: false, code: 'CASH_GATE', error: 'Confirm the cash first.' }
      live.cash_collected_at = new Date().toISOString()
      live.cash_collected_by = live.assigned_inspector
    }
    if (live.report_id) return live.report_id
    const r = demoCreateReport(pkg, brand)
    demoSaveReport(r.id, { ...reportPrefill(b), inspector_id: user.id, report_role: 'customer', training_session_id: e.row.id, checklist })
    live.report_id = r.id
    if (live.booking_status === 'paid_new' || live.booking_status === 'time_confirmed') live.booking_status = 'inspection_in_progress'
    demoClaimSessionReport(e.row.id, 'main', r.id)
    return r.id
  }

  if (!user.admin && !isServiceConfigured()) return { ok: false, error: 'Ask an admin to start this report.' }
  const supabase = await createClient()
  if (cashGate) {
    if (!cashCollected) return { ok: false, code: 'CASH_GATE', error: 'Confirm the cash first.' }
    const { error: cashErr } = await supabase.rpc('confirm_cash_collected', { p_booking_id: b.id })
    if (cashErr && !cashErr.message.includes('ALREADY_COLLECTED')) {
      const hit = CASH_RPC_ERRORS.find(([k]) => cashErr.message.includes(k))
      return { ok: false, error: hit ? hit[1] : 'Could not record the cash. Try again.' }
    }
    revalidatePath('/cash')
  }
  const linker = user.admin ? supabase : createServiceClient()
  const { data: reference, error: refErr } = await supabase.rpc('next_report_reference')
  if (refErr || !reference) return { ok: false, error: 'Could not allocate a report reference.' }
  const { data: report, error } = await supabase
    .from('inspection_reports')
    .insert({
      report_reference: reference,
      public_id: generatePublicId(),
      inspector_id: user.id,
      status: 'draft',
      ...reportPrefill(b),
      report_brand: brand,
      report_role: 'customer',
      training_session_id: e.row.id,
      checklist,
      critical_findings: [],
      photos: [],
      counts: computeCounts(pkg, checklist),
    })
    .select('id')
    .single()
  if (error || !report) return { ok: false, error: friendly(error?.message || 'Could not create the report.') }
  let id = report.id as string

  // Claim the booking (as createReportFromBooking does): only link while it has no report.
  const bookingUpdate: Record<string, unknown> = { report_id: id }
  if (b.booking_status === 'paid_new' || b.booking_status === 'time_confirmed') bookingUpdate.booking_status = 'inspection_in_progress'
  const { data: claimed, error: linkErr } = await linker.from('bookings').update(bookingUpdate).eq('id', b.id).is('report_id', null).select('id').maybeSingle()
  if (linkErr) {
    await linker.from('inspection_reports').delete().eq('id', id)
    return { ok: false, error: `Could not link the report to the booking: ${linkErr.message}. Please try again.` }
  }
  if (!claimed) {
    await linker.from('inspection_reports').delete().eq('id', id)
    const { data: fresh } = await linker.from('bookings').select('report_id').eq('id', b.id).maybeSingle()
    const existing = (fresh as { report_id: string | null } | null)?.report_id
    if (!existing) return { ok: false, error: 'Could not create the report. Please try again.' }
    id = existing
  }
  await linkReportToSession(b.id, id)
  return id
}
