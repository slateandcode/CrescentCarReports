'use client'

import { memo, useCallback, useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { AlertTriangle, Camera, Plus, Trash2, Wand2 } from 'lucide-react'
import type { ChecklistItemDef } from '@/lib/report-templates'
import type { ChecklistItemState, ChecklistStatus, PhotoRef } from '@/lib/report-types'
import { itemStatus, isIssue, decodeDot } from '@/lib/report-utils'
import { generateComment, generateAccidentComment, ACCIDENT_PRESETS, type AccidentPreset } from '@/lib/issues'
import { StatusSegmentedControl } from './StatusControl'
import { isCustomItem } from '@/lib/report-items'
import { PhotoUploader } from './PhotoUploader'
import { useRetirePhoto } from './photo-cleanup'
import { PolishButton } from './PolishButton'
import { cn } from '@/lib/utils'

interface Props {
  reportId: string
  sectionId: string
  item: ChecklistItemDef
  state: ChecklistItemState
  // A single STABLE callback shared by every card (keyed on section+item) so the
  // card can be memoized — a keystroke in one item no longer re-renders the other
  // 200-300 cards (brief item 11).
  onItemChange: (
    sectionId: string,
    itemId: string,
    next: ChecklistItemState | null | ((prev: ChecklistItemState) => ChecklistItemState),
  ) => void
  /** Common-fault tick-boxes for this section. */
  commonIssues?: string[]
  /** Per-corner tyre: manufacturer / date / tread + photos are mandatory. */
  tyre?: boolean
  /** Accident-history single check: choose one preset result (Pass / Minor / Major). */
  accident?: boolean
  /** A rim with no photo of its own: the tyre's photos, used until one is added. */
  shared?: PhotoRef[]
  /** Accident History is a records search: an issue there doesn't need a photo. */
  photoOptional?: boolean
}

const ISSUE_OPTIONS = ['minor', 'major'] as const

function ChecklistItemCardImpl({
  reportId,
  sectionId,
  item,
  state,
  onItemChange,
  commonIssues = [],
  tyre = false,
  accident = false,
  shared,
  photoOptional = false,
}: Props) {
  const custom = isCustomItem(item.id)
  const retirePhoto = useRetirePhoto()
  const [removing, setRemoving] = useState(false)
  // Rebuild the per-item onChange from the stable parent callback. Stable across
  // renders (its deps are all stable), so memo() below can skip untouched cards.
  const onChange = useCallback(
    (next: ChecklistItemState | ((prev: ChecklistItemState) => ChecklistItemState)) =>
      onItemChange(sectionId, item.id, next),
    [onItemChange, sectionId, item.id],
  )
  const status = itemStatus(state)
  const showIssue = isIssue(status)
  const photos = state.photos ?? []
  // v456: a note and photos can go on ANY status — on a Pass they stay tucked
  // behind "+ Note" / "+ Photos" so the list stays quick to tap through.
  const [passNote, setPassNote] = useState(Boolean(state.commentManual && state.comment?.trim()))
  const [passPhotos, setPassPhotos] = useState(false)
  const selected = state.commonIssues ?? []
  // Once the inspector edits the comment, stop auto-overwriting it. Initialise from
  // the persisted `commentManual` flag, NOT comment presence — auto-generated
  // comments are saved too, so checking presence would wrongly lock regeneration
  // on every reloaded draft.
  const manualRef = useRef<boolean>(state.commentManual === true)
  // Re-sync when the item is swapped from OUTSIDE this card — restoring a
  // localStorage draft replaces the whole form without remounting cards, and a
  // stale `false` here would let the next status/chip tap regenerate over a
  // restored hand-written comment. Every in-card mutation writes the flag and
  // the ref together, so this only ever corrects external swaps.
  useEffect(() => {
    manualRef.current = state.commentManual === true
  }, [state.commentManual])

  function regen(next: ChecklistItemState): string {
    const s = itemStatus(next)
    // Downgraded to Pass / N/A → the auto-comment must GO, not carry over. Returning
    // the previous comment here left the fault sentence from the old severity sitting
    // under a green PASS badge ("A minor issue was noted for engine endoscopic
    // inspection." on a passed item) — and because the document prints the comment
    // with no status guard, it shipped to the customer's PDF. Only ever reached when
    // the comment is auto-generated (`commit` checks manualRef first), so this can
    // never discard something the inspector typed. Blank, not a "no visible issue"
    // line: every other passed item renders with no comment at all.
    if (!isIssue(s)) return ''
    return generateComment({
      itemTitle: item.title,
      status: s as ChecklistStatus,
      issues: next.commonIssues ?? [],
      affectedArea: next.affectedArea,
    })
  }

  function commit(next: ChecklistItemState) {
    if (!manualRef.current) next = { ...next, comment: regen(next), commentManual: false }
    onChange(next)
  }

  function setStatus(next: ChecklistStatus) {
    commit({ ...state, status: next })
  }
  function toggleIssue(label: string) {
    const has = selected.includes(label)
    const commonIssuesNext = has ? selected.filter((l) => l !== label) : [...selected, label]
    commit({ ...state, commonIssues: commonIssuesNext })
  }
  function setAffectedArea(affectedArea: string) {
    commit({ ...state, affectedArea })
  }
  // setComment/setNotes are ALSO called asynchronously (PolishButton resolves its
  // fetch seconds after the tap), so like the photo mutations below they must
  // merge via the functional updater — writing the render-time `state` closure
  // here reverted anything that changed while the polish was in flight, most
  // visibly wiping a just-uploaded photo off the item.
  function setComment(comment: string) {
    manualRef.current = comment.trim().length > 0
    onChange((prev) => ({ ...prev, comment, commentManual: comment.trim().length > 0 }))
  }
  function regenerate() {
    manualRef.current = false
    onChange({ ...state, comment: regen(state), commentManual: false })
  }
  function setNotes(notes: string) {
    onChange((prev) => ({ ...prev, notes }))
  }
  function setTyre(field: 'tyreManufacturer' | 'tyreDate' | 'tread', value: string) {
    onChange({ ...state, [field]: value })
  }
  /** Accident: pick one preset (or null = Pass / no record). Sets status + comment. */
  function selectAccidentPreset(preset: AccidentPreset | null) {
    const next: ChecklistItemState = {
      ...state,
      status: preset ? preset.severity : 'pass',
      commonIssues: preset ? [preset.label] : [],
    }
    if (!manualRef.current) {
      next.comment = generateAccidentComment(preset)
      next.commentManual = false
    }
    onChange(next)
  }
  function regenerateAccident() {
    manualRef.current = false
    const preset = ACCIDENT_PRESETS.find((p) => p.label === selected[0]) ?? null
    onChange({ ...state, comment: generateAccidentComment(preset), commentManual: false })
  }
  // Photo mutations are ASYNC (upload resolves later), so they must merge against
  // the latest item state via the functional updater — not the render-time `state`
  // closure, which would silently overwrite a comment/status the inspector edited
  // while the upload was in flight (routine on slow mobile connections).
  function addPhotos(newPhotos: PhotoRef[]) {
    onChange((prev) => ({ ...prev, photos: [...(prev.photos ?? []), ...newPhotos] }))
  }
  function removePhoto(photo: PhotoRef) {
    onChange((prev) => ({ ...prev, photos: (prev.photos ?? []).filter((p) => p.id !== photo.id) }))
  }
  function updatePhoto(photo: PhotoRef) {
    onChange((prev) => ({
      ...prev,
      photos: (prev.photos ?? []).map((p) => (p.id === photo.id ? photo : p)),
    }))
  }

  const photoRequired = tyre || (showIssue && !shared && !photoOptional)
  const needsPhoto = showIssue && photoRequired && photos.length === 0
  const tyreIncomplete =
    tyre && Boolean(status) && (!state.tyreManufacturer?.trim() || !state.tyreDate?.trim() || photos.length === 0)

  // Accident History: a single check chosen from preset findings. Photos are
  // optional here (it's a records search, not a physical finding).
  if (accident) {
    const selectedLabel = selected[0]
    const optionBase =
      'flex items-center justify-between gap-2 rounded-input border px-3 py-2 text-left text-sm transition-colors'
    return (
      <div
        className={cn(
          'rounded-input border bg-surface p-3 transition-colors',
          status === 'major' ? 'border-fail/40' : status === 'minor' ? 'border-attention/40' : 'border-border',
        )}
      >
        <p className="mb-2.5 text-sm font-medium text-text-primary">{item.title}</p>

        <div className="grid grid-cols-1 gap-1.5">
          <button
            type="button"
            onClick={() => selectAccidentPreset(null)}
            className={cn(
              optionBase,
              status === 'pass'
                ? 'border-accent bg-accent-muted text-text-primary'
                : 'border-border text-text-secondary hover:border-border-hover',
            )}
          >
            No accident record found (Pass)
          </button>
          {ACCIDENT_PRESETS.map((p) => {
            const active = selectedLabel === p.label
            return (
              <button
                key={p.label}
                type="button"
                onClick={() => selectAccidentPreset(p)}
                className={cn(
                  optionBase,
                  active
                    ? 'border-accent bg-accent-muted text-text-primary'
                    : 'border-border text-text-secondary hover:border-border-hover',
                )}
              >
                <span>{p.label}</span>
                <span
                  className={cn(
                    'shrink-0 text-xs font-semibold',
                    p.severity === 'major' ? 'text-fail' : 'text-attention',
                  )}
                >
                  [{p.severity === 'major' ? 'Major' : 'Minor'}]
                </span>
              </button>
            )
          })}
        </div>

        {status && (
          <div className="mt-3 space-y-3 border-t border-border pt-3">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-x-2">
                <p className="label-base !mb-0">Report comment</p>
                <div className="flex flex-wrap items-center justify-end gap-x-3">
                  <PolishButton text={state.comment ?? ''} onPolished={setComment} />
                  <button
                    type="button"
                    onClick={regenerateAccident}
                    className="inline-flex min-h-[36px] items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover"
                  >
                    <Wand2 size={12} /> Auto-write
                  </button>
                </div>
              </div>
              <textarea
                value={state.comment ?? ''}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Customer-facing comment (auto-generated, editable)…"
                className="input-base mt-1.5 min-h-[64px] resize-y text-sm"
              />
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-x-2">
                <p className="label-base !mb-0">Inspector note (optional)</p>
                <PolishButton text={state.notes ?? ''} onPolished={setNotes} />
              </div>
              <textarea
                value={state.notes ?? ''}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Internal note / extra detail…"
                className="input-base mt-1.5 min-h-[48px] resize-y text-sm"
              />
            </div>

            <div>
              <p className="label-base flex items-center gap-1.5">
                <Camera size={13} />
                Photos
                <span className="font-normal normal-case text-text-muted">(optional)</span>
              </p>
              <PhotoUploader
                reportId={reportId}
                photos={photos}
                target={{ sectionId, itemId: item.id }}
                onAdd={addPhotos}
                onRemove={removePhoto}
                onUpdate={updatePhoto}
              />
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      className={cn(
        'rounded-input border bg-surface p-3 transition-colors',
        status === 'major'
          ? 'border-fail/40'
          : status === 'minor'
            ? 'border-attention/40'
            : 'border-border',
      )}
    >
      <div className="mb-2.5 flex items-start justify-between gap-2">
        <p className="min-w-0 break-words text-sm font-medium text-text-primary">{item.title}</p>
        {custom && !removing && (
          <button
            type="button"
            onClick={() => setRemoving(true)}
            aria-label={`Remove ${item.title}`}
            className="-mr-2 -mt-2 flex h-9 w-9 shrink-0 items-center justify-center text-text-muted hover:text-fail"
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>
      {removing && (
        <div role="group" aria-label="Remove this issue?" className="mb-2.5 flex items-center gap-2 rounded-input border border-fail/30 bg-fail-muted p-2">
          <span className="min-w-0 flex-1 text-xs font-semibold text-text-primary">Remove this issue{photos.length ? ' and its photos' : ''}?</span>
          <button
            type="button"
            onClick={() => {
              photos.forEach(retirePhoto)
              onItemChange(sectionId, item.id, null)
            }}
            className="h-9 rounded-[6px] bg-fail px-3 text-xs font-semibold text-white"
          >
            Remove
          </button>
          <button type="button" onClick={() => setRemoving(false)} className="h-9 rounded-[6px] border border-border bg-card px-3 text-xs font-semibold text-text-secondary">
            Keep
          </button>
        </div>
      )}

      <StatusSegmentedControl value={status} onChange={setStatus} options={custom ? ISSUE_OPTIONS : undefined} />

      {item.hint && !showIssue && <p className="mt-2 text-xs text-text-muted">{item.hint}</p>}

      {status && !showIssue && !tyre && (!passNote || (!passPhotos && photos.length === 0)) && (
        <div className="mt-1 flex gap-1">
          {/* 36px-tall tap targets (padded, not bigger text) — easy to hit on a phone. */}
          {!passNote && (
            <button type="button" onClick={() => setPassNote(true)} className="-ml-2 inline-flex min-h-[36px] items-center gap-1 px-2 text-xs font-medium text-text-secondary hover:text-text-primary">
              <Plus size={12} /> Note
            </button>
          )}
          {!passPhotos && photos.length === 0 && (
            <button type="button" onClick={() => setPassPhotos(true)} className={cn('inline-flex min-h-[36px] items-center gap-1 px-2 text-xs font-medium text-text-secondary hover:text-text-primary', passNote && '-ml-2')}>
              <Plus size={12} /> Photos
            </button>
          )}
        </div>
      )}
      {status && !showIssue && passNote && (
        <label className="mt-3 block border-t border-border pt-3">
          <span className="label-base">Report comment (optional)</span>
          <textarea
            value={state.comment ?? ''}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Shown on the report under this check…"
            className="input-base min-h-[56px] resize-y text-sm"
          />
        </label>
      )}

      {/* Tyre evidence is mandatory regardless of status. */}
      {tyre && (
        <div className="mt-3 grid grid-cols-1 gap-2 xs:grid-cols-2">
          <label className="block">
            <span className="label-base">Manufacturer</span>
            <input
              value={state.tyreManufacturer ?? ''}
              onChange={(e) => setTyre('tyreManufacturer', e.target.value)}
              placeholder="e.g. Michelin"
              className="input-base text-sm"
            />
          </label>
          <label className="block">
            <span className="label-base">Date code (DOT)</span>
            <input
              value={state.tyreDate ?? ''}
              onChange={(e) => setTyre('tyreDate', e.target.value)}
              placeholder="e.g. 0419"
              className="input-base text-sm"
            />
            {/* Live preview of how the DOT decodes on the customer report. */}
            {state.tyreDate?.trim() && decodeDot(state.tyreDate) !== state.tyreDate.trim() && (
              <span className="mt-1 block text-xs text-text-muted">
                Shows on report as: {decodeDot(state.tyreDate)}
              </span>
            )}
          </label>
          <label className="col-span-2 block">
            <span className="label-base">Tread depth (optional)</span>
            <input
              value={state.tread ?? ''}
              onChange={(e) => setTyre('tread', e.target.value)}
              placeholder="e.g. 5.0 mm"
              className="input-base text-sm"
            />
          </label>
        </div>
      )}

      {shared && (
        <div className="mt-2">
          <p className="mb-1 text-xs font-medium text-pass">Using the tyre photo</p>
          <div className="flex flex-wrap gap-1.5">
            {shared.map((p) => (
              <span key={p.id} className="relative h-14 w-[72px] overflow-hidden rounded-input">
                <Image src={p.url} alt="Tyre photo used for this rim" fill sizes="72px" className={p.fit === 'contain' ? 'object-contain' : 'object-cover'} />
              </span>
            ))}
          </div>
        </div>
      )}

      {showIssue && (
        <div className="mt-3 space-y-3 border-t border-border pt-3">
          {commonIssues.length > 0 && (
            <div>
              <p className="label-base">Common faults</p>
              <div className="flex flex-wrap gap-1.5">
                {commonIssues.map((label) => {
                  const active = selected.includes(label)
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => toggleIssue(label)}
                      className={cn(
                        'inline-flex min-h-[36px] items-center rounded-tag border px-2.5 py-1 text-xs font-medium transition-colors',
                        active
                          ? 'border-accent bg-accent-muted text-accent'
                          : 'border-border bg-surface text-text-secondary hover:border-border-hover',
                      )}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <label className="block">
            <span className="label-base">Affected area (optional)</span>
            <input
              value={state.affectedArea ?? ''}
              onChange={(e) => setAffectedArea(e.target.value)}
              placeholder="e.g. Rear bumper"
              className="input-base text-sm"
            />
          </label>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <p className="label-base !mb-0">Report comment</p>
              <div className="flex flex-wrap items-center justify-end gap-x-3">
                <PolishButton text={state.comment ?? ''} onPolished={setComment} />
                <button
                  type="button"
                  onClick={regenerate}
                  className="inline-flex min-h-[36px] items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover"
                >
                  <Wand2 size={12} /> Auto-write
                </button>
              </div>
            </div>
            <textarea
              value={state.comment ?? ''}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Customer-facing comment (auto-generated, editable)…"
              className="input-base mt-1.5 min-h-[64px] resize-y text-sm"
            />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <p className="label-base !mb-0">Inspector note (optional)</p>
              <PolishButton text={state.notes ?? ''} onPolished={setNotes} />
            </div>
            <textarea
              value={state.notes ?? ''}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Internal note / extra detail…"
              className="input-base mt-1.5 min-h-[48px] resize-y text-sm"
            />
          </div>
        </div>
      )}

      {/* Photos — always available; mandatory for issues + tyres. */}
      {(showIssue || tyre || photos.length > 0 || passPhotos) && (
        <div className={cn(showIssue ? '' : 'mt-3 border-t border-border pt-3')}>
          <p className="label-base flex items-center gap-1.5">
            <Camera size={13} />
            Photos
            {(showIssue || tyre) && <span className="font-normal normal-case text-text-muted">{photoRequired ? '(required)' : '(optional)'}</span>}
          </p>
          <PhotoUploader
            reportId={reportId}
            photos={photos}
            target={{ sectionId, itemId: item.id }}
            onAdd={addPhotos}
            onRemove={removePhoto}
            onUpdate={updatePhoto}
          />
          {(needsPhoto || tyreIncomplete) && (
            <p className="mt-1.5 flex items-center gap-1.5 text-xs text-attention">
              <AlertTriangle size={12} />
              {tyreIncomplete
                ? 'Tyre manufacturer, date code and a photo are required.'
                : 'At least one evidence photo is required.'}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Memoized so a change to one item re-renders only that card. With a stable
 * `onItemChange` and a stable `state` reference for untouched items, React skips
 * the hundreds of sibling cards that previously re-rendered on every keystroke
 * (brief item 11 — live-inspection responsiveness).
 */
export const ChecklistItemCard = memo(ChecklistItemCardImpl)
