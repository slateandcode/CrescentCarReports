import type { ChecklistItemState, PhotoRef, ReportBrand } from './report-types'
import { itemComment, itemNote } from './report-utils'

/**
 * Deterministic, DOM-free pagination for the printable report.
 *
 * The report renders to PDF in one headless-Chromium shot (and to the on-screen
 * preview with the same components), so we cannot measure the DOM to decide page
 * breaks. Instead we estimate each content block's height in millimetres and
 * greedily pack blocks into A4-sized chunks. Each chunk becomes one <DocPage>, so
 * a long section flows onto "(continued)" pages instead of overflowing a single
 * fixed-height sheet (which would clip) — see app/globals.css `.report-page`.
 *
 * The estimates are intentionally a little generous and the budgets sit a little
 * under a true A4 sheet, so estimation error trims a sliver of whitespace rather
 * than spilling a block onto a blank page. Calibrate the constants against a real
 * render if breaks land in the wrong place.
 */

// ─── Page budgets (mm) ──────────────────────────────────────────────────────
// Calibrated against real headless-Chrome renders (see _verify): the goal is
// pages that fill ~80% without ever overflowing the fixed-height sheet (overflow
// clips; under-fill just adds a page, so estimates sit a touch above reality).
const PAGE_MM = 297 // A4 height
const HEADER_MM = 16 // DocHeader band (logo row + gold rule)
const FOOTER_MM = 12 // DocFooter (absolute, bottom of the sheet)
const PAD_MM = 22 // content wrapper px-12 pt-9 pb-14 vertical padding + slack
const TITLE_MM = 12 // DocSectionTitle row
const SCORE_HEADER_MM = 24 // SectionScoreHeader pill + tally (first page only)
const SAFETY_MM = 4 // keep each budget just under the sheet

/** Usable height on the first page of a scored section (title + score header). */
export const SECTION_FIRST_MM =
  PAGE_MM - HEADER_MM - FOOTER_MM - PAD_MM - TITLE_MM - SCORE_HEADER_MM - SAFETY_MM
/** Usable height on a "(continued)" page (title, no score header). */
export const SECTION_CONT_MM = PAGE_MM - HEADER_MM - FOOTER_MM - PAD_MM - TITLE_MM - SAFETY_MM

/** Photo-gallery pages have no score header, so the first page gets the cont budget. */
export const GALLERY_FIRST_MM = SECTION_CONT_MM
export const GALLERY_CONT_MM = SECTION_CONT_MM

/**
 * The reseller brands' running headers are a taller band than Crescent's.
 * Alpha Worldwide's lockup is a stacked chevron-over-wordmark that is
 * unreadable squeezed into 16mm, so their band is ~30mm (measured off the
 * artwork they supplied). Cash & Cars' swoosh-over-wordmark logo has the same
 * problem and deliberately reuses the exact same band height, so one budget
 * covers both.
 *
 * That height comes straight out of every page's content budget, which is why
 * it is a pagination constant and not just a CSS number: the sheet is a FIXED
 * 297mm that clips, so a header that grew without the budget shrinking would
 * silently shear the bottom off dense pages instead of flowing them onto a
 * "(continued)" page. Pass it via `headerExtraMm` on the paginate calls.
 *
 * Deliberately a shade above the real growth (the band renders ~28.6mm against
 * Crescent's ~17.2mm, so ~11.4mm): per the calibration note above, budgets are
 * meant to sit under reality, where the cost of erring is a lightly-filled
 * extra page rather than clipped content.
 */
export const BRAND_HEADER_EXTRA_MM = 14

/** Extra header height this brand's band eats from each page's content budget. */
export function headerExtraMm(brand: ReportBrand): number {
  return brand === 'crescent' ? 0 : BRAND_HEADER_EXTRA_MM
}

/** A "Checks passed" list reopens its bordered header each page it appears on. */
const PASSLIST_HEADER_MM = 12
/** The three-line legal note under a passed accident or odometer check. */
const PASS_NOTE_MM = 13
/** One row of the 3-up photo gallery grid (aspect-4/3 frame + caption + gap). */
const GALLERY_ROW_MM = 54

