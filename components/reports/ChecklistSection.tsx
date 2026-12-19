'use client'

import { memo, useState } from 'react'
import { ClipboardCheck, Info } from 'lucide-react'
import type { SectionDef, ChecklistItemDef } from '@/lib/report-templates'
import type { ChecklistItemState, ChecklistStatus } from '@/lib/report-types'
import { effectiveStatus, sectionScore, paintDeductionsFor } from '@/lib/report-utils'
import { commonIssuesForItem, PAINT_PANELS } from '@/lib/issues'
import { CUSTOM_TITLE_MAX, borrowedPhotos, isCustomItem, itemsOf, newCustomId, takesCustomIssues } from '@/lib/report-items'
import { SectionAccordion } from './SectionAccordion'
import { itemAnchor } from './ReportSections'
import { ChecklistItemCard } from './ChecklistItemCard'
import { ExteriorPaintEditor } from './ExteriorPaintEditor'

type SectionState = Record<string, ChecklistItemState>

const TYRE_IDS = new Set(['tyre-fl', 'tyre-fr', 'tyre-rl', 'tyre-rr'])

/** Stable empty-state reference so an untouched item's `state` prop keeps the same
 *  identity across renders — lets the memoized ChecklistItemCard skip re-rendering. */
const EMPTY_ITEM_STATE: ChecklistItemState = {}

/** Stable empty paint-state for the exterior badge when no panel has been touched. */
const EMPTY_PAINT_STATE: SectionState = {}

/** Mini status tally + section score rendered in the accordion header. */
function SectionHeaderBadge({
  state,
  sectionId,
  items,
  scored,
  paintState,
  paintDeduction = 0,
}: {
  state: SectionState
  sectionId: string
  /** The section's current checks — count only these, never orphaned stored keys. */
  items: ChecklistItemDef[]
  scored: boolean
  /** Exterior only: per-panel paint state. The 13 paint panels render in this same
   *  section (the paint map), so they're tallied here too — not just the issue items. */
  paintState?: SectionState
  /** Exterior only: extra deduction from non-original paint panels. */
  paintDeduction?: number
}) {
  const tally: Record<ChecklistStatus, number> = { pass: 0, minor: 0, major: 0, na: 0 }
  let done = 0
  let total = items.length
  // Default-pass (brief item 4/8): untouched items count as Pass, so the header
  // reads e.g. "13/13" by default and the inspector only changes what fails.
  for (const item of items) {
    tally[effectiveStatus(state[item.id])] += 1
    done += 1
  }
  // Exterior: the 13 paint panels are checked points too, so count them alongside
  // the issue items — an untouched panel is Original (a Pass), anything else a Minor.
  // This makes the header read 17/17 instead of 4/4, matching the overall total
  // (computeCounts already includes the 13 panels in the report-wide count).
  if (paintState) {
    for (const panel of PAINT_PANELS) {
      const paint = paintState[panel.id]?.paint ?? 'original'
      if (paint === 'original') tally.pass += 1
      else tally.minor += 1
      done += 1
      total += 1
    }
  }
  return (
    <span className="hidden items-center gap-2 text-xs font-medium xs:flex">
      {tally.major > 0 && <span className="text-fail">{tally.major} major</span>}
      {tally.minor > 0 && <span className="text-attention">{tally.minor} minor</span>}
      {scored && done > 0 && (
        <span className="font-semibold text-text-secondary">
          {Math.max(0, sectionScore(state, sectionId) - paintDeduction)}/100
        </span>
      )}
      <span className="text-text-muted">
        {done}/{total}
      </span>
    </span>
  )
}

type OnItemChange = (
  sectionId: string,
  itemId: string,
  next: ChecklistItemState | null | ((prev: ChecklistItemState) => ChecklistItemState),
) => void

