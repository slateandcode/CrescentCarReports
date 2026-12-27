'use server'

import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser, inspects } from '@/lib/auth'
import { triggerPdfPrerender } from '@/lib/pdf-prerender'
import { generatePublicId } from '@/lib/utils'
import { computeCounts, mergeFindings, seedDefaultChecklist } from '@/lib/report-utils'
import { validateForCompletion } from '@/lib/report-validation'
import { VALID_BRANDS } from '@/lib/report-brand'
import { trainingCompletionError } from '@/lib/training'
import { jobCompletionError } from '@/lib/report-job'
import { unsentYesterday } from '@/lib/journeys'
import { cancelWalkInJobs, createWalkInJob, syncWalkInJob, walkInJobsOf, type WalkInInput } from '@/lib/walk-in'
import { getTraineeLookup } from '@/lib/payroll'
import type {
  ChecklistData,
  CriticalFinding,
  InspectionReport,
  PackageType,
  PhotoRef,
  ReportBrand,
} from '@/lib/report-types'

const VALID_PACKAGES: PackageType[] = ['standard', 'comprehensive', 'premium', 'supercar']

/** Today in Dubai (YYYY-MM-DD) — pay roles change on Dubai days, not UTC ones. */
const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

/**
 * Create a fresh draft report for the chosen package and open its editor.
 *
 * `brand` is whose document comes out (migration 022) and is fixed here, at
 * creation — it is deliberately absent from the saveReport allowlist, so a
 * report cannot change identity part-way through an inspection.
 */
const WALK_IN_PAYMENTS = ['cash', 'online', 'bank_transfer', 'invoice', 'none']

/**
 * A report started from "Choose a package" (no booking). With `job` it also
 * creates the walk-in job behind it (D1: price + how the customer paid), so
 * revenue, cash custody, the source question and travel work as for any job.
 * A trainee's report (v591: they use this builder too) is a trainee report —
 * report_role 'training', no job, no customer money — paired with the customer
 * report of the same car on Reports ▸ Compare (lib/training.ts).
 * Returns an error to show; on success it redirects to the editor.
 */