// ─── Block model ────────────────────────────────────────────────────────────
export type SectionBlock =
  | { kind: 'issue'; title: string; state: ChecklistItemState }
  | { kind: 'evidence'; title: string; state: ChecklistItemState; note?: string | null }
  | { kind: 'pass'; title: string; note?: string | null }

/** A passed check. `note`: the legal note printed under it (lib/report-legal.ts). */
export interface PassRow {
  title: string
  note?: string | null
}

/** Build the ordered block list for a scored section (issues → evidence → passes). */
export function buildSectionBlocks(input: {
  issues: { title: string; state: ChecklistItemState }[]
  passEvidence: (PassRow & { state: ChecklistItemState })[]
  passes: PassRow[]
}): SectionBlock[] {
  return [
    ...input.issues.map((i): SectionBlock => ({ kind: 'issue', title: i.title, state: i.state })),
    ...input.passEvidence.map((i): SectionBlock => ({ kind: 'evidence', title: i.title, state: i.state, note: i.note })),
    ...input.passes.map((p): SectionBlock => ({ kind: 'pass', title: p.title, note: p.note })),
  ]
}

/** Group a chunk's blocks back into the three render buckets, order preserved. */
export function splitChunk(chunk: SectionBlock[]) {
  const issues: { title: string; state: ChecklistItemState }[] = []
  const evidence: (PassRow & { state: ChecklistItemState })[] = []
  const passes: PassRow[] = []
  for (const b of chunk) {
    if (b.kind === 'issue') issues.push({ title: b.title, state: b.state })
    else if (b.kind === 'evidence') evidence.push({ title: b.title, state: b.state, note: b.note })
    else passes.push({ title: b.title, note: b.note })
  }
  return { issues, evidence, passes }
}

// ─── Height estimators (mm) ─────────────────────────────────────────────────
/** Photo rows inside a card. ItemPhotos lays w-32 frames ~4 across the content
 *  column; each row ≈ the h-24 frame (~26mm) + caption/gap. */
export function photoRowsMm(count: number | undefined, across = 4): number {
  if (!count) return 0
  return Math.ceil(count / across) * 28
}

function textMm(text: string, perLineChars: number): number {
  if (!text) return 0
  return Math.ceil(text.length / perLineChars) * 4.5
}

/** Estimated rendered height of one section block, in mm. `narrow`: the column beside the paint list. */
export function blockMm(b: SectionBlock, narrow = false): number {
  const chars = narrow ? 42 : 88
  const across = narrow ? 2 : 4
  if (b.kind === 'issue') {
    let h = 16 // card chrome: icon + title row + status badge + p-4
    if (b.state.affectedArea) h += 4
    if ((b.state.commonIssues?.length ?? 0) > 0) h += 6
    h += textMm(itemComment(b.state), chars)
    if (itemNote(b.state)) h += 4 + textMm(itemNote(b.state), chars)
    h += photoRowsMm(b.state.photos?.length, across)
    return h + 4 // gap below the card
  }
  if (b.kind === 'evidence') {
    let h = 12 // compact card chrome
    h += textMm(itemComment(b.state), chars)
    if (b.note) h += PASS_NOTE_MM
    h += photoRowsMm(b.state.photos?.length, across)
    return h + 4
  }
  return b.note ? 9 + PASS_NOTE_MM : 9 // one pass row
}

/** A whole chunk's height, with the header its "Checks passed" list opens with. */
export function chunkMm(chunk: SectionBlock[]): number {
  return chunk.reduce((mm, b) => mm + blockMm(b), 0) + (chunk.some((b) => b.kind === 'pass') ? PASSLIST_HEADER_MM : 0)
}

// ─── Paint evidence (3-up photo cards on the exterior continued page) ───────
export const PAINT_PER_ROW = 3
export const PAINT_HEADING_MM = 14
/** One row of cards: the 4:3 photo, the label (which may wrap, up to 5 lines) and the condition. */
export function paintRowMm(labels: string[]): number {
  return 56 + 4.2 * Math.min(5, Math.max(1, ...labels.map((l) => Math.ceil(l.length / 30))))
}

