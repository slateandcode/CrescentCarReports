import type { ChecklistData, ChecklistItemState, PaintCondition, PhotoRef } from './report-types'
import type { ChecklistItemDef, SectionDef } from './report-templates'
import { PAINT_PANELS, PAINT_SECTION_ID } from './issues'

/**
 * What a report holds beyond its template: issues the inspector typed in
 * themselves, the photo a rim borrows from its tyre, and the photos behind the
 * paint map. All of it lives in the report's own `checklist`, so the builder,
 * the completion rules, the score and the PDF read it from one place.
 */

type SectionState = Record<string, ChecklistItemState>

const CUSTOM = 'custom-'

export const isCustomItem = (itemId: string) => itemId.startsWith(CUSTOM)

/** A custom issue can be added to every section but the camera check (evidence only, not scored). */
export const takesCustomIssues = (sectionId: string) => sectionId !== 'endoscopic'

export const CUSTOM_TITLE_MAX = 120

/** Time-ordered, so issues keep the order they were added in. */
export const newCustomId = () => `${CUSTOM}${Date.now()}`

/** The inspector's own issues in a section, oldest first (jsonb doesn't keep key order). */
function customItems(state: SectionState | undefined): ChecklistItemDef[] {
  if (!state) return []
  return Object.keys(state)
    .filter((id) => isCustomItem(id) && state[id]?.title?.trim())
    .sort()
    .map((id) => ({ id, title: state[id].title!.trim() }))
}

/** A section's checks: the template's, then the inspector's own issues. */
export function itemsOf(section: Pick<SectionDef, 'id' | 'items'>, state: SectionState | undefined): ChecklistItemDef[] {
  const own = takesCustomIssues(section.id) ? customItems(state) : []
  return own.length ? [...section.items, ...own] : section.items
}

const RIM = /^rim-/

/** The tyre photos a rim borrows: only while it has none of its own. */
export function borrowedPhotos(state: SectionState | undefined, itemId: string): PhotoRef[] {
  if (!RIM.test(itemId) || state?.[itemId]?.photos?.length) return []
  return state?.[itemId.replace(RIM, 'tyre-')]?.photos ?? []
}

/** The photos that count as a check's evidence: its own, else (a rim) its tyre's. */
export function evidencePhotos(state: SectionState | undefined, itemId: string): PhotoRef[] {
  const own = state?.[itemId]?.photos ?? []
  return own.length ? own : borrowedPhotos(state, itemId)
}

export interface PaintPhoto {
  photo: PhotoRef
  condition: PaintCondition
  /** The inspector's caption, else e.g. "Bonnet paint meter photo". */
  label: string
}

/** Every photo of a panel marked Cosmetic, Re-Painted or Faded, in panel order. */
export function paintPhotos(checklist: ChecklistData | null | undefined): PaintPhoto[] {
  const state = checklist?.[PAINT_SECTION_ID] ?? {}
  return PAINT_PANELS.flatMap((panel) => {
    const { paint: condition, photos } = state[panel.id] ?? {}
    if (!condition || condition === 'original') return []
    const what = condition === 'repainted' ? 'paint meter photo' : 'close-up photo'
    return (photos ?? []).map((photo) => ({ photo, condition, label: photo.caption?.trim() || `${panel.label} ${what}` }))
  })
}

/** Panels marked as not original with no photo yet, by name. */
export function panelsMissingPhoto(checklist: ChecklistData | null | undefined): string[] {
  const state = checklist?.[PAINT_SECTION_ID] ?? {}
  return PAINT_PANELS.filter((p) => {
    const s = state[p.id]
    return s?.paint && s.paint !== 'original' && !s.photos?.length
  }).map((p) => p.label)
}
