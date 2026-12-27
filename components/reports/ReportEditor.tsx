'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Settings2, User, Car, ClipboardList, Armchair } from 'lucide-react'
import { getTemplate } from '@/lib/report-templates'
import { brandConfig } from '@/lib/report-brand'
import { computeCounts, overallScore, recommendationFromScore, normalizeRecommendation, vehicleTitle } from '@/lib/report-utils'
import { validateForCompletion } from '@/lib/report-validation'
import Link from 'next/link'
import { AskDialog } from '@/components/my-jobs/AskDialog'
import askStyles from '@/components/my-jobs/ask.module.css'
import { saveReport, completeReport, reopenReport, type ReportPatch } from '@/app/(app)/reports/actions'
import { deletePhoto, pathFromStorageUrl } from '@/lib/photo-client'
import { PAINT_SECTION_ID } from '@/lib/issues'
import { isCustomItem } from '@/lib/report-items'
import type {
  InspectionReport,
  ChecklistData,
  ChecklistItemState,
  PhotoRef,
} from '@/lib/report-types'
import { cn } from '@/lib/utils'
import { REGIONAL_SPECS, TRANSMISSIONS, FUEL_TYPES, EMIRATES, VEHICLE_PLACEHOLDERS } from '@/lib/options'
import { BOOKABLE_TIMES, timeLabel } from '@/lib/booking-types'
import type { JobContext } from '@/lib/report-job'
import { JobContextCard, SourcePrompt } from './JobCards'
import { StrictStatus } from './StatusControl'
import { itemStatus } from '@/lib/report-utils'
import { ReportSearch, SectionBar, TabPanel, tabOf, tabsFor, type SearchHit, type SectionTab } from './ReportSections'
import { SectionAccordion } from './SectionAccordion'
import { ChecklistSection } from './ChecklistSection'
import { FinalRecommendationForm } from './FinalRecommendationForm'
import { MainImageUploader } from './MainImageUploader'
import { PhotoUploader } from './PhotoUploader'
import { TextField, SelectField } from '@/components/ui/Field'
import { ReportTopBar, StickyReportActions, type SaveState } from './ReportEditorBars'
import { DeleteReportButton } from './DeleteReportButton'
import { PhotoCleanupContext } from './photo-cleanup'

const AUTOSAVE_MS = 1500

/**
 * Canonical form for draft-vs-server comparison. Raw JSON.stringify could never
 * say "equal" for a report with photos: every server load re-signs each photo
 * URL (fresh token/expiry in the query string) and Postgres jsonb re-orders
 * object keys — so the recovery banner cried wolf after every
 * committed-but-lost save, training inspectors to distrust (and Discard) the
 * one control that guards real unsaved work. Deep-sorts keys and strips the
 * volatile query from storage URLs; content differences still compare unequal.
 */
function canonicalize(value: unknown): unknown {
  if (typeof value === 'string') {
    const q = value.indexOf('?')
    return q !== -1 && value.includes('/storage/v1/object/') ? value.slice(0, q) : value
  }
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(value).sort()) {
      out[k] = canonicalize((value as Record<string, unknown>)[k])
    }
    return out
  }
  return value
}
function formsEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonicalize(a)) === JSON.stringify(canonicalize(b))
}

/** Every storage path a form references: gallery, checklist items and the main photo. */
function referencedPhotoPaths(f: Form): Set<string> {
  const out = new Set<string>()
  for (const p of f.photos ?? []) if (p?.path) out.add(p.path)
  for (const section of Object.values(f.checklist ?? {})) {
    for (const item of Object.values(section ?? {})) {
      for (const p of item?.photos ?? []) if (p?.path) out.add(p.path)
    }
  }
  const main = f.main_vehicle_image_url ? pathFromStorageUrl(f.main_vehicle_image_url) : null
  if (main) out.add(main)
  return out
}

/**
 * Delete retired photo files (photo-cleanup.ts) that NONE of `keep` references —
 * called after a successful save with the snapshot that save persisted and the
 * live form. A file the editor still shows, or that the saved report still
 * points at, is never touched. A failed delete goes back in the queue for the
 * next successful save; one that never succeeds is just an orphaned file.
 */
function purgeRetiredPhotos(queue: Map<string, PhotoRef>, ...keep: Form[]) {
  if (!queue.size) return
  const referenced = new Set<string>()
  for (const f of keep) for (const p of referencedPhotoPaths(f)) referenced.add(p)
  for (const [path, photo] of [...queue]) {
    if (referenced.has(path)) continue
    queue.delete(path)
    void deletePhoto(photo).then((ok) => {
      if (!ok) queue.set(path, photo)
    })
  }
}

/** Local editable slice of the report. */
type Form = Pick<
  InspectionReport,
  | 'customer_name'
  | 'customer_phone'
  | 'customer_email'
  | 'vehicle_make'
  | 'vehicle_model'
  | 'vehicle_year'
  | 'vin'
  | 'plate_number'
  | 'odometer'
  | 'regional_specs'
  | 'transmission'
  | 'fuel_type'
  | 'engine_size'
  | 'exterior_colour'
  | 'inspection_location'
  | 'inspection_date'
  | 'inspection_time'
  | 'main_vehicle_image_url'
  | 'buyer_recommendation'
  | 'inspector_summary'
  | 'price_negotiation_notes'
  | 'hide_branding'
> & {
  checklist: ChecklistData
  photos: PhotoRef[]
}

/** Shared stable reference for an unset section's state (see usage by memo). */
const EMPTY_SECTION_STATE: Record<string, ChecklistItemState> = {}