export async function createReport(
  packageType: PackageType,
  brand: ReportBrand = 'crescent',
  job?: WalkInInput,
  /**
   * The client's idempotency key for this start (one per package choice). On a
   * flaky connection the first call can commit while its reply is lost; the
   * retry then lands on the SAME report (and walk-in job) instead of creating a
   * second report — and, for a cash walk-in, a second lot of cash "held".
   */
  requestKey?: string,
): Promise<{ error: string } | void> {
  if (!VALID_PACKAGES.includes(packageType)) return { error: 'Invalid package.' }
  if (!VALID_BRANDS.includes(brand)) return { error: 'Invalid brand.' }
  if (job && (!WALK_IN_PAYMENTS.includes(job.payment) || !Number.isFinite(job.price) || job.price < 0 || job.price > 100_000)) {
    return { error: 'Check the price and how the customer paid.' }
  }

  const session = await getSessionUser()
  if (!session) redirect('/login')
  const isTrainee = await getTraineeLookup().catch(() => () => false)
  const trainee = isTrainee(session.id, dubaiToday())
  // A trainee report is internal practice: never a walk-in job, never revenue or cash.
  if (trainee) job = undefined

  // Same person + key + package + brand → the same public_id, so a retry finds
  // the report its first attempt created. Still unguessable: the key is a random
  // UUID that never leaves the client except in this call.
  const key = typeof requestKey === 'string' && /^[\w-]{16,64}$/.test(requestKey) ? requestKey : null
  const publicId = key ? createHash('sha256').update(`${session.id}:${key}:${packageType}:${brand}`).digest('hex').slice(0, 32) : generatePublicId()

  if (IS_DEMO) {
    const { demoCreateReport, demoListReports, demoSaveReport } = await import('@/lib/demo')
    const prior = key ? demoListReports().find((r) => r.public_id === publicId) : undefined
    const r = prior ?? demoCreateReport(packageType, brand)
    // The author is whoever started it (the demo store defaults to the CEO's profile).
    if (!prior) demoSaveReport(r.id, { inspector_id: session.id, ...(key ? { public_id: publicId } : {}), ...(trainee ? { report_role: 'training' as const } : {}) })
    if (job) await createWalkInJob(r.id, packageType, brand, job, session)
    revalidatePath('/reports')
    revalidatePath('/dashboard')
    redirect(`/reports/${r.id}/edit`)
  }

  const supabase = await createClient()

  // A retry of a start that already committed: open that report (and make sure its job exists).
  const findPrior = async () => {
    if (!key) return null
    const { data: prior } = await supabase.from('inspection_reports').select('id').eq('public_id', publicId).maybeSingle()
    return (prior?.id as string | undefined) ?? null
  }
  const openExisting = async (id: string): Promise<never> => {
    if (job) await createWalkInJob(id, packageType, brand, job, session)
    revalidatePath('/reports')
    revalidatePath('/bookings')
    redirect(`/reports/${id}/edit`)
  }
  const priorId = await findPrior()
  if (priorId) return openExisting(priorId)

  // Issue a sequential reference (CCR-YYYY-0001) via the DB function.
  const { data: reference, error: refErr } = await supabase.rpc('next_report_reference')
  if (refErr || !reference) throw new Error('Could not allocate a report reference.')

  // Default-pass (brief item 4): seed every check as Pass / every panel Original
  // so the inspector only changes what fails. completed === total from the start.
  const checklist = seedDefaultChecklist(packageType)

  const { data, error } = await supabase
    .from('inspection_reports')
    .insert({
      report_reference: reference,
      public_id: publicId,
      inspector_id: session.id,
      status: 'draft',
      package_type: packageType,
      report_brand: brand,
      // Migration 037's column; a trainee's report is a trainee report from the start.
      ...(trainee ? { report_role: 'training' } : {}),
      vehicle_make: '',
      vehicle_model: '',
      checklist,
      critical_findings: [],
      photos: [],
      counts: computeCounts(packageType, checklist),
    })
    .select('id')
    .single()

  if (error || !data) {
    // Two copies of the same start racing: the other one's insert won the public_id.
    if (error?.code === '23505' && key) {
      const raced = await findPrior()
      if (raced) return openExisting(raced)
    }
    return { error: error?.message || 'Could not create the report.' }
  }

  // D1: the job behind a walk-in report (best effort — the report stands either way).
  if (job) await createWalkInJob(data.id, packageType, brand, job, session)

  revalidatePath('/reports')
  revalidatePath('/dashboard')
  revalidatePath('/bookings')
  redirect(`/reports/${data.id}/edit`)
}

/** Fields the editor may patch. Everything optional — autosave sends deltas. */
export interface ReportPatch {
  customer_name?: string | null
  customer_phone?: string | null
  customer_email?: string | null
  vehicle_make?: string
  vehicle_model?: string
  vehicle_year?: string | null
  vin?: string | null
  plate_number?: string | null
  odometer?: string | null
  regional_specs?: string | null
  transmission?: string | null
  fuel_type?: string | null
  engine_size?: string | null
  exterior_colour?: string | null
  inspection_location?: string | null
  inspection_date?: string | null
  inspection_time?: string | null
  main_vehicle_image_url?: string | null
  overall_condition?: string | null
  buyer_recommendation?: string | null
  inspector_summary?: string | null
  price_negotiation_notes?: string | null
  hide_branding?: boolean
  checklist?: ChecklistData
  critical_findings?: CriticalFinding[]
  photos?: PhotoRef[]
}

export interface SaveResult {
  ok: boolean
  error?: string
  /** True when an optimistic-concurrency precondition matched 0 rows: the report
   *  was changed elsewhere since `expectedUpdatedAt`. The caller should stop
   *  autosaving and prompt for a reload rather than treating it as a transient
   *  error. */
  conflict?: boolean
  updated_at?: string
  /** completeReport: yesterday (YYYY-MM-DD) when that day's journey was never sent. */
  unsentJourney?: string | null
  counts?: ReturnType<typeof computeCounts>
  critical_findings?: CriticalFinding[]
}