// ─── Tyres, rims & brakes page ──────────────────────────────────────────────
/** CSS px → mm at 96 dpi. */
const mmOf = (px: number) => (px * 25.4) / 96
/** The wheel diagram, its legend and the Brakes heading above the brake list. */
export const WHEEL_DIAGRAM_MM = 106

/** A brake check in the narrow column under the car diagram. */
export function narrowBrakeMm(title: string, state: ChecklistItemState): number {
  const comment = itemComment(state)
  const rows = Math.ceil((state.photos?.length ?? 0) / 2)
  const captions = state.photos?.some((p) => p.caption) ? 28 : 0
  return mmOf(22 + 18 * Math.ceil(title.length / (state.status === 'pass' ? 30 : 20)) + (comment ? 4 + 16 * Math.ceil(comment.length / 38) : 0) + (rows ? 10 + rows * (88 + captions) : 0))
}

/** One row of two tyre (or rim) boxes, as tall as the fuller of the two. */
export interface WheelRow {
  /** Make / Made / Tread lines. */
  specs: number
  /** The text under the photo. */
  texts: string[]
  /** Rows of photos (three across). */
  photoRows: number
}

const PHOTO_PX = 92
const PHOTO_MIN_PX = 56

/**
 * Photo height (px) that lets the eight boxes share the page. When long comments
 * leave too little even at the smallest size, the rims take a page of their own.
 */
export function planWheelBoxes(tyres: WheelRow[], rims: WheelRow[], budgetMm: number): { photoPx: number; rimsOnFirst: boolean } {
  const rowPx = (r: WheelRow, photo: number) =>
    22 + 20 + (r.specs ? 4 + r.specs * 15.5 : 0) + (r.photoRows ? 6 + r.photoRows * photo + (r.photoRows - 1) * 4 : 0) + 14.5 * Math.max(0, ...r.texts.map((t) => Math.ceil(t.length / 31))) + (r.texts.some(Boolean) ? 6 : 0) + 10
  const heightMm = (rows: WheelRow[], photo: number) => mmOf(30 + rows.reduce((px, r) => px + rowPx(r, photo), 0))
  for (let photo = PHOTO_PX; photo >= PHOTO_MIN_PX; photo -= 4) {
    if (heightMm(tyres, photo) + mmOf(16) + heightMm(rims, photo) <= budgetMm) return { photoPx: photo, rimsOnFirst: true }
  }
  let photo = PHOTO_PX
  while (photo > 40 && Math.max(heightMm(tyres, photo), heightMm(rims, photo)) > budgetMm) photo -= 4
  return { photoPx: photo, rimsOnFirst: false }
}

// ─── Greedy packers ─────────────────────────────────────────────────────────
/**
 * Pack section blocks into page-sized chunks. `leadMm` is fixed first-page
 * content (e.g. an info callout) that eats into the first page's budget.
 * `headerExtraMm` is the brand's taller running header (see headerExtraMm()),
 * which eats into EVERY page's budget. A single block taller than a whole page
 * still gets its own page (the fixed-height clip is the final safety net for
 * that rare case).
 *
 * `firstNarrow`: the first page shows its blocks in a narrow column, where they
 * stand taller. A first block that doesn't fit there leaves that page's chunk
 * empty and starts the next page.
 */