export function ReportEditor({
  report,
  inspectorName,
  canDelete = false,
  job = null,
}: {
  report: InspectionReport
  inspectorName: string
  canDelete?: boolean
  /**
   * The booking behind this report (v456): shown as read-only context, plus the
   * one missing customer detail (source). `job.locked` = the booking fields
   * can't be retyped by an inspector.
   */
  job?: JobContext | null
}) {
  const locked = Boolean(job?.locked)
  const [sourceSaved, setSourceSaved] = useState(!job?.needsSource)
  const [savedSource, setSavedSource] = useState<string | null>(null)
  const template = useMemo(() => getTemplate(report.package_type), [report.package_type])
  // Fixed at creation (migration 022) — not part of the form, so it needs no
  // memo dependency on anything the inspector can change.
  const brand = brandConfig(report)

  // The pristine server-loaded form. A stable reference (memoised on the report)
  // so the local-draft recovery effect can tell whether a stored draft actually
  // differs from what the server returned.
  const initialForm = useMemo<Form>(
    () => ({
      customer_name: report.customer_name,
      customer_phone: report.customer_phone,
      customer_email: report.customer_email,
      vehicle_make: report.vehicle_make,
      vehicle_model: report.vehicle_model,
      vehicle_year: report.vehicle_year,
      vin: report.vin,
      plate_number: report.plate_number,
      odometer: report.odometer,
      regional_specs: report.regional_specs,
      transmission: report.transmission,
      fuel_type: report.fuel_type,
      engine_size: report.engine_size,
      exterior_colour: report.exterior_colour,
      inspection_location: report.inspection_location,
      inspection_date: report.inspection_date,
      inspection_time: report.inspection_time,
      main_vehicle_image_url: report.main_vehicle_image_url,
      buyer_recommendation: normalizeRecommendation(report.buyer_recommendation) ?? null,
      inspector_summary: report.inspector_summary,
      price_negotiation_notes: report.price_negotiation_notes,
      // Boolean() guards rows loaded before migration 021 (and old local drafts)
      // where the column may be absent — absence must mean "branded", the default.
      hide_branding: Boolean(report.hide_branding),
      checklist: report.checklist || {},
      photos: report.photos || [],
    }),
    [report],
  )
  const [form, setForm] = useState<Form>(initialForm)
  // Per-report key for the local-storage draft backup. This is the safety net
  // that survives what a network save can't — reloads, crashes, force-close, and
  // long no-signal stretches in the field.
  const DRAFT_KEY = `ccr-draft:${report.id}`

  const [status, setStatus] = useState(report.status)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [saving, setSaving] = useState(false)
  const [completing, setCompleting] = useState(false)
  const [completeError, setCompleteError] = useState<string | null>(null)
  // Set when a save loses to a concurrent edit elsewhere. Once set we stop
  // autosaving (a reload is required) and show a banner; see doSave + the
  // autosave effect below.
  const [conflict, setConflict] = useState(false)
  // A local-storage draft found on mount that differs from the server copy —
  // unsaved work from a previous session on THIS device, offered for restore.
  const [recoverable, setRecoverable] = useState<Form | null>(null)

  const counts = useMemo(
    () => computeCounts(report.package_type, form.checklist),
    [report.package_type, form.checklist],
  )
  const score = useMemo(
    () => overallScore(report.package_type, form.checklist),
    [report.package_type, form.checklist],
  )
  const suggested = useMemo(() => recommendationFromScore(score), [score])

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const formRef = useRef(form)
  const dirtyRef = useRef(false)
  // Optimistic-concurrency baseline: the updated_at this editor last saw. Sent
  // as expectedUpdatedAt on each save and re-adopted from the server's response
  // so a normal run of saves from THIS editor keeps matching. A mismatch means
  // someone else saved → the server returns { conflict: true }.
  const baselineUpdatedAt = useRef(report.updated_at)
  // Random per-mount identity sent with every save. Lets the server tell "my
  // own save committed but its reply was lost on flaky mobile data" (self-heal
  // silently) apart from "another tab/user saved" (genuine conflict). A second
  // tab of the same report gets its own token, so real conflicts still surface.
  // Created lazily outside render — render must stay pure (react-hooks/purity).
  // Doubles as this TAB's identity for the localStorage draft (see the mirror
  // effect below), so one tab's save can't delete a sibling tab's backup.
  const writerToken = useRef<string | null>(null)
  const ensureWriterToken = () => {
    writerToken.current ??=
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`
    return writerToken.current
  }
  // True while the mount-time recovery prompt is undecided. Guards the draft
  // mirror: the first keystroke behind the banner must not overwrite the very
  // draft the inspector hasn't chosen to restore yet.
  const recoveryPendingRef = useRef(false)
  // Guards against overlapping in-flight saves: without it a slow save could
  // resolve after a newer one and adopt a stale baseline, losing updates.
  const inFlight = useRef(false)
  // Stop autosaving once a conflict is detected (kept in a ref so the autosave
  // effect's cleanup/closure always sees the latest value).
  const conflictRef = useRef(false)
  // The in-flight save's promise, so flush()/onComplete() can await the REAL
  // result instead of treating a coalesced (in-flight) call as a failure.
  const savePromise = useRef<Promise<boolean> | null>(null)
  // Monotonic edit counter. The value at save-start is captured in savingSeq; on
  // resolve we only clear the dirty flag if no NEWER edit landed while the save
  // was in flight — so a trailing edit is never reported "Saved" without being
  // persisted (it stays dirty and the re-armed debounce retries it).
  const editSeq = useRef(0)
  const savingSeq = useRef(0)
  // Always points at the latest doSave, so doSave's own re-arm timers can retry
  // without the callback referencing itself (which the hooks linter forbids).
  const doSaveRef = useRef<(() => Promise<boolean>) | null>(null)
  // Photo files the inspector stopped using (removed, replaced, rotated away),
  // keyed by storage path. Uploaders only RETIRE them (photo-cleanup.ts); they
  // are deleted after a save succeeds whose saved data no longer references
  // them — never before, so a failed/conflicted/never-sent save can't leave the
  // stored report pointing at a deleted file.
  const retiredPhotos = useRef(new Map<string, PhotoRef>())
  const retirePhoto = useCallback((photo: PhotoRef) => {
    if (photo.path) retiredPhotos.current.set(photo.path, photo)
  }, [])

  useEffect(() => {
    formRef.current = form
  }, [form])

  const doSave = useCallback(async (): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    // A conflict is terminal until reload — never try to save over the winner.
    if (conflictRef.current) return false
    // Coalesce overlapping saves: if one is already in flight, don't start a
    // second. Re-arm the debounce so the trailing edit IS retried once the
    // current save settles, and hand the caller the in-flight promise so an
    // explicit flush()/complete can await the real result rather than reading
    // this coalesced call as a failure.
    if (inFlight.current) {
      timer.current = setTimeout(() => void doSaveRef.current?.(), AUTOSAVE_MS)
      return savePromise.current ?? false
    }
    inFlight.current = true
    setSaving(true)
    setSaveState('saving')
    const run = (async (): Promise<boolean> => {
      const f = formRef.current
      // Snapshot the edit counter this save covers; a higher value on resolve
      // means a newer edit arrived mid-flight and must not be marked saved.
      savingSeq.current = editSeq.current
      // Manual findings are no longer authored here — the server re-derives auto
      // findings from Major issues. OMIT the key entirely (don't send []): the
      // server's `patch.critical_findings ?? existing.critical_findings` fallback
      // treats [] as an instruction to drop every stored finding, so sending it
      // permanently erased legacy hand-authored findings on the first autosave.
      const patch: ReportPatch = { ...f }
      // Re-arm the debounce so a failed/dropped save retries itself once the
      // connection recovers, instead of sitting unsaved until the next keystroke.
      const armRetry = () => {
        if (!timer.current && !conflictRef.current) {
          timer.current = setTimeout(() => void doSaveRef.current?.(), AUTOSAVE_MS)
        }
      }
      try {
        const result = await saveReport(report.id, patch, baselineUpdatedAt.current, ensureWriterToken())
        if (result.ok) {
          // Adopt the new baseline so the next save's precondition matches.
          if (result.updated_at) baselineUpdatedAt.current = result.updated_at
          // The server now holds `f` — retired photo files it no longer
          // references (and the live form doesn't either) can finally go. Held
          // while the recovery prompt is open: Restore may bring them back.
          if (!recoveryPendingRef.current) purgeRetiredPhotos(retiredPhotos.current, f, formRef.current)
          if (editSeq.current === savingSeq.current) {
            // Nothing changed during the save — it's fully persisted. Drop the
            // local backup; its presence on next load is what signals unsaved work.
            dirtyRef.current = false
            try {
              // Only drop OUR OWN backup (or an untagged legacy one). Two tabs
              // of the same report share this key; when a sibling tab is frozen
              // on a conflict its edits survive only in this mirror, and our
              // successful save must not destroy them.
              const raw = localStorage.getItem(DRAFT_KEY)
              const tab = raw ? (JSON.parse(raw) as { tab?: string } | null)?.tab : undefined
              if (!tab || tab === writerToken.current) localStorage.removeItem(DRAFT_KEY)
            } catch {
              /* storage unavailable — nothing to clean up */
            }
            setSaveState('saved')
          } else {
            // A trailing edit landed mid-flight: keep it dirty and let the
            // re-armed debounce (or flush) persist it next.
            setSaveState('unsaved')
            armRetry()
          }
          return editSeq.current === savingSeq.current
        }
        // A precondition mismatch is terminal: someone else saved. Freeze
        // autosave and ask for a reload rather than retrying over the winner.
        if (result.conflict) {
          conflictRef.current = true
          setConflict(true)
          setSaveState('error')
          return false
        }
        // Resolved non-conflict error (expired session, DB error): surface it
        // but keep retrying — the edit stays dirty.
        setSaveState('error')
        armRetry()
        return false
      } catch {
        // The save REJECTED — a dropped/aborted request on a flaky mobile
        // connection, a 5xx, or an RSC transport error. This is NOT a conflict:
        // keep the edit dirty and auto-retry. The finally below still clears
        // inFlight/saving, so a single dropped save can no longer wedge autosave
        // (and the disabled Save button) for the rest of the session — the bug
        // that silently dropped every edit made after one mobile network blip.
        setSaveState('error')
        armRetry()
        return false
      } finally {
        // Runs on EVERY outcome — resolve, resolved-error, or reject — so the
        // in-flight guard and the saving spinner always reset and the editor can
        // save again. This is the core data-loss fix.
        inFlight.current = false
        setSaving(false)
      }
    })()
    savePromise.current = run
    try {
      return await run
    } finally {
      if (savePromise.current === run) savePromise.current = null
    }
  }, [report.id, DRAFT_KEY])

  useEffect(() => {
    doSaveRef.current = doSave
  }, [doSave])

  // Flush pending edits before an in-editor client-side navigation (Preview /
  // back-to-Reports). Autosave's beforeunload only covers full page unloads, so
  // a <Link> navigation within the 1.5s debounce would otherwise drop the last
  // edit and render a stale preview/PDF. Best-effort: we await the save but the
  // caller navigates regardless, so a failed save can't trap the user here.
  // Returns whether everything is persisted, so callers that MUST run against
  // current server data (Generate AI Summary) can refuse to proceed on a failed
  // flush instead of silently drafting from a stale snapshot. Navigation
  // callers ignore the result — a failed save must never trap the user here.
  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (conflictRef.current) return false
    try {
      // Let any in-flight save land first (a coalesced doSave would otherwise
      // return immediately and we'd navigate before the write committed)…
      if (savePromise.current) await savePromise.current
      // …then persist the latest edit if anything is still unsaved, so the
      // preview/PDF renders current data rather than a stale snapshot.
      if (dirtyRef.current && !conflictRef.current) return await doSave()
      return !dirtyRef.current
    } catch {
      // Swallow — navigation proceeds either way; the edit stays dirty and the
      // destination still shows the last persisted state.
      return false
    }
  }, [doSave])

  // Debounced autosave whenever the form changes after the first render.
  const firstRender = useRef(true)
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    // Mirror the latest form to local storage on every change — synchronous and
    // network-independent, so a reload, crash, force-close or long dead-zone can
    // recover the work even when no server save has succeeded. Written before the
    // conflict check so edits made during a conflict are backed up too. Tagged
    // with this tab's identity so a sibling tab's save can't delete a backup it
    // doesn't own. NOT written while the recovery prompt is undecided — the
    // first keystroke behind the banner must not overwrite the previous
    // session's draft before the inspector chooses Restore or Discard.
    if (!recoveryPendingRef.current) {
      try {
        localStorage.setItem(
          DRAFT_KEY,
          JSON.stringify({ form, at: Date.now(), tab: ensureWriterToken() }),
        )
      } catch {
        // Storage full/unavailable (e.g. private mode) — best-effort; the server
        // save remains the primary path.
      }
    }
    // A detected conflict freezes autosave until the page is reloaded.
    if (conflictRef.current) return
    dirtyRef.current = true
    editSeq.current += 1
    setSaveState('unsaved')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void doSave(), AUTOSAVE_MS)
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [form, doSave, DRAFT_KEY])

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (dirtyRef.current) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  // Flush the latest edit when the tab is backgrounded or closed. beforeunload
  // (above) is unreliable on mobile and never fires when the OS freezes/discards
  // a backgrounded tab — the common way an inspector loses the last edit on a
  // phone. visibilitychange/pagehide ARE delivered on mobile, so save immediately
  // (bypassing the 1.5s debounce) while we still can.
  useEffect(() => {
    function flushOnHide() {
      if (document.visibilityState === 'hidden' && dirtyRef.current && !conflictRef.current) {
        void doSaveRef.current?.()
      }
    }
    document.addEventListener('visibilitychange', flushOnHide)
    window.addEventListener('pagehide', flushOnHide)
    return () => {
      document.removeEventListener('visibilitychange', flushOnHide)
      window.removeEventListener('pagehide', flushOnHide)
    }
  }, [])

  // On mount, surface any local-storage draft left by a previous session on this
  // device (a reload/crash/force-close before the work reached the server). Only
  // offer it if it actually differs from what the server returned this load.
  // ONCE per mount: the Job card's save refreshes the page (router.refresh
  // + revalidatePath), which hands in a new `report` and so a new initialForm. Re-
  // running then compared THIS session's not-yet-saved edits with the server copy,
  // raised a false "edits from a previous session" banner and stopped the backup
  // mirror — and "Restore" would roll back everything typed after the refresh.
  const recoveryChecked = useRef<string | null>(null)
  useEffect(() => {
    if (recoveryChecked.current === DRAFT_KEY) return
    recoveryChecked.current = DRAFT_KEY
    try {
      const raw = localStorage.getItem(DRAFT_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as { form?: Form } | null
      // formsEqual, not raw stringify: signed photo URLs and jsonb key order
      // differ on every load, which made content-identical drafts look like
      // unsaved work (a false banner after every committed-but-lost save).
      if (parsed?.form && !formsEqual(parsed.form, initialForm)) {
        recoveryPendingRef.current = true
        // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of a browser-only API (localStorage) on mount
        setRecoverable(parsed.form)
      } else {
        // Identical to the server copy (or junk) — nothing to recover.
        localStorage.removeItem(DRAFT_KEY)
      }
    } catch {
      // Corrupt/unavailable storage — ignore; the server copy still loads.
    }
  }, [DRAFT_KEY, initialForm])

  // Restore the local draft into the editor; the autosave effect then persists it
  // to the server (and a successful save clears the backup).
  function restoreDraft() {
    if (!recoverable) return
    recoveryPendingRef.current = false
    setForm(recoverable)
    setRecoverable(null)
  }
  // Keep the server copy and drop the local backup.
  function discardDraft() {
    recoveryPendingRef.current = false
    try {
      localStorage.removeItem(DRAFT_KEY)
    } catch {
      /* storage unavailable — nothing to drop */
    }
    setRecoverable(null)
  }

  // ─── field setters ──────────────────────────────────────────────────────
  function patch(p: Partial<Form>) {
    setForm((prev) => ({ ...prev, ...p }))
  }
  function setText<K extends keyof Form>(key: K, value: string) {
    patch({ [key]: value === '' ? null : (value as Form[K]) } as Partial<Form>)
  }
  // Accepts a value OR a React-style updater. The updater form is essential for
  // the async photo handlers: an upload that resolves after the inspector has
  // edited the same item must merge against the LATEST item state, not the stale
  // render-time closure (which would clobber the just-typed comment/status).
  // Stable across renders (setForm is stable) so memoized ChecklistSections only
  // re-render when their own data changes — a keystroke in one section no longer
  // re-renders all nine sections and their hundreds of item cards.
  const setItem = useCallback(
    (
      sectionId: string,
      itemId: string,
      // null takes an issue the inspector added off the report.
      next: ChecklistItemState | null | ((prev: ChecklistItemState) => ChecklistItemState),
    ) => {
      setForm((prev) => {
        const section = prev.checklist[sectionId] || {}
        if (next === null) {
          const rest = { ...section }
          delete rest[itemId]
          return { ...prev, checklist: { ...prev.checklist, [sectionId]: rest } }
        }
        const current = section[itemId] || {}
        const value = typeof next === 'function' ? next(current) : next
        // A photo or AI text that lands after its issue was removed has nowhere to go.
        if (isCustomItem(itemId) && !value.title) return prev
        let nextSection = { ...section, [itemId]: value }

        // Tyre spec auto-copy (brief item 7): when the FIRST tyre's manufacturer /
        // DOT / tread changes, mirror that change to the other corners — but only
        // the field(s) that actually changed, and only to a corner still IN SYNC
        // with the first tyre's PREVIOUS value. A corner the inspector typed
        // differently OR deliberately cleared has diverged, so it's left untouched
        // (this is what keeps a blanked corner from being silently re-filled).
        const TYRE_SPEC_FIELDS = ['tyreManufacturer', 'tyreDate', 'tread'] as const
        const specsChanged =
          sectionId === 'tyres-brakes' &&
          itemId === 'tyre-fl' &&
          TYRE_SPEC_FIELDS.some((f) => (current[f] ?? '') !== (value[f] ?? ''))
        if (specsChanged) {
          for (const target of ['tyre-fr', 'tyre-rl', 'tyre-rr']) {
            const cur = nextSection[target] || {}
            let patch = cur
            for (const f of TYRE_SPEC_FIELDS) {
              // Skip fields the inspector didn't just change on the first tyre.
              if ((current[f] ?? '') === (value[f] ?? '')) continue
              const targetVal = (cur[f] ?? '').trim()
              const prevFirst = (current[f] ?? '').trim()
              if (targetVal === prevFirst) {
                patch = { ...patch, [f]: value[f] ?? '' }
              }
            }
            if (patch !== cur) nextSection = { ...nextSection, [target]: patch }
          }
        }

        return {
          ...prev,
          checklist: { ...prev.checklist, [sectionId]: nextSection },
        }
      })
    },
    [],
  )

  // ─── sections (one shown at a time) ─────────────────────────────────────
  const tabs = useMemo(() => tabsFor(template), [template])
  const [tab, setTab] = useState<SectionTab>('Details')
  const [visits, setVisits] = useState<Partial<Record<SectionTab, number>>>({ Details: 0 })
  const navRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  // Where to land once the tab is on screen: a check the search picked, the problem list, or just the top.
  const [landing, setLanding] = useState<{ anchor: string | null } | null>(null)

  const openTab = useCallback((next: SectionTab, anchor: string | null = null) => {
    setTab(next)
    setVisits((v) => ({ ...v, [next]: (v[next] ?? 0) + 1 }))
    setLanding({ anchor })
  }, [])

  useEffect(() => {
    if (!landing) return
    const target = landing.anchor ? pageRef.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(landing.anchor)}"]`) : null
    if (!target) {
      // The bar doesn't follow the page: bring it back when it was scrolled away.
      const bar = navRef.current
      if (bar && bar.getBoundingClientRect().top < 0) bar.scrollIntoView()
      return
    }
    target.scrollIntoView({ block: target.offsetHeight < window.innerHeight * 0.6 ? 'center' : 'start' })
    target.classList.add('found')
    const t = setTimeout(() => target.classList.remove('found'), 2200)
    return () => {
      clearTimeout(t)
      target.classList.remove('found')
    }
  }, [landing])

  function fail(message: string) {
    setCompleteError(message)
    openTab('Summary', 'problems')
  }

  // The day before's journey was never sent: said after every completed report until it is.
  const [unsentJourney, setUnsentJourney] = useState<string | null>(null)

  async function onComplete() {
    setCompleteError(null)
    // What's missing is listed on Summary: go there instead of repeating it.
    if (problems.length) return openTab('Summary', 'problems')
    setCompleting(true)
    // Wait for any autosave already in flight to settle so the final save below
    // isn't coalesced into a spurious failure, then persist the latest snapshot.
    if (savePromise.current) {
      try {
        await savePromise.current
      } catch {
        /* fall through to the explicit save */
      }
    }
    let saved = false
    try {
      saved = await doSave()
    } catch {
      // doSave no longer rejects on the coalesced path after the in-flight fix,
      // but guard the explicit save anyway so a throw can never leave the
      // Complete button stuck spinning with no error shown.
      saved = false
    }
    if (!saved) {
      setCompleting(false)
      fail(
        conflictRef.current
          ? 'This report was changed elsewhere. Reload to get the latest version.'
          : 'Could not save before completing. Try again.',
      )
      return
    }
    // Guard the server action like every other network call here: a dropped
    // request REJECTS, and an unhandled throw would skip setCompleting(false),
    // wedging the Complete button in its spinning-disabled state until a full
    // reload — on exactly the flaky connections inspectors are on.
    let result: Awaited<ReturnType<typeof completeReport>>
    try {
      result = await completeReport(report.id)
    } catch {
      result = { ok: false, error: 'Could not reach the server. Check your connection and try again.' }
    }
    setCompleting(false)
    if (!result.ok) {
      fail(result.error || 'Could not complete the report.')
      return
    }
    // The completion UPDATE moved the row's updated_at (DB trigger) — re-adopt it
    // as the concurrency baseline. Without this every edit made after completing
    // (fixing a typo, adding a missed photo) false-conflicted against our own
    // completion write, froze autosave and silently dropped the work.
    if (result.updated_at) baselineUpdatedAt.current = result.updated_at
    setStatus('completed')
    if (result.unsentJourney) setUnsentJourney(result.unsentJourney)
  }

  // Reverse the Completed tick — move a completed report back to draft.
  async function onReopen() {
    setCompleteError(null)
    setCompleting(true)
    // Same rejection guard as onComplete — an unhandled throw would wedge the
    // button disabled until reload.
    let result: Awaited<ReturnType<typeof reopenReport>>
    try {
      result = await reopenReport(report.id)
    } catch {
      result = { ok: false, error: 'Could not reach the server. Check your connection and try again.' }
    }
    setCompleting(false)
    if (!result.ok) {
      fail(result.error || 'Could not reopen the report.')
      return
    }
    // Same as onComplete: the reopen UPDATE moved updated_at — re-adopt it so the
    // first edit after reopening doesn't false-conflict and freeze autosave.
    if (result.updated_at) baselineUpdatedAt.current = result.updated_at
    setStatus('draft')
  }

  const validation = validateForCompletion({ ...report, ...form, status } as InspectionReport)
  // Training-session reports (037): every check must be answered — no default Pass.
  const training = Boolean(report.training_session_id)
  const unanswered = training
    ? template.sections.reduce((n, sec) => n + sec.items.filter((it) => !itemStatus(form.checklist[sec.id]?.[it.id])).length, 0)
    : 0
  /** Everything the report still needs before it can be completed. */
  const problems = [
    job && !sourceSaved && 'Record how the customer found us (in Details).',
    unanswered > 0 && `Answer every check — ${unanswered} still to answer.`,
    ...(validation.ok ? [] : validation.errors),
  ].filter((e): e is string => Boolean(e))

  return (
    // Every uploader / adjuster below retires replaced files into this editor's
    // deferred cleanup queue instead of deleting them on the spot.
    <PhotoCleanupContext.Provider value={retirePhoto}>
    <div ref={pageRef} className="pb-44 md:pb-36">
      <ReportTopBar
        reference={report.report_reference}
        pkg={report.package_type}
        status={status}
        counts={counts}
        score={score}
        saveState={saveState}
      />

      {/* Unsaved-work recovery: a local backup from a previous session on this
          device that never reached the server. Offered so a reload/crash can't
          lose field work. */}
      {recoverable && (
        <div className="mt-3 rounded-card border border-accent/40 bg-accent-muted p-3 text-sm">
          <p className="font-semibold text-text-primary">Unsaved changes found on this device</p>
          <p className="mt-0.5 text-text-secondary">
            This report has edits from a previous session that never finished saving. Restore them?
          </p>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={restoreDraft} className="btn-primary h-9 px-3 text-sm">
              Restore unsaved changes
            </button>
            <button type="button" onClick={discardDraft} className="btn-secondary h-9 px-3 text-sm">
              Discard
            </button>
          </div>
        </div>
      )}

      {/* Optimistic-concurrency conflict: another tab/user saved over us.
          Autosave is frozen — the inspector must reload to get the latest. */}
      {conflict && (
        <div className="mt-3 rounded-card border border-fail/30 bg-fail-muted p-3 text-sm text-fail">
          <p className="font-semibold">This report was changed elsewhere.</p>
          <p className="mt-0.5">
            Saving is paused to avoid overwriting those changes.{' '}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="font-semibold underline underline-offset-2"
            >
              Reload
            </button>{' '}
            to get the latest version.
          </p>
          <p className="mt-1 text-xs">
            Don&apos;t worry — your work is backed up on this device. After reloading you&apos;ll
            be offered to restore anything that wasn&apos;t saved yet.
          </p>
        </div>
      )}

      <div ref={navRef} className="scroll-mt-28 md:scroll-mt-[150px]">
        <ReportSearch template={template} checklist={form.checklist} onPick={(hit: SearchHit) => openTab(hit.tab, hit.anchor)} />
        <SectionBar tabs={tabs} current={tab} onPick={openTab} />
      </div>

      {training && tab !== 'Details' && (
        <p className={cn('mb-3 rounded-card border px-3 py-2.5 text-sm', unanswered ? 'border-attention/40 bg-attention-muted text-text-primary' : 'border-pass/30 bg-pass-muted text-text-primary')}>
          {unanswered
            ? `Training inspection — answer every check (Pass, Minor or Major). ${unanswered} still to answer.`
            : 'Training inspection — every check answered.'}
        </p>
      )}

      <TabPanel name="Details" current={tab} visits={visits}>
        {/* The job behind the report (v456): context and the one missing customer detail. */}
        {/* A source saved just now shows on the Job card at once; the refresh
            SourcePrompt triggers then swaps in the server's copy. */}
        {job && <JobContextCard job={savedSource && !job.source ? { ...job, source: savedSource } : job} />}
        {job && !sourceSaved && (
          <SourcePrompt
            job={job}
            onSaved={(label) => {
              setSavedSource(label || null)
              setSourceSaved(true)
            }}
          />
        )}

        {/* 1. Report Setup */}
        <SectionAccordion
          title="Report Setup"
          subtitle="Package, schedule and main vehicle photo"
          icon={<Settings2 size={18} />}
          anchor="setup"
          defaultOpen
        >
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <p className="label-base">Package</p>
                <p className="rounded-input border border-border bg-surface px-3 py-2.5 text-sm font-semibold text-accent">
                  {template.name} · {template.pointLabel}
                </p>
              </div>
              <div>
                <p className="label-base">Reference</p>
                <p className="rounded-input border border-border bg-surface px-3 py-2.5 font-mono text-sm text-text-primary">
                  {report.report_reference}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 xs:grid-cols-2">
              <TextField
                label="Inspection date"
                type="date"
                value={form.inspection_date ?? ''}
                onChange={(e) => setText('inspection_date', e.target.value)}
                disabled={locked}
              />
              <label className="block">
                <span className="label-base">Inspection time</span>
                <select
                  className="input-base"
                  value={form.inspection_time ?? ''}
                  onChange={(e) => setText('inspection_time', e.target.value)}
                  disabled={locked}
                >
                  <option value="">Select…</option>
                  {BOOKABLE_TIMES.map((t) => (
                    <option key={t} value={t}>
                      {timeLabel(t)}
                    </option>
                  ))}
                  {/* Preserve a legacy / off-grid time saved before quarter hours were enforced. */}
                  {form.inspection_time && !(BOOKABLE_TIMES as readonly string[]).includes(form.inspection_time) && (
                    <option value={form.inspection_time}>{form.inspection_time}</option>
                  )}
                </select>
              </label>
            </div>

            <div>
              <p className="label-base">Inspector</p>
              <p className="rounded-input border border-border bg-surface px-3 py-2.5 text-sm text-text-primary">
                {inspectorName}
              </p>
            </div>

            <div>
              <p className="label-base">Main vehicle photo</p>
              <MainImageUploader
                reportId={report.id}
                url={form.main_vehicle_image_url}
                onChange={(url) => patch({ main_vehicle_image_url: url })}
              />
            </div>

            {/* White-label switch: some client businesses want the report with no
                identity on it at all. One toggle strips it — logo, marks,
                footers, domain, score naming and the company name in the
                disclaimer. Persists per report (hide_branding, migration 021);
                default is branded. It outranks the report's brand, so on an
                Alpha report it strips Alpha's identity rather than Crescent's —
                which is what the labels below say. */}
            <div className="flex items-center justify-between gap-3 rounded-input border border-border bg-surface px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary">{brand.name} branding</p>
                <p className="mt-0.5 text-xs text-text-muted">
                  {form.hide_branding
                    ? `Hidden — the report carries no ${brand.name} name or logo.`
                    : 'Shown on the report cover, headers, footers and score.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={!form.hide_branding}
                aria-label={`Show ${brand.name} branding on the report`}
                onClick={() => patch({ hide_branding: !form.hide_branding })}
                className={cn(
                  // The visible switch is 24px tall; the ::after pad makes the tap area ~44px.
                  "relative h-6 w-11 shrink-0 rounded-full transition-colors after:absolute after:-inset-x-1 after:-inset-y-2.5 after:content-['']",
                  form.hide_branding ? 'bg-border' : 'bg-accent',
                )}
              >
                <span
                  className={cn(
                    'absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-[left]',
                    form.hide_branding ? 'left-0.5' : 'left-[22px]',
                  )}
                />
              </button>
            </div>
          </div>
        </SectionAccordion>

        {/* 2. Customer Details */}
        <SectionAccordion title="Customer Details" subtitle={locked ? 'From the booking' : undefined} icon={<User size={18} />} anchor="customer">
          <div className="space-y-3">
            <TextField
              label="Customer name"
              optional
              value={form.customer_name ?? ''}
              onChange={(e) => setText('customer_name', e.target.value)}
              placeholder="Full name"
              readOnly={locked}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField
                label="Customer phone"
                optional
                type="tel"
                value={form.customer_phone ?? ''}
                onChange={(e) => setText('customer_phone', e.target.value)}
                placeholder="+971 50 123 4567"
                readOnly={locked}
              />
              <TextField
                label="Customer email"
                optional
                type="email"
                value={form.customer_email ?? ''}
                onChange={(e) => setText('customer_email', e.target.value)}
                placeholder="name@email.com"
              />
            </div>
          </div>
        </SectionAccordion>

        {/* 3. Vehicle Details */}
        <SectionAccordion title="Vehicle Details" icon={<Car size={18} />} anchor="vehicle" defaultOpen>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField
              label="Vehicle make"
              required
              value={form.vehicle_make ?? ''}
              onChange={(e) => patch({ vehicle_make: e.target.value })}
              placeholder={VEHICLE_PLACEHOLDERS.make}
              readOnly={locked}
            />
            <TextField
              label="Vehicle model"
              required
              value={form.vehicle_model ?? ''}
              onChange={(e) => patch({ vehicle_model: e.target.value })}
              placeholder={VEHICLE_PLACEHOLDERS.model}
              readOnly={locked}
            />
            <TextField
              label="Vehicle year"
              required
              value={form.vehicle_year ?? ''}
              onChange={(e) => setText('vehicle_year', e.target.value)}
              placeholder={VEHICLE_PLACEHOLDERS.year}
              readOnly={locked}
            />
            <TextField
              label="VIN / chassis number"
              required
              value={form.vin ?? ''}
              onChange={(e) => setText('vin', e.target.value)}
              placeholder={VEHICLE_PLACEHOLDERS.vin}
            />
            <TextField
              label="Plate number"
              required
              value={form.plate_number ?? ''}
              onChange={(e) => setText('plate_number', e.target.value)}
              placeholder={VEHICLE_PLACEHOLDERS.plate}
            />
            <TextField
              label="Odometer"
              required
              value={form.odometer ?? ''}
              onChange={(e) => setText('odometer', e.target.value)}
              placeholder={VEHICLE_PLACEHOLDERS.odometer}
            />
            <SelectField
              label="Regional specs"
              required
              options={REGIONAL_SPECS}
              value={form.regional_specs ?? ''}
              onChange={(e) => setText('regional_specs', e.target.value)}
            />
            <SelectField
              label="Transmission"
              required
              options={TRANSMISSIONS}
              value={form.transmission ?? ''}
              onChange={(e) => setText('transmission', e.target.value)}
            />
            <SelectField
              label="Fuel type"
              required
              options={FUEL_TYPES}
              value={form.fuel_type ?? ''}
              onChange={(e) => setText('fuel_type', e.target.value)}
            />
            <TextField
              label="Engine size"
              required
              value={form.engine_size ?? ''}
              onChange={(e) => setText('engine_size', e.target.value)}
              placeholder={VEHICLE_PLACEHOLDERS.engine}
            />
            <TextField
              label="Exterior colour"
              required
              value={form.exterior_colour ?? ''}
              onChange={(e) => setText('exterior_colour', e.target.value)}
              placeholder={VEHICLE_PLACEHOLDERS.colour}
            />
            <SelectField
              label="Inspection location"
              required
              // A report started from a booking carries the booking's address
              // ("Al Barsha 2"), not an emirate. Without it as an option the
              // select showed an empty "Select…" — inviting a re-pick that
              // overwrote the real location. Same guard as the time select above.
              options={
                form.inspection_location && !(EMIRATES as readonly string[]).includes(form.inspection_location)
                  ? [...EMIRATES, form.inspection_location]
                  : EMIRATES
              }
              value={form.inspection_location ?? ''}
              onChange={(e) => setText('inspection_location', e.target.value)}
              disabled={locked}
            />
          </div>
        </SectionAccordion>

      </TabPanel>

      {/* 4. Guided inspection */}
      <StrictStatus.Provider value={training}>
        {tabs.filter((t) => t !== 'Details' && t !== 'Summary').map((t) => (
          <TabPanel key={t} name={t} current={tab} visits={visits}>
            {template.sections.filter((s) => tabOf(s.id) === t).map((section) => (
              <ChecklistSection
                key={section.id}
                reportId={report.id}
                section={section}
                // EMPTY_SECTION_STATE keeps an unset section's prop identity stable
                // across renders so React.memo can skip it (a fresh `|| {}` would not).
                state={form.checklist[section.id] || EMPTY_SECTION_STATE}
                onItemChange={setItem}
                paintState={
                  section.kind === 'exterior'
                    ? form.checklist[PAINT_SECTION_ID] || EMPTY_SECTION_STATE
                    : undefined
                }
              />
            ))}
          </TabPanel>
        ))}
      </StrictStatus.Provider>

      <TabPanel name="Summary" current={tab} visits={visits}>
        {/* Photo galleries — split into Exterior + Interior so inspectors upload
            in an organised way. Both are required to mark the report completed
            (see validateForCompletion). */}
        <SectionAccordion title="Exterior Photos" subtitle="Required — outside of the vehicle" icon={<Car size={18} />} anchor="photos-exterior" defaultOpen>
          <PhotoUploader
            reportId={report.id}
            photos={form.photos.filter((p) => p.sectionId === 'gallery-exterior')}
            target={{ sectionId: 'gallery-exterior' }}
            onAdd={(newPhotos) => setForm((prev) => ({ ...prev, photos: [...prev.photos, ...newPhotos] }))}
            onRemove={(photo) => setForm((prev) => ({ ...prev, photos: prev.photos.filter((p) => p.id !== photo.id) }))}
            onUpdate={(photo) => setForm((prev) => ({ ...prev, photos: prev.photos.map((p) => (p.id === photo.id ? photo : p)) }))}
            label="Add photo"
          />
        </SectionAccordion>
        <SectionAccordion title="Interior Photos" subtitle="Required — inside the cabin" icon={<Armchair size={18} />} anchor="photos-interior" defaultOpen>
          <PhotoUploader
            reportId={report.id}
            photos={form.photos.filter((p) => p.sectionId === 'gallery-interior')}
            target={{ sectionId: 'gallery-interior' }}
            onAdd={(newPhotos) => setForm((prev) => ({ ...prev, photos: [...prev.photos, ...newPhotos] }))}
            onRemove={(photo) => setForm((prev) => ({ ...prev, photos: prev.photos.filter((p) => p.id !== photo.id) }))}
            onUpdate={(photo) => setForm((prev) => ({ ...prev, photos: prev.photos.map((p) => (p.id === photo.id ? photo : p)) }))}
            label="Add photo"
          />
        </SectionAccordion>

        {/* 5. Final Recommendation & Inspector Summary */}
        <SectionAccordion
          title="Final Recommendation & Inspector Summary"
          subtitle={template.recommendationEnabled ? 'Recommendation and summary' : 'Inspector summary'}
          icon={<ClipboardList size={18} />}
          anchor="final"
          defaultOpen
        >
          <FinalRecommendationForm
            reportId={report.id}
            onFlush={flush}
            values={{
              buyer_recommendation: form.buyer_recommendation,
              inspector_summary: form.inspector_summary,
              price_negotiation_notes: form.price_negotiation_notes,
            }}
            flags={{
              recommendationEnabled: template.recommendationEnabled,
              negotiationNotesEnabled: template.negotiationNotesEnabled,
            }}
            score={score}
            suggested={suggested}
            onPatch={(p) =>
              patch(
                p as Partial<
                  Pick<
                    Form,
                    | 'buyer_recommendation'
                    | 'inspector_summary'
                    | 'price_negotiation_notes'
                  >
                >,
              )
            }
          />
        </SectionAccordion>

        {/* Completion checklist */}
        <div data-item="problems" className="space-y-3 empty:hidden">
        {status !== 'completed' && problems.length > 0 && (
          <div className="rounded-card border border-attention/30 bg-attention-muted p-3 text-sm text-attention">
            <p className="font-semibold">To mark completed:</p>
            <ul className="mt-1 list-inside list-disc space-y-0.5">
              {problems.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        )}
        {completeError && (
          <div className="rounded-card border border-fail/30 bg-fail-muted p-3 text-sm text-fail">
            {completeError}
          </div>
        )}
        </div>

        {/* Danger zone — admin only (deletion renumbers everyone's references). */}
        {canDelete && (
          <div className="mt-2 flex flex-col gap-3 rounded-card border border-fail/20 bg-fail-muted/40 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-text-primary">Delete report</p>
              <p className="mt-0.5 text-xs text-text-secondary">
                Permanently removes this report and renumbers the rest to close the gap.
              </p>
            </div>
            <DeleteReportButton id={report.id} reference={report.report_reference} variant="editor" />
          </div>
        )}
      </TabPanel>

      <StickyReportActions
        reportId={report.id}
        status={status}
        saving={saving}
        completing={completing}
        onSave={() => void doSave()}
        onComplete={onComplete}
        onReopen={onReopen}
        onNavigate={flush}
        customerPhone={form.customer_phone}
        vehicleLabel={vehicleTitle({
          vehicle_year: form.vehicle_year,
          vehicle_make: form.vehicle_make,
          vehicle_model: form.vehicle_model,
        })}
      />
      {unsentJourney && (
        <AskDialog title="Send yesterday’s journey" onClose={() => setUnsentJourney(null)}>
          <p>This report is completed. Yesterday’s journey hasn’t been sent yet.</p>
          <Link href={`/my-jobs?date=${unsentJourney}#journey`} className={askStyles.yes}>
            Open yesterday’s journey
          </Link>
          <button type="button" onClick={() => setUnsentJourney(null)}>
            Later
          </button>
        </AskDialog>
      )}
    </div>
    </PhotoCleanupContext.Provider>
  )
}