/**
 * Persist an editor patch. Counts and auto critical-findings are always
 * recomputed server-side from the package + checklist so they can't drift.
 *
 * Optimistic concurrency: when `expectedUpdatedAt` is supplied (the row's
 * `updated_at` the editor last saw), the UPDATE is gated on it. If another
 * tab/user has since saved, `updated_at` no longer matches, the UPDATE touches
 * 0 rows, and we return `{ ok: false, conflict: true }` instead of silently
 * clobbering their whole report.
 *
 * Lost-reply self-heal: on flaky field connections a save routinely COMMITS
 * server-side while its response never reaches the phone. The editor's retry
 * then carries the old `expectedUpdatedAt` and would trip the gate on the
 * row its own save just wrote — a false "changed elsewhere" that froze the
 * editor and forced a lossy reload (the recurring single-editor conflict the
 * inspectors reported). To tell "someone else saved" apart from "my own save's
 * reply got lost", each editor session sends a random `writerToken`, stamped
 * into the server-derived `counts` jsonb (`_writer`) on every save — a real
 * column needs a migration we can't apply from here, and `counts` is already
 * server-recomputed on every editor save, so the stamp can never go stale
 * relative to the write it describes. On a gate miss we re-read the row: if
 * its `_writer` is OUR token, the previous write was ours — adopt the row's
 * `updated_at` and retry once (this patch supersedes the lost one; the
 * allowlist means we can never clobber status/inspector changes made by
 * others). Any other token is a genuine concurrent editor → conflict.
 */
export async function saveReport(
  id: string,
  patch: ReportPatch,
  expectedUpdatedAt?: string,
  writerToken?: string,
): Promise<SaveResult> {
  if (IS_DEMO) {
    const { demoSaveReport } = await import('@/lib/demo')
    const next = demoSaveReport(id, patch as Partial<InspectionReport>)
    if (!next) return { ok: false, error: 'Report not found.' }
    return {
      ok: true,
      updated_at: next.updated_at,
      counts: next.counts as ReturnType<typeof computeCounts>,
      critical_findings: next.critical_findings,
    }
  }

  // Server actions are public endpoints: re-verify the session on every mutation
  // rather than trusting RLS or the throttled middleware suspension check.
  const session = await getSessionUser()
  if (!session) return { ok: false, error: 'Your session has expired. Please sign in again.' }

  const supabase = await createClient()

  const { data: existing } = await supabase
    .from('inspection_reports')
    .select('package_type, checklist, critical_findings, status')
    .eq('id', id)
    .maybeSingle()

  if (!existing) return { ok: false, error: 'Report not found or access denied.' }

  const pkg = existing.package_type as PackageType
  const checklist = (patch.checklist ?? existing.checklist ?? {}) as ChecklistData
  const counts = computeCounts(pkg, checklist)
  const storedFindings = (patch.critical_findings ??
    existing.critical_findings ??
    []) as CriticalFinding[]
  const critical_findings = mergeFindings(pkg, checklist, storedFindings)

  // Mass-assignment guard: a server action is a public POST and the ReportPatch
  // type is erased at runtime, so NEVER spread the raw patch into the UPDATE.
  // Copy only an explicit allowlist of inspector-editable columns. This keeps a
  // crafted call from forcing status='completed' (bypassing validateForCompletion),
  // overwriting the unguessable public_id / the UNIQUE report_reference, or
  // reassigning inspector_id. Status transitions go only through
  // completeReport/reopenReport/setReportStatus; counts + critical_findings are
  // recomputed below and never trusted from the client.
  const MUTABLE_COLUMNS: (keyof ReportPatch)[] = [
    'customer_name',
    'customer_phone',
    'customer_email',
    'vehicle_make',
    'vehicle_model',
    'vehicle_year',
    'vin',
    'plate_number',
    'odometer',
    'regional_specs',
    'transmission',
    'fuel_type',
    'engine_size',
    'exterior_colour',
    'inspection_location',
    'inspection_date',
    'inspection_time',
    'main_vehicle_image_url',
    'overall_condition',
    'buyer_recommendation',
    'inspector_summary',
    'price_negotiation_notes',
    'hide_branding',
    'checklist',
    'photos',
  ]
  const update: Record<string, unknown> = {}
  for (const key of MUTABLE_COLUMNS) {
    if (key in patch) update[key] = patch[key]
  }
  // The stored counts carry the writer stamp (see the self-heal doc above);
  // the counts RETURNED to the caller stay clean. Nothing reads counts by
  // iteration, so the extra key is invisible to every consumer.
  update.counts = writerToken ? { ...counts, _writer: writerToken } : counts
  update.critical_findings = critical_findings

  // Optimistic-concurrency gate: only update if the row still has the
  // updated_at the editor last observed. A stale value matches 0 rows.
  const runUpdate = (gate?: string) => {
    let query = supabase.from('inspection_reports').update(update).eq('id', id)
    if (gate) query = query.eq('updated_at', gate)
    return query.select('updated_at').maybeSingle()
  }

  let { data, error } = await runUpdate(expectedUpdatedAt)
  if (error) return { ok: false, error: error.message }

  if (!data && expectedUpdatedAt && writerToken) {
    // Gate missed. Before declaring a conflict, check WHO made the write that
    // moved updated_at: if the row still carries OUR writer stamp, it was this
    // editor's own committed-but-unacknowledged save (lost reply on a flaky
    // connection) — adopt the row's updated_at and retry once. A second miss
    // means a genuine concurrent writer snuck in → fall through to conflict.
    const { data: row } = await supabase
      .from('inspection_reports')
      .select('updated_at, counts')
      .eq('id', id)
      .maybeSingle()
    const lastWriter = (row?.counts as { _writer?: string } | null)?._writer
    if (row && lastWriter === writerToken) {
      ;({ data, error } = await runUpdate(row.updated_at))
      if (error) return { ok: false, error: error.message }
    }
  }

  if (!data) {
    // No row matched. With a precondition this means a concurrent write moved
    // updated_at on (the row still exists / is accessible). Surface it as a
    // conflict so the editor can stop autosaving and ask for a reload.
    if (expectedUpdatedAt) {
      return {
        ok: false,
        conflict: true,
        error: 'This report was changed elsewhere. Reload to get the latest version.',
      }
    }
    return { ok: false, error: 'Save failed.' }
  }

  if (existing.status === 'completed') {
    // The PDF cache is keyed on updated_at, so this save just orphaned the
    // pre-rendered PDF of a COMPLETED (i.e. downloadable/shareable) report.
    // Re-render it in the background so the next download is a cache hit again
    // instead of falling onto the fragile cold-start live render.
    await triggerPdfPrerender(id)
  }

  return { ok: true, updated_at: data.updated_at, counts, critical_findings }
}