export function paginateSectionBlocks(
  blocks: SectionBlock[],
  opts: { firstMm?: number; contMm?: number; leadMm?: number; headerExtraMm?: number; firstNarrow?: boolean } = {},
): SectionBlock[][] {
  const extra = opts.headerExtraMm ?? 0
  const firstMm = (opts.firstMm ?? SECTION_FIRST_MM) - (opts.leadMm ?? 0) - extra
  const contMm = (opts.contMm ?? SECTION_CONT_MM) - extra
  const chunks: SectionBlock[][] = []
  let cur: SectionBlock[] = []
  let remaining = firstMm
  let chunkHasPass = false

  for (const block of blocks) {
    const base = blockMm(block, opts.firstNarrow && chunks.length === 0)
    let h = base + (block.kind === 'pass' && !chunkHasPass ? PASSLIST_HEADER_MM : 0)
    if (h > remaining && (cur.length > 0 || (opts.firstNarrow && chunks.length === 0))) {
      chunks.push(cur)
      cur = []
      remaining = contMm
      chunkHasPass = false
      h = blockMm(block) + (block.kind === 'pass' ? PASSLIST_HEADER_MM : 0)
    }
    cur.push(block)
    if (block.kind === 'pass') chunkHasPass = true
    remaining -= h
  }
  if (cur.length) chunks.push(cur)
  return chunks.length ? chunks : [[]]
}

// ─── Free-text notes (Final Recommendation page) ────────────────────────────
export interface NotePage {
  /** Callout runs to render on this page (a note split across pages yields a run per page). */
  runs: { title?: string; text: string }[]
  /** Whether the "report issued" box lands on this page. */
  issued: boolean
}

/**
 * Paginate the inspector's free-text notes so an arbitrarily long summary flows
 * across "(continued)" pages instead of clipping. Paragraphs (blank-line
 * separated) are the unit of packing; consecutive paragraphs of the same note are
 * re-joined into one Callout per page. The "report issued" box is packed as a
 * trailing block so it falls onto its own page only when it would not fit.
 */
export function paginateNotes(
  notes: { title: string; body: string }[],
  opts: { firstMm: number; contMm: number; issuedMm: number; headerExtraMm?: number },
): NotePage[] {
  const extra = opts.headerExtraMm ?? 0
  const ISSUED = -2
  type B = { note: number; title?: string; text: string; mm: number }
  const blocks: B[] = []
  notes.forEach((n, ni) => {
    const paras = n.body.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean)
    paras.forEach((p, pi) => {
      const lines = Math.max(1, Math.ceil(p.length / 92))
      blocks.push({ note: ni, title: pi === 0 ? n.title : undefined, text: p, mm: lines * 5 + 3 + (pi === 0 ? 10 : 0) })
    })
  })
  blocks.push({ note: ISSUED, text: '', mm: opts.issuedMm })

  const pages: B[][] = []
  let cur: B[] = []
  let rem = opts.firstMm - extra
  for (const b of blocks) {
    if (b.mm > rem && cur.length > 0) {
      pages.push(cur)
      cur = []
      rem = opts.contMm - extra
    }
    cur.push(b)
    rem -= b.mm
  }
  if (cur.length) pages.push(cur)

  return pages.map((page) => {
    const runs: { title?: string; text: string }[] = []
    let issued = false
    let prevNote = -99
    for (const b of page) {
      if (b.note === ISSUED) {
        issued = true
        continue
      }
      if (b.note === prevNote && runs.length > 0) runs[runs.length - 1].text += '\n\n' + b.text
      else {
        runs.push({ title: b.title, text: b.text })
        prevNote = b.note
      }
    }
    return { runs, issued }
  })
}

/** Pack gallery photos into page-sized chunks (3-up grid, row-based). */
export function paginatePhotos(
  photos: PhotoRef[],
  opts: { firstMm?: number; contMm?: number; leadMm?: number; headerExtraMm?: number } = {},
): PhotoRef[][] {
  const extra = opts.headerExtraMm ?? 0
  const firstMm = (opts.firstMm ?? GALLERY_FIRST_MM) - (opts.leadMm ?? 0) - extra
  const contMm = (opts.contMm ?? GALLERY_CONT_MM) - extra
  const firstCount = Math.max(3, Math.floor(firstMm / GALLERY_ROW_MM) * 3)
  const contCount = Math.max(3, Math.floor(contMm / GALLERY_ROW_MM) * 3)
  if (photos.length === 0) return []
  const chunks: PhotoRef[][] = [photos.slice(0, firstCount)]
  for (let i = firstCount; i < photos.length; i += contCount) {
    chunks.push(photos.slice(i, i + contCount))
  }
  return chunks
}