/** "+ Custom issue" at the end of a section: an issue the list doesn't cover. Starts Minor. */
function AddIssue({ sectionId, onItemChange }: { sectionId: string; onItemChange: OnItemChange }) {
  const [asking, setAsking] = useState(false)
  const [title, setTitle] = useState('')
  const close = () => {
    setAsking(false)
    setTitle('')
  }
  function add() {
    const text = title.trim()
    if (!text) return
    onItemChange(sectionId, newCustomId(), { status: 'minor', title: text, comment: text, commentManual: true })
    close()
  }
  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className="min-h-[48px] w-full rounded-card border border-dashed border-accent text-sm font-semibold text-accent transition-colors hover:bg-accent-muted">
        + Custom issue
      </button>
    )
  }
  return (
    <div className="rounded-card border border-dashed border-accent p-3">
      <label className="block">
        <span className="label-base">What is the issue?</span>
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add()
            if (e.key === 'Escape') close()
          }}
          maxLength={CUSTOM_TITLE_MAX}
          placeholder="e.g. Sunroof rattles"
          className="input-base text-sm"
        />
      </label>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button type="button" onClick={close} className="btn-secondary h-11 text-sm">
          Cancel
        </button>
        <button type="button" onClick={add} disabled={!title.trim()} className="btn-primary h-11 text-sm disabled:opacity-40">
          Add issue
        </button>
      </div>
    </div>
  )
}

export const ChecklistSection = memo(function ChecklistSection({
  reportId,
  section,
  state,
  onItemChange,
  paintState,
}: {
  reportId: string
  section: SectionDef
  state: SectionState
  // Receives sectionId so the parent can pass ONE stable callback (setItem) for
  // every section — keeping this prop's identity stable lets React.memo skip
  // unchanged sections.
  onItemChange: OnItemChange
  /** Exterior only: per-panel paint conditions and their photos. */
  paintState?: SectionState
}) {
  const isExterior = section.kind === 'exterior'
  const isTyres = section.kind === 'tyres'
  const isAccident = section.kind === 'accident'
  const items = itemsOf(section, state)

  return (
    <SectionAccordion
      title={section.title}
      subtitle={section.description}
      icon={<ClipboardCheck size={18} />}
      badge={
        <SectionHeaderBadge
          state={state}
          sectionId={section.id}
          items={items}
          scored={Boolean(section.scored)}
          paintState={isExterior ? (paintState ?? EMPTY_PAINT_STATE) : undefined}
          paintDeduction={isExterior ? paintDeductionsFor(paintState) : 0}
        />
      }
    >
      <div className="space-y-3">
        {section.kind === 'accident' && (
          <p className="flex items-start gap-2 rounded-input border border-border bg-surface p-2.5 text-xs text-text-secondary">
            <Info size={14} className="mt-0.5 shrink-0 text-accent" />
            No accident record found does not guarantee the car has never been in an accident — it only means
            no record was found in the sources checked.
          </p>
        )}

        {isExterior && paintState && (
          <div data-item="paint" className="rounded-input border border-border bg-card p-3">
            <p className="mb-2 text-sm font-semibold text-text-primary">Paint &amp; panel condition</p>
            <ExteriorPaintEditor reportId={reportId} state={paintState} onItemChange={onItemChange} />
          </div>
        )}

        <div className="space-y-2.5">
          {items.map((item) => {
            const custom = isCustomItem(item.id)
            const shared = borrowedPhotos(state, item.id)
            return (
              <div key={item.id} data-item={itemAnchor(section.id, item.id)}>
                <ChecklistItemCard
                  reportId={reportId}
                  sectionId={section.id}
                  item={item}
                  state={state[item.id] ?? EMPTY_ITEM_STATE}
                  onItemChange={onItemChange}
                  commonIssues={custom ? undefined : commonIssuesForItem(section.id, item.id)}
                  tyre={isTyres && TYRE_IDS.has(item.id)}
                  accident={isAccident && !custom}
                  photoOptional={isAccident}
                  shared={shared.length ? shared : undefined}
                />
              </div>
            )
          })}
          {takesCustomIssues(section.id) && <AddIssue sectionId={section.id} onItemChange={onItemChange} />}
        </div>
      </div>
    </SectionAccordion>
  )
})