/**
 * A completed report finishes its job: the linked booking moves to "Completed"
 * (report_sent). Best effort — it never blocks completion. Inspectors can't
 * UPDATE bookings (RLS), so this runs as the service role; it only touches the
 * booking whose report_id is this report, and only from an active stage.
 */
async function completeLinkedBooking(reportId: string, reopen = false) {
  // Completing moves an active job to Completed; reopening moves it back to In Progress.
  const from = reopen ? ['report_sent'] : ['paid_new', 'time_confirmed', 'inspection_in_progress']
  const to = reopen ? 'inspection_in_progress' : 'report_sent'
  if (IS_DEMO) {
    const { demoBookingsState } = await import('@/lib/bookings-demo')
    const b = demoBookingsState().bookings.find((x) => x.report_id === reportId)
    if (b && from.includes(b.booking_status)) b.booking_status = to
  } else {
    if (!isServiceConfigured()) return
    const { error } = await createServiceClient().from('bookings').update({ booking_status: to }).eq('report_id', reportId).in('booking_status', from)
    if (error) console.error('[completeLinkedBooking] booking status not moved', error.message)
  }
  revalidatePath('/bookings')
}

/** Validate + mark a report completed. */
export async function completeReport(id: string): Promise<SaveResult> {
  if (IS_DEMO) {
    const { demoGetReport, demoSetStatus } = await import('@/lib/demo')
    const report = demoGetReport(id)
    if (!report) return { ok: false, error: 'Report not found.' }
    const result = validateForCompletion(report)
    const demoUser = await getSessionUser()
    const trainingError = await trainingCompletionError(report, { id: demoUser?.id ?? '', admin: demoUser?.profile.role === 'admin' }).catch(() => null)
    const jobError = demoUser ? await jobCompletionError(report, demoUser) : null
    if (!result.ok || trainingError || jobError) return { ok: false, error: [jobError, ...result.errors, trainingError].filter(Boolean).join(' ') }
    demoSetStatus(id, 'completed')
    await syncWalkInJob(report)
    await completeLinkedBooking(id)
    revalidatePath('/reports')
    revalidatePath('/dashboard')
    if (report.training_session_id) revalidatePath('/training')
    return { ok: true }
  }

  const session = await getSessionUser()
  if (!session) return { ok: false, error: 'Your session has expired. Please sign in again.' }

  const supabase = await createClient()
  const { data: report } = await supabase
    .from('inspection_reports')
    .select('*')
    .eq('id', id)
    .maybeSingle()

  if (!report) return { ok: false, error: 'Report not found or access denied.' }

  const result = validateForCompletion(report as InspectionReport)
  // Training sessions (037): a training report needs its session, each side is
  // submitted by its own person, and every checklist item must be answered.
  // A lookup error must never block a customer report (every inspector completes through here);
  // only a training report, which needs its session checked, is asked to retry.
  const trainingError = await trainingCompletionError(report as InspectionReport, { id: session.id, admin: session.profile.role === 'admin' }).catch(() =>
    (report as InspectionReport).report_role === 'training' ? 'Could not check the training session. Try again.' : null,
  )
  // v456: a job's report needs the customer's source (new customers) and the inspector's travel.
  const jobError = await jobCompletionError(report as InspectionReport, session)
  if (!result.ok || trainingError || jobError) return { ok: false, error: [jobError, ...result.errors, trainingError].filter(Boolean).join(' ') }

  // Return the post-update `updated_at` (moved by the DB trigger) so the editor
  // can re-adopt its optimistic-concurrency baseline. Without this, the editor's
  // baseline goes stale the moment a report is completed, and EVERY later edit —
  // including freshly-uploaded photos — false-conflicts, freezes autosave and
  // forces a reload (the "photos don't save after completing" bug).
  // Gated on the VALIDATED snapshot's updated_at: without it a concurrent save
  // that removes a completion prerequisite (e.g. deletes the last evidence
  // photo) between the read above and this update would complete a report that
  // no longer validates. A miss just means "changed mid-completion" — the
  // inspector taps Complete again against the fresh state.
  const { data, error } = await supabase
    .from('inspection_reports')
    .update({ status: 'completed', completed_at: new Date().toISOString() })
    .eq('id', id)
    .eq('updated_at', (report as InspectionReport).updated_at)
    .select('updated_at')
    .maybeSingle()

  if (error) return { ok: false, error: error.message }
  if (!data) {
    return { ok: false, error: 'The report changed while completing. Please try again.' }
  }

  revalidatePath('/reports')
  revalidatePath('/dashboard')
  revalidatePath(`/reports/${id}/preview`)
  revalidatePath('/training')
  // A walk-in job takes its customer + vehicle from the finished report (D1).
  await syncWalkInJob(report as InspectionReport).catch(() => null)
  await completeLinkedBooking(id)

  // Pre-render the PDF into the cache so the download is instant for the inspector
  // and the customer (the report is final at completion).
  const [, unsentJourney] = await Promise.all([triggerPdfPrerender(id), inspects(session) ? unsentYesterday(session.id) : null])
  return { ok: true, updated_at: data.updated_at, unsentJourney }
}

