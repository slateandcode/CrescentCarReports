'use client'

import type { ChecklistItemState, PaintCondition } from '@/lib/report-types'
import { PAINT_PANELS, PAINT_OPTIONS, PAINT_SECTION_ID, PAINT_SHORT, PAINT_HEX } from '@/lib/issues'
import { cn } from '@/lib/utils'
import { PhotoUploader } from './PhotoUploader'
import { useRetirePhoto } from './photo-cleanup'

type PaintState = Record<string, ChecklistItemState>

/**
 * Per-panel paint condition map (brief section B). Not scored — purely records
 * Original / Cosmetic / Re-Painted / Faded for the customer's colour-coded
 * diagram. Any panel that isn't Original can have photos. Stored under the
 * reserved `exterior-paint` checklist key.
 */
export function ExteriorPaintEditor({
  reportId,
  state,
  onItemChange,
}: {
  reportId: string
  state: PaintState
  onItemChange: (sectionId: string, itemId: string, next: (prev: ChecklistItemState) => ChecklistItemState) => void
}) {
  const retirePhoto = useRetirePhoto()

  function setCondition(panelId: string, condition: PaintCondition) {
    // Back to Original takes the panel's photos off the report.
    if (condition === 'original') state[panelId]?.photos?.forEach(retirePhoto)
    onItemChange(PAINT_SECTION_ID, panelId, (prev) => (condition === 'original' || !prev.photos?.length ? { paint: condition } : { paint: condition, photos: prev.photos }))
  }
  // An upload can finish after the panel went back to Original: it has nothing to show then.
  const setPhotos = (panelId: string, change: (photos: NonNullable<ChecklistItemState['photos']>) => ChecklistItemState['photos']) =>
    onItemChange(PAINT_SECTION_ID, panelId, (prev) => (prev.paint && prev.paint !== 'original' ? { ...prev, photos: change(prev.photos ?? []) } : prev))

  return (
    <div className="space-y-2">
      <p className="text-xs text-text-secondary">
        Mark the paint condition for each panel. This builds the colour-coded paint map in the report.
      </p>
      <div className="space-y-1.5">
        {PAINT_PANELS.map((panel) => {
          const current = state[panel.id]?.paint
          const photos = state[panel.id]?.photos ?? []
          return (
            <div key={panel.id}>
              <div className="flex flex-col gap-1.5 rounded-input border border-border bg-surface p-2.5 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm font-medium text-text-primary">{panel.label}</span>
                <div className="grid grid-cols-4 gap-1.5 sm:flex">
                  {PAINT_OPTIONS.map((opt) => {
                    const active = current === opt
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setCondition(panel.id, opt)}
                        style={active ? { backgroundColor: PAINT_HEX[opt], borderColor: PAINT_HEX[opt] } : undefined}
                        className={cn(
                          'min-h-[40px] rounded-input border px-0.5 text-[11px] font-semibold transition-colors sm:px-2 sm:text-xs',
                          active
                            ? 'text-black'
                            : 'border-border bg-card text-text-secondary hover:border-border-hover',
                        )}
                      >
                        {PAINT_SHORT[opt]}
                      </button>
                    )
                  })}
                </div>
              </div>
              {current && current !== 'original' && (
                <div className="mt-1 rounded-input border border-dashed border-border p-2.5">
                  <p className={cn('mb-1.5 text-xs font-semibold', photos.length ? 'text-pass' : 'text-text-secondary')}>
                    {photos.length ? 'Photo added' : 'Add a photo (optional)'} · {panel.label}
                  </p>
                  <PhotoUploader
                    reportId={reportId}
                    photos={photos}
                    target={{ sectionId: PAINT_SECTION_ID, itemId: panel.id }}
                    onAdd={(added) => setPhotos(panel.id, (p) => [...p, ...added])}
                    onRemove={(photo) => setPhotos(panel.id, (p) => p.filter((x) => x.id !== photo.id))}
                    onUpdate={(photo) => setPhotos(panel.id, (p) => p.map((x) => (x.id === photo.id ? photo : x)))}
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