/** Move a completed report back to draft for further edits. */
export async function reopenReport(id: string): Promise<SaveResult> {
  if (IS_DEMO) {
    const { demoSetStatus } = await import('@/lib/demo')
    demoSetStatus(id, 'draft')
    await completeLinkedBooking(id, true)
    revalidatePath(`/reports/${id}/edit`)
    return { ok: true }
  }
  const session = await getSessionUser()
  if (!session) return { ok: false, error: 'Your session has expired. Please sign in again.' }

  const supabase = await createClient()
  // As in completeReport: hand the fresh updated_at back so the editor re-adopts
  // its concurrency baseline — otherwise the first save after a reopen
  // false-conflicts and freezes autosave.
  const { data, error } = await supabase
    .from('inspection_reports')
    .update({ status: 'draft', completed_at: null })
    .eq('id', id)
    .select('updated_at')
    .maybeSingle()
  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'Report not found or access denied.' }
  await completeLinkedBooking(id, true)
  revalidatePath(`/reports/${id}/edit`)
  return { ok: true, updated_at: data.updated_at }
}

export async function setReportStatus(
  id: string,
  status: 'draft' | 'archived',
): Promise<SaveResult> {
  // TS types are erased at runtime and this is an exported server action, so
  // enforce the allowlist — never let a crafted call slip 'completed' through
  // here (which would bypass validateForCompletion + the completed_at stamp).
  if (status !== 'draft' && status !== 'archived') {
    return { ok: false, error: 'Invalid status.' }
  }
  if (IS_DEMO) {
    const { demoSetStatus } = await import('@/lib/demo')
    demoSetStatus(id, status)
    revalidatePath('/reports')
    return { ok: true }
  }
  const session = await getSessionUser()
  if (!session) return { ok: false, error: 'Your session has expired. Please sign in again.' }

  const supabase = await createClient()
  // select() so an RLS-filtered 0-row update (not the caller's report) reads as
  // the failure it is, instead of a silent { ok: true } that changed nothing.
  const { data, error } = await supabase
    .from('inspection_reports')
    .update({ status })
    .eq('id', id)
    .select('id')
    .maybeSingle()
  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'Report not found or access denied.' }
  revalidatePath('/reports')
  return { ok: true }
}

/**
 * Delete a report. The remaining references are re-sequenced so the numbering
 * stays gapless (CCR-YYYY-0001, 0002 …) — handled in-memory in demo mode, and
 * by the `delete_report_renumber` RPC against Supabase. Returns a result so the
 * caller can decide where to navigate (list stays put; editor returns to list).
 */
export async function deleteReport(id: string): Promise<{ ok: boolean; error?: string }> {
  if (IS_DEMO) {
    const { demoDeleteReport } = await import('@/lib/demo')
    const walkIns = await walkInJobsOf(id)
    const existed = demoDeleteReport(id)
    if (existed) await cancelWalkInJobs(walkIns)
    revalidatePath('/reports')
    revalidatePath('/dashboard')
    return existed ? { ok: true } : { ok: false, error: 'Report not found.' }
  }

  // Admin-only: migration 008 tightened the table DELETE policy to admins, but the
  // delete_report_renumber RPC is SECURITY DEFINER and still authorises by
  // own-or-admin, so a non-admin inspector could otherwise delete their own report
  // (and re-sequence everyone's references). Enforce admin here, the only caller.
  const session = await getSessionUser()
  if (!session) return { ok: false, error: 'Your session has expired. Please sign in again.' }
  if (session.profile.role !== 'admin') {
    return { ok: false, error: 'Only admins can delete reports.' }
  }

  const supabase = await createClient()
  // A walk-in's job goes with it (D1) — read before the delete clears bookings.report_id.
  const walkIns = await walkInJobsOf(id).catch(() => [])
  const { error } = await supabase.rpc('delete_report_renumber', { p_report_id: id })
  if (error) {
    // 23503 = still referenced: the report is a line on an Alpha invoice (027).
    if (error.code === '23503') return { ok: false, error: 'This report is on an invoice. Remove it from the invoice (or delete the draft invoice) first.' }
    return { ok: false, error: error.message }
  }
  await cancelWalkInJobs(walkIns).catch(() => null)

  // The DB row is gone; now purge the report's storage. Without this every
  // cached PDF version and inspection photo (customer name, phone, VIN, car
  // photos) lived on in the private buckets forever — no other path ever
  // cleans a deleted report's objects (the PDF sweep only runs for reports
  // that still exist). Best-effort: the delete already succeeded, so log and
  // move on rather than failing the action over storage hiccups.
  try {
    const { createServiceClient } = await import('@/lib/supabase/server')
    const { REPORT_PDF_BUCKET } = await import('@/lib/pdf-cache')
    const { PHOTO_BUCKET } = await import('@/lib/utils')
    const svc = createServiceClient()
    // Both buckets nest at most two levels under the report id:
    // report-pdfs: {id}/{version}/{ref}.pdf plus legacy flat {id}/{version}.pdf
    // report-photos: {id}/{folder}/{uuid}.{ext}
    for (const bucket of [REPORT_PDF_BUCKET, PHOTO_BUCKET]) {
      const { data: top } = await svc.storage.from(bucket).list(id, { limit: 1000 })
      const paths: string[] = []
      for (const entry of top ?? []) {
        if (entry.id) {
          paths.push(`${id}/${entry.name}`)
        } else {
          const { data: nested } = await svc.storage
            .from(bucket)
            .list(`${id}/${entry.name}`, { limit: 1000 })
          for (const f of nested ?? []) paths.push(`${id}/${entry.name}/${f.name}`)
        }
      }
      if (paths.length) {
        const { error: rmErr } = await svc.storage.from(bucket).remove(paths)
        if (rmErr) console.error(`[deleteReport] purge failed for ${bucket}`, rmErr)
      }
    }
  } catch (e) {
    console.error('[deleteReport] storage purge failed', e)
  }

  revalidatePath('/reports')
  revalidatePath('/dashboard')
  return { ok: true }
}
