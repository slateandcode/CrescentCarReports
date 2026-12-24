import { format } from 'date-fns'
import {
  Camera,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Gauge,
  Calendar,
  CalendarDays,
  Clock,
  MapPin,
  Hash,
  FileText,
  Fuel,
  Cog,
  Globe,
  Cylinder,
  Info,
  UserRound,
  Mail,
  Phone,
} from 'lucide-react'
import type {
  InspectionReport,
  ChecklistStatus,
  ChecklistItemState,
  PhotoRef,
} from '@/lib/report-types'
import type { ResolvedTemplate, SectionDef } from '@/lib/report-templates'
import { getTemplate } from '@/lib/report-templates'
import { brandConfig, effectiveBrand } from '@/lib/report-brand'
import {
  computeCounts,
  sectionCounts,
  sectionScore,
  sectionScores,
  paintDeductionsFor,
  overallScore,
  recommendationFromScore,
  normalizeRecommendation,
  deriveAutoFindings,
  itemStatus,
  effectiveStatus,
  itemComment,
  itemNote,
  decodeDot,
  isIssue,
  vehicleTitle,
  RECOMMENDATION_LABEL,
  STATUS_HEX,
} from '@/lib/report-utils'
import {
  PAINT_SECTION_ID,
  PAINT_PANELS,
  PAINT_LABEL,
  PAINT_SHORT,
  PAINT_HEX,
} from '@/lib/issues'
import { borrowedPhotos, isCustomItem, itemsOf, paintPhotos, type PaintPhoto } from '@/lib/report-items'
import type { PaintCondition } from '@/lib/report-types'
import {
  DocPage,
  DocHeader,
  DocFooter,
  DocSectionTitle,
  DocField,
  DocStat,
  DocStatusBadge,
  RecommendationBadge,
  DocImg,
  ALPHA_NAVY,
  CASHCARS_CHARCOAL,
} from './DocPrimitives'
import { HealthGauge } from './ReportDonutChart'
import {
  WheelLayout,
  ExteriorBodyMap,
  DiagramLegend,
  PaintLegend,
  type CornerStatuses,
  type PaintMap,
} from './CarDiagrams'
import {
  buildSectionBlocks,
  paginateSectionBlocks,
  paginatePhotos,
  paginateNotes,
  splitChunk,
  chunkMm,
  headerExtraMm,
  paintRowMm,
  planWheelBoxes,
  narrowBrakeMm,
  PAINT_HEADING_MM,
  PAINT_PER_ROW,
  SECTION_CONT_MM,
  SECTION_FIRST_MM,
  WHEEL_DIAGRAM_MM,
  type PassRow,
  type SectionBlock,
} from '@/lib/report-paginate'
import { DISCLAIMER_POINTS, TERMS_LINE, accidentNotice, hasNewLegalText, passNote } from '@/lib/report-legal'

// ════════════════════════════════════════════════════════════════════════
// Shared building blocks
// ════════════════════════════════════════════════════════════════════════

function MiniHeading({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`mb-3 flex items-center gap-2 ${className ?? ''}`}>
      <span className="h-[3px] w-6 rounded-full bg-accent" />
      <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-doc-ink">{children}</p>
    </div>
  )
}

function bandColor(score: number): string {
  return score >= 85 ? STATUS_HEX.pass : score >= 65 ? STATUS_HEX.minor : STATUS_HEX.major
}

/** Section score pill + tally shown at the top of each scored-section page. */
function SectionScoreHeader({ report, section }: { report: InspectionReport; section: SectionDef }) {
  const state = report.checklist?.[section.id] || {}
  const items = itemsOf(section, state)
  const score = sectionScore(state, section.id)
  // Tally over THIS package's (tier-filtered) `items` so the numerator matches the
  // denominator (items.length). sectionCounts() iterates the full, tier-unfiltered
  // library, which over-counts premium-only items on a Standard report (e.g. it
  // would show an impossible "Checked 15/9"). Default-pass: untouched item = Pass.
  const tally: Record<ChecklistStatus, number> = { pass: 0, minor: 0, major: 0, na: 0 }
  for (const item of items) tally[effectiveStatus(state[item.id])] += 1
  const completed = tally.pass + tally.minor + tally.major + tally.na
  return (
    <div className="mb-5 flex items-stretch gap-3">
      <div
        className="flex flex-col justify-center rounded-xl px-5 py-3 text-white"
        style={{ backgroundColor: bandColor(score) }}
      >
        <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-white/80">Section score</p>
        <p className="tnum text-[24px] font-extrabold leading-none">
          {score}
          <span className="text-[13px] font-bold text-white/80">/100</span>
        </p>
      </div>
      <div className="flex flex-1 items-center gap-5 rounded-xl border border-doc-border bg-doc-surface px-5">
        <ScoreTally label="Checked" value={`${completed}/${items.length}`} />
        <ScoreTally label="Passed" value={`${tally.pass}`} tone="pass" />
        <ScoreTally label="Minor" value={`${tally.minor}`} tone="minor" />
        <ScoreTally label="Major" value={`${tally.major}`} tone="major" />
      </div>
    </div>
  )
}

function ScoreTally({ label, value, tone }: { label: string; value: string; tone?: 'pass' | 'minor' | 'major' }) {
  const cls =
    tone === 'pass' ? 'text-[#15803D]' : tone === 'minor' ? 'text-[#B45309]' : tone === 'major' ? 'text-[#B91C1C]' : 'text-doc-ink'
  return (
    <div>
      <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-doc-muted">{label}</p>
      <p className={`tnum mt-0.5 text-[17px] font-extrabold leading-none ${cls}`}>{value}</p>
    </div>
  )
}

/**
 * Evidence photos for a checklist item. Every photo renders (no silent cap) in a
 * consistent 4:3 frame; the inspector's per-photo `fit` choice decides whether it
 * crops to fill the frame (default) or shows the whole image letterboxed, and an
 * optional caption prints underneath.
 */
function ItemPhotos({ photos, alt, narrow = false }: { photos?: PhotoRef[]; alt: string; narrow?: boolean }) {
  const list = photos ?? []
  if (list.length === 0) return null
  return (
    // avoid-break keeps a photo row from splitting across a page boundary (the
    // "photo cut in half" bug). Belt-and-braces with the chunker, which already
    // keeps a card whole on one page.
    <div className={`avoid-break mt-2.5 gap-2 ${narrow ? 'grid grid-cols-2' : 'flex flex-wrap'}`}>
      {list.map((p) => (
        <figure key={p.id} className={narrow ? 'min-w-0' : 'w-32'}>
          <div className={`relative overflow-hidden rounded-lg border border-doc-border bg-doc-surface ${narrow ? 'h-20' : 'h-24 w-32'}`}>
            <DocImg
              src={p.url}
              alt={p.caption || alt}
              className={p.fit === 'contain' ? 'object-contain' : 'object-cover'}
            />
          </div>
          {p.caption && (
            <figcaption className="mt-1 text-[9.5px] leading-snug text-doc-muted">{p.caption}</figcaption>
          )}
        </figure>
      ))}
    </div>
  )
}

/** A detailed card for a Minor / Major issue. */
function IssueCard({ title, state }: { title: string; state: ChecklistItemState }) {
  const status = itemStatus(state) as ChecklistStatus
  const major = status === 'major'
  const comment = itemComment(state)
  const note = itemNote(state)
  const issues = state.commonIssues ?? []
  return (
    <div className={`avoid-break rounded-xl border-l-[3px] bg-doc-surface p-4 ${major ? 'border-fail' : 'border-attention'}`}>
      <div className="flex items-start gap-3.5">
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${major ? 'bg-fail/12' : 'bg-attention/12'}`}>
          <AlertTriangle size={18} className={major ? 'text-fail' : 'text-attention'} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-bold text-doc-ink">{title}</p>
            <DocStatusBadge status={status} />
          </div>
          {state.affectedArea && (
            <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-wide text-doc-muted">
              Affected area · {state.affectedArea}
            </p>
          )}
          {issues.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {issues.map((i) => (
                <span key={i} className="rounded-full bg-doc-ink/[0.05] px-2 py-0.5 text-[10px] font-medium text-doc-ink">
                  {i}
                </span>
              ))}
            </div>
          )}
          {comment && <p className="mt-1.5 text-[13px] leading-relaxed text-doc-ink">{comment}</p>}
          {note && <p className="mt-1 text-[11.5px] italic leading-relaxed text-doc-muted">Inspector note: {note}</p>}
          <ItemPhotos photos={state.photos} alt={title} />
        </div>
      </div>
    </div>
  )
}

/** "Checks passed" rendered line-by-line, each with a Pass badge. */
function PassList({ rows }: { rows: PassRow[] }) {
  if (rows.length === 0) return null
  return (
    <div className="avoid-break overflow-hidden rounded-xl border border-doc-border">
      <p className="flex items-center gap-1.5 border-b border-doc-border bg-doc-surface px-3.5 py-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#15803D]">
        <CheckCircle2 size={13} /> Checks passed
      </p>
      {rows.map((r) => (
        <div key={r.title} className="border-b border-doc-border px-3.5 py-2 last:border-0">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[12px] font-medium text-doc-ink">{r.title}</span>
            <DocStatusBadge status="pass" />
          </div>
          <LegalNote text={r.note} />
        </div>
      ))}
    </div>
  )
}

/** The short legal note under a passed accident or odometer check. */
function LegalNote({ text }: { text?: string | null }) {
  if (!text) return null
  return <p className="mt-1 max-w-[570px] text-[11.5px] leading-[1.55] text-doc-muted">{text}</p>
}

function EmptySection({ label }: { label: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-doc-surface ring-1 ring-doc-border">
        <Info size={26} className="text-doc-muted" />
      </div>
      <p className="mt-5 text-lg font-bold text-doc-ink">{label} not assessed</p>
      <p className="mt-2 max-w-sm text-[13px] leading-relaxed text-doc-muted">
        No items were graded in this section for this inspection.
      </p>
    </div>
  )
}

/**
 * Split a section's graded items (template order) into:
 *   issues       Minor / Major items (detailed cards)
 *   passEvidence Pass / N/A items that carry evidence photos or a HAND-EDITED
 *                comment, plus every explicit N/A item (compact card with its
 *                true status badge)
 *   passes       remaining Pass items (chip list, hard-coded Pass badge)
 * Pass items can legitimately carry evidence (e.g. OBD scan, battery test, AC
 * reading), so their photos must surface in the customer report too. N/A items
 * (legacy rows — the current editor can't set N/A) must NEVER land in `passes`:
 * PassList badges every row green "Pass", which told the customer a check
 * passed when it was recorded not-applicable.
 *
 * Hand-edited pass comments (commentManual — e.g. a caveat the inspector typed
 * on a passing Accident History check) must print: the editor accepts them on
 * any status, and as a bare chip the caveat silently vanished from the
 * document. ONLY manual ones — auto-generated text is deliberately blanked on
 * non-issue statuses (see ChecklistItemCard.regen), and printing a stale one
 * from a legacy row would put a fault sentence under a green Pass badge again.
 */
function splitItems(report: InspectionReport, section: SectionDef) {
  const state = report.checklist?.[section.id] || {}
  const issues: { title: string; state: ChecklistItemState }[] = []
  const passEvidence: (PassRow & { state: ChecklistItemState })[] = []
  const passes: PassRow[] = []
  for (const item of itemsOf(section, state)) {
    const st = state[item.id]
    // Default-pass: an untouched item counts as a Pass (effectiveStatus), so it
    // still renders instead of being dropped — this keeps a legacy/unseeded report
    // coherent (no "92/92 passed" up top while every section page says "not
    // assessed"). Issue/evidence branches only fire when `st` is present.
    const status = effectiveStatus(st)
    const manualComment = st?.commentManual === true && (st.comment ?? '').trim().length > 0
    const note = status === 'pass' ? passNote(report, item.id) : null
    if (st && isIssue(status)) issues.push({ title: item.title, state: st })
    else if (st && ((st.photos?.length ?? 0) > 0 || itemStatus(st) === 'na' || manualComment))
      passEvidence.push({ title: item.title, state: st, note })
    else passes.push({ title: item.title, note })
  }
  return { issues, passEvidence, passes, graded: issues.length + passEvidence.length + passes.length }
}

/** Compact card for a passing item that has supporting evidence photos. */
function PassEvidenceCard({ title, state, note }: PassRow & { state: ChecklistItemState }) {
  const status = itemStatus(state)
  const comment = itemComment(state)
  return (
    <div className="avoid-break rounded-xl border border-doc-border bg-doc-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-doc-ink">{title}</p>
        {status && <DocStatusBadge status={status} />}
      </div>
      {comment && <p className="mt-1 text-[12px] leading-relaxed text-doc-ink">{comment}</p>}
      <LegalNote text={note} />
      <ItemPhotos photos={state.photos} alt={title} />
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════
// Page 1: Cover
// ════════════════════════════════════════════════════════════════════════
export function ReportCoverPage({ report, template }: { report: InspectionReport; template: ResolvedTemplate }) {
  const date = report.inspection_date ? format(new Date(report.inspection_date), 'd MMM yyyy') : null
  const score = overallScore(report.package_type, report.checklist || {})
  // White-label mode: no wordmark, no crescent mark, no domain/tagline strip,
  // and the score loses its "Crescent" name. Layout heights are preserved so the
  // composition doesn't shift.
  const branded = !report.hide_branding

  const identity = [
    [report.vehicle_year, report.vehicle_make, report.vehicle_model].filter(Boolean).join(' '),
    report.regional_specs,
  ]
    .filter(Boolean)
    .join('  ·  ')

  return (
    <DocPage className="overflow-hidden text-white">
      <div className="relative flex flex-1 flex-col">
        {/* .report-page paints itself white with higher cascade priority than a
            bg utility, so the dark field is its own full-bleed layer. A soft
            vignette behind the headline keeps the black from printing flat. */}
        <div
          className="absolute inset-0 bg-[#0a0a0a]"
          style={{ background: 'radial-gradient(120% 85% at 18% 42%, #151515 0%, #0a0a0a 58%)' }}
        />
        {/* The brand crescent — its own element behind the car: the actual mark
            reading as the moon, with a soft ambient glow around it. White-label
            keeps only the ambient glow so the dark field doesn't go flat. */}
        <div className="absolute left-[470px] top-[55px] h-[460px] w-[460px]">
          <div
            className="absolute -inset-20 rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(255,198,0,0.06) 28%, rgba(255,198,0,0.02) 52%, transparent 68%)',
            }}
          />
          {branded && (
            <DocImg
              src="/crescent-mark-tight.png"
              className="object-contain"
              style={{ opacity: 0.2, filter: 'blur(1px)' }}
            />
          )}
        </div>

        {/* The car — its own element emerging from the dark. Three passes of the
            same transparent PNG: a blurred ghost the rim dissolves into, the sharp
            darkened body masked to the core, and a screen-blended highlight pass
            so the running lights glow. The wrapper mask fades the whole element's
            opacity out toward its edges. */}
        <div
          className="absolute right-[-276px] top-[300px] h-[490px] w-[700px]"
          style={{
            WebkitMaskImage:
              'radial-gradient(78% 72% at 46% 46%, #000 52%, rgba(0,0,0,0.75) 70%, rgba(0,0,0,0.25) 88%, transparent 100%)',
            maskImage:
              'radial-gradient(78% 72% at 46% 46%, #000 52%, rgba(0,0,0,0.75) 70%, rgba(0,0,0,0.25) 88%, transparent 100%)',
          }}
        >
          <DocImg
            src="/cover-car.png"
            className="object-contain"
            style={{ filter: 'brightness(0.55) saturate(0.85) contrast(1.15) blur(4px)' }}
          />
          <DocImg
            src="/cover-car.png"
            className="object-contain"
            style={{
              filter: 'brightness(0.55) saturate(0.85) contrast(1.15)',
              WebkitMaskImage:
                'radial-gradient(72% 66% at 46% 46%, #000 40%, rgba(0,0,0,0.55) 64%, transparent 84%)',
              maskImage:
                'radial-gradient(72% 66% at 46% 46%, #000 40%, rgba(0,0,0,0.55) 64%, transparent 84%)',
            }}
          />
          <DocImg
            src="/cover-car.png"
            className="object-contain"
            style={{
              mixBlendMode: 'screen',
              opacity: 0.75,
              filter: 'brightness(0.85) contrast(1.6) saturate(0.75)',
              WebkitMaskImage:
                'radial-gradient(72% 66% at 46% 46%, #000 40%, rgba(0,0,0,0.55) 64%, transparent 84%)',
              maskImage:
                'radial-gradient(72% 66% at 46% 46%, #000 40%, rgba(0,0,0,0.55) 64%, transparent 84%)',
            }}
          />
        </div>
        {/* Ground the car: fade its lower body into the field above the stat card. */}
        <div className="absolute right-0 top-[640px] h-[180px] w-[480px] bg-gradient-to-b from-transparent to-[#0a0a0a]" />

        {/* Gold top rule — the same signature every inner page carries via DocHeader. */}
        <div className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-accent via-accent/50 to-transparent" />

        {/* Fixed-height block whether branded or not, so the headline below
            never shifts when the wordmark is stripped. */}
        <div className="relative px-14 pt-[84px]">
          <span className="relative block h-[64px] w-[340px]">
            {branded && (
              <DocImg src="/logo-wordmark.png" alt="Crescent Car Check" className="object-contain object-left" />
            )}
          </span>
        </div>

        <div className="relative mt-[170px] px-14">
          <div className="h-[3px] w-14 rounded-full bg-accent" />
          <p className="mt-7 text-[11.5px] font-semibold uppercase tracking-[0.42em] text-white/90">Vehicle Inspection Report</p>
          <h1 className="mt-4 text-[64px] font-black italic uppercase leading-[1.14] tracking-tight">
            <span className="block text-white">Inspect</span>
            <span className="block text-accent">Before</span>
            <span className="block text-white">You Invest.</span>
          </h1>
          <p className="mt-6 text-[15px] font-medium text-white/75">Buy With Confidence and Avoid Hidden Surprises!</p>
          {identity && (
            <p className="mt-7 text-[12px] font-bold uppercase tracking-[0.28em] text-accent">{identity}</p>
          )}
        </div>

        {/* Key facts + footer pinned to the bottom of the sheet. */}
        <div className="relative mt-auto">
          <div className="px-12">
            {report.customer_name && (
              <p className="mb-5 text-center text-[10px] font-semibold uppercase tracking-[0.3em] text-white/45">
                Prepared exclusively for <span className="text-white/90">{report.customer_name}</span>
              </p>
            )}
            <div className="grid auto-cols-fr grid-flow-col divide-x divide-white/10 rounded-[22px] border border-white/10 bg-white/[0.045] py-7">
              <CoverStat icon={<ShieldCheck size={30} strokeWidth={1.6} />} label="Package" value={template.name} sub={template.pointLabel} />
              {date && <CoverStat icon={<CalendarDays size={30} strokeWidth={1.6} />} label="Inspection date" value={date} />}
              <CoverStat icon={<FileText size={30} strokeWidth={1.6} />} label="Reference" value={report.report_reference} />
              {score != null && (
                <CoverStat
                  icon={<ScoreRing score={score} />}
                  label={branded ? 'Crescent Score' : 'Overall Score'}
                  value={`${score}/100`}
                />
              )}
            </div>
          </div>

          {/* Bottom strip: domain + tagline are brand voice, so white-label keeps
              only the closing rule (same height) as a quiet visual full stop. */}
          <div className="mt-11 flex items-center justify-between border-t border-white/10 px-14 py-7">
            {branded ? (
              <>
                <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-white/85">
                  <Globe size={17} className="text-accent" />
                  crescentcarcheck.com
                </span>
                <p className="text-[13.5px] font-medium text-white/85">
                  Driven by <span className="text-accent">Trust.</span> Backed by <span className="text-accent">Detail.</span>
                </p>
              </>
            ) : (
              <span className="text-[13.5px] font-medium text-white/85">&nbsp;</span>
            )}
          </div>
        </div>
      </div>
    </DocPage>
  )
}

// ════════════════════════════════════════════════════════════════════════
// Page 1: Cover — Alpha Worldwide
// ════════════════════════════════════════════════════════════════════════
/** Melts the tires into white so the image's bottom edge never prints as a slice. */
const CAR_GROUND_FADE =
  'linear-gradient(180deg, #000 90%, rgba(0,0,0,0.5) 96%, transparent 100%)'

/**
 * Alpha Worldwide's cover, reproduced from the artwork they supplied.
 *
 * Deliberately takes no report: the brief is "use this as the first page
 * regardless of what car it is". So unlike the Crescent cover — which carries
 * the vehicle line, the customer name and a stat card of package/date/
 * reference/score — this one is a fixed poster. Every one of those facts still
 * reaches the reader on the Vehicle Summary page that follows, and the
 * reference rides the footer of every subsequent page.
 */
export function ReportAlphaCoverPage() {
  return (
    <DocPage className="overflow-hidden">
      {/* Full-bleed rule in their light blue — the cover's one horizontal edge. */}
      <div className="absolute inset-x-0 top-0 h-[7px] bg-accent" />

      {/* Their mark, ghosted behind the top-right corner.
          The box is the ASSET's own 201 × 207 aspect and the image is
          object-contain, so the chevron keeps its true proportions. An earlier
          pass copied the supplied cover's 142 × 247 box literally, which
          squeezed the arrow ~40% narrow — Alpha flagged it as not their logo
          shape (amendments, cover + every page). Scale and bleed match the
          corrected artwork: large, apex near the top-right, arms running off
          the right edge. */}
      <span className="pointer-events-none absolute right-[-147px] top-[52px] block h-[560px] w-[544px] opacity-[0.07]">
        <DocImg src="/alpha-mark.png" className="object-contain" />
      </span>

      {/* The car, exactly as the corrected artwork places it: ONE unmasked
          image, hard edges and all. Earlier passes tried to feather the leading
          edge with mask gradients (vertical wipes, then an elliptical lens) and
          every variant read as a milky curtain — because the reference has no
          fade anywhere: the mirror, fender and wheel are crisp photo cutout.
          What makes the type work in the artwork is PLACEMENT, not masking:
          the car sits low and far enough right that "INVEST." ends over the
          bright DRL/headlight area of the photo and "…Surprises!" clears the
          fender entirely.

          Size and vertical seat are landmark-matched to the corrected mock
          (wheel-arch left edge, mirror top, car bottom mapped between the mock
          and the asset): ~10% smaller than our first pass and ~40px lower. The
          horizontal seat came from a live position sweep, not the mock — the
          mock's screenshot is squeezed, so its x-landmarks lie: left edge lands
          at x≈451, where the period sits on paper just off the headlight and
          "…Surprises!" clears the fender by 60px. Box keeps the image's own
          1.43 aspect so object-contain adds no letterboxing.

          The one mask that survives is the ground fade — the photo's tires end
          at the image's own bottom edge, which printed as a hard slice across
          mid-page. The artwork melts the wheels into white the same way. */}
      <div
        className="absolute right-[-376px] top-[346px] h-[503px] w-[719px]"
        style={{
          WebkitMaskImage: CAR_GROUND_FADE,
          maskImage: CAR_GROUND_FADE,
        }}
      >
        <DocImg src="/cover-car.png" className="object-contain" />
      </div>

      <div className="relative px-14 pt-[56px]">
        <span className="relative block h-[132px] w-[304px]">
          <DocImg src="/alpha-worldwide.png" alt="Alpha Worldwide" className="object-contain object-left" />
        </span>
      </div>

      <div className="relative mt-[171px] px-14">
        <div className="h-[4px] w-12 rounded-full bg-accent" />
        <p
          className="mt-8 text-[12px] font-bold uppercase tracking-[0.34em]"
          style={{ color: ALPHA_NAVY }}
        >
          Vehicle Inspection Report
        </p>
        <h1 className="mt-5 text-[62px] font-black italic uppercase leading-[1.1] tracking-tight text-doc-ink">
          <span className="block">Inspect</span>
          <span className="block text-accent">Before</span>
          <span className="block">You Invest.</span>
        </h1>
        <p className="mt-7 text-[14px] font-medium text-doc-muted">
          Buy With Confidence and Avoid Hidden Surprises!
        </p>
        <div className="mt-9 h-[4px] w-12 rounded-full bg-accent" />
      </div>

      <div className="relative mt-auto flex items-center justify-between border-t border-doc-border px-14 py-7 text-[13.5px]">
        <span className="flex items-center gap-2.5 font-medium text-doc-ink">
          <Globe size={16} className="text-accent" />
          alphaworldwide.me
        </span>
        <p className="font-medium text-doc-ink">
          Driven by <span className="text-accent">Trust</span>. Backed by{' '}
          <span className="text-accent">Detail</span>.
        </p>
      </div>
    </DocPage>
  )
}

// ════════════════════════════════════════════════════════════════════════
// Page 1: Cover — Cash & Cars
// ════════════════════════════════════════════════════════════════════════
/**
 * Cash & Cars' cover, composed from the letterhead they supplied (they sent no
 * cover artwork): logo top-left, the whole logo ghosted
 * large behind the page, contact rows over a charcoal foot band that rises on
 * the right with the letterhead's curve.
 *
 * Like the Alpha cover it is a fixed poster and takes no report, and it shares
 * Alpha's car placement and headline block — that placement was position-swept
 * so the black headline type ends on the bright headlight area, and it holds
 * for any brand on a white field.
 */
export function ReportCashCarsCoverPage() {
  return (
    <DocPage className="overflow-hidden">
      {/* The letterhead's centred ghost logo, moved up beside the logo row:
          centred, it would sit behind the car. Box keeps the asset's
          1400 × 482 aspect. */}
      <span className="pointer-events-none absolute right-[-70px] top-[60px] block h-[172px] w-[500px] opacity-[0.06]">
        <DocImg src="/cash-and-cars.png" className="object-contain" />
      </span>

      {/* Same seat as the Alpha cover car — see ReportAlphaCoverPage. */}
      <div
        className="absolute right-[-376px] top-[346px] h-[503px] w-[719px]"
        style={{
          WebkitMaskImage: CAR_GROUND_FADE,
          maskImage: CAR_GROUND_FADE,
        }}
      >
        <DocImg src="/cover-car.png" className="object-contain" />
      </div>

      <div className="relative px-14 pt-[56px]">
        <span className="relative block h-[117px] w-[340px]">
          <DocImg src="/cash-and-cars.png" alt="Cash & Cars" className="object-contain object-left" />
        </span>
      </div>

      {/* Headline lands at the same height as on the Alpha cover, so the car
          seat shared with it still puts "INVEST." on the headlight. */}
      <div className="relative mt-[186px] px-14">
        <div className="h-[4px] w-12 rounded-full bg-accent" />
        <p
          className="mt-8 text-[12px] font-bold uppercase tracking-[0.34em]"
          style={{ color: CASHCARS_CHARCOAL }}
        >
          Vehicle Inspection Report
        </p>
        <h1 className="mt-5 text-[62px] font-black italic uppercase leading-[1.1] tracking-tight text-doc-ink">
          <span className="block">Inspect</span>
          <span className="block text-accent">Before</span>
          <span className="block">You Invest.</span>
        </h1>
        <p className="mt-7 text-[14px] font-medium text-doc-muted">
          Buy With Confidence and Avoid Hidden Surprises!
        </p>
        <div className="mt-9 h-[4px] w-12 rounded-full bg-accent" />
      </div>

      {/* The letterhead's foot: contact rows on white, a charcoal strip along
          the bottom edge that rises into a taller block on the right. */}
      <div className="relative mt-auto">
        <div className="grid w-fit grid-cols-[auto_auto] gap-x-9 gap-y-3.5 whitespace-nowrap px-14 pb-7 text-[13px] font-medium text-doc-ink">
          <span className="flex items-center gap-2.5">
            <MapPin size={16} className="text-accent" />
            Al Quoz Industrial Area 3
          </span>
          <span className="flex items-center gap-2.5">
            <Mail size={16} className="text-accent" />
            cashandcars.ae@gmail.com
          </span>
          <span className="flex items-center gap-2.5">
            <Globe size={16} className="text-accent" />
            www.cashandcars.ae
          </span>
          <span className="tnum flex items-center gap-2.5">
            <Phone size={16} className="text-accent" />
            +971 50 933 4067
          </span>
        </div>
        <svg aria-hidden className="block h-[40px] w-full" viewBox="0 0 794 40" preserveAspectRatio="none">
          <rect width="794" height="40" fill={CASHCARS_CHARCOAL} />
        </svg>
        <svg
          aria-hidden
          className="absolute bottom-[39px] right-0 h-[52px] w-[290px]"
          viewBox="0 0 290 52"
          preserveAspectRatio="none"
        >
          <path d="M0 52 C 30 52 34 0 72 0 H 290 V 52 Z" fill={CASHCARS_CHARCOAL} />
        </svg>
      </div>
    </DocPage>
  )
}

/** Gold arc that fills to the actual score — every cover's gauge is its own. */
function ScoreRing({ score }: { score: number }) {
  const r = 15.5
  const c = 2 * Math.PI * r
  const filled = (Math.max(0, Math.min(100, score)) / 100) * c
  return (
    <svg width={34} height={34} viewBox="0 0 36 36" className="-rotate-90">
      <circle cx={18} cy={18} r={r} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth={3} />
      <circle
        cx={18}
        cy={18}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={3}
        strokeLinecap="round"
        strokeDasharray={`${filled} ${c - filled}`}
      />
    </svg>
  )
}

function CoverStat({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className="flex flex-col items-center px-3 text-center">
      <span className="flex h-9 items-center text-accent">{icon}</span>
      <p className="mt-3.5 text-[9.5px] font-bold uppercase tracking-[0.22em] text-white/55">{label}</p>
      <p className="tnum mt-1.5 text-[16px] font-bold text-white">{value}</p>
      {sub && <p className="mt-1 text-[11px] text-white/45">{sub}</p>}
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════
// Page 2: Vehicle Summary (not scored)
// ════════════════════════════════════════════════════════════════════════
export function ReportVehicleSummaryPage({
  report,
  template,
  index,
  inspectorName,
}: {
  report: InspectionReport
  template: ResolvedTemplate
  index: string
  inspectorName?: string | null
}) {
  const date = report.inspection_date ? format(new Date(report.inspection_date), 'd MMMM yyyy') : null

  const highlights = [
    { icon: <Gauge size={15} />, label: 'Mileage', value: report.odometer },
    { icon: <Cog size={15} />, label: 'Transmission', value: report.transmission },
    { icon: <Cylinder size={15} />, label: 'Engine size', value: report.engine_size },
    { icon: <Fuel size={15} />, label: 'Fuel type', value: report.fuel_type },
    { icon: <Globe size={15} />, label: 'Regional specs', value: report.regional_specs },
    { icon: <Calendar size={15} />, label: 'Inspection date', value: date },
  ]

  return (
    <DocPage watermark>
      <DocHeader label="Vehicle Summary" />
      <div className="flex-1 px-12 pt-9 pb-14">
        <DocSectionTitle index={index}>Vehicle Summary</DocSectionTitle>

        <div className="grid grid-cols-5 gap-8">
          <div className="col-span-2">
            <div className="relative aspect-square w-full overflow-hidden rounded-xl border border-doc-border bg-doc-surface">
              {report.main_vehicle_image_url ? (
                <DocImg src={report.main_vehicle_image_url} alt={vehicleTitle(report)} className="object-cover" />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-1.5 text-doc-muted">
                  <Camera size={28} />
                  <span className="text-[11px]">Vehicle photo</span>
                </div>
              )}
            </div>
            <p className="mt-3 text-[17px] font-extrabold leading-tight text-doc-ink">{vehicleTitle(report)}</p>
            <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.12em] text-accent">
              {template.name} · {template.pointLabel}
            </p>

            <MiniHeading className="mt-5">Inspection</MiniHeading>
            <div className="rounded-xl border border-doc-border px-3.5">
              <MetaRow icon={<Calendar size={14} />} label="Inspection date" value={date} />
              <MetaRow icon={<Clock size={14} />} label="Time" value={report.inspection_time} />
              <MetaRow icon={<MapPin size={14} />} label="Location" value={report.inspection_location} />
              <MetaRow icon={<UserRound size={14} />} label="Inspector" value={inspectorName} />
              <MetaRow icon={<Hash size={14} />} label="Reference" value={report.report_reference} mono />
            </div>
          </div>

          <div className="col-span-3">
            <MiniHeading>Vehicle Highlights</MiniHeading>
            <div className="grid grid-cols-3 gap-3">
              {highlights.map((h) => (
                <HighlightTile key={h.label} icon={h.icon} label={h.label} value={h.value} />
              ))}
            </div>

            <MiniHeading className="mt-6">Specifications</MiniHeading>
            <div className="grid grid-cols-2 gap-x-8">
              <DocField label="Make" value={report.vehicle_make} />
              <DocField label="Model" value={report.vehicle_model} />
              <DocField label="Model year" value={report.vehicle_year} />
              <DocField label="VIN / chassis" value={report.vin} />
              <DocField label="Plate number" value={report.plate_number} />
              <DocField label="Engine size" value={report.engine_size} />
              <DocField label="Exterior colour" value={report.exterior_colour} />
              <DocField label="Regional specs" value={report.regional_specs} />
            </div>

            <MiniHeading className="mt-6">Customer</MiniHeading>
            <div className="grid grid-cols-2 gap-x-8">
              <DocField label="Customer name" value={report.customer_name} />
              <DocField label="Customer phone" value={report.customer_phone} />
              <DocField label="Customer email" value={report.customer_email} />
              <DocField
                label="Report status"
                value={
                  report.status === 'completed'
                    ? 'Completed'
                    : report.status === 'archived'
                      ? 'Archived'
                      : 'Draft'
                }
              />
            </div>
          </div>
        </div>
      </div>
      <DocFooter reference={report.report_reference} note="Vehicle summary" />
    </DocPage>
  )
}

function HighlightTile({ icon, label, value }: { icon: React.ReactNode; label: string; value?: string | null }) {
  return (
    <div className="rounded-xl border border-doc-border bg-doc-surface p-3">
      <div className="flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent/15 text-doc-ink">{icon}</span>
        <p className="text-[8px] font-semibold uppercase tracking-[0.12em] text-doc-muted">{label}</p>
      </div>
      <p className="mt-2 text-[13px] font-bold text-doc-ink">{value || '—'}</p>
    </div>
  )
}

function MetaRow({ icon, label, value, mono }: { icon: React.ReactNode; label: string; value?: string | null; mono?: boolean }) {
  return (
    <div className="flex items-center gap-3 border-b border-doc-border py-2.5 last:border-0">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-doc-surface text-accent ring-1 ring-doc-border">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-[8.5px] font-semibold uppercase tracking-[0.16em] text-doc-muted">{label}</p>
        <p className={`text-[12px] font-medium text-doc-ink ${mono ? 'font-mono' : ''}`}>{value || '—'}</p>
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════
// Page 3: Executive Summary (Crescent Score)
// ════════════════════════════════════════════════════════════════════════
/** Max "Key Issues" rows on the single-page summary before a "+N more" line —
 *  sized to fit alongside the hero + section cards on one A4 sheet. Capped at 4:
 *  more rows overflowed the fixed sheet and got visually cut off (e.g. the 2019
 *  Dodge Challenger report), so the remainder collapses into a "+N more" line. */
const EXEC_KEY_ISSUE_LIMIT = 4
export function ReportExecutiveSummaryPage({
  report,
  template,
  index,
}: {
  report: InspectionReport
  template: ResolvedTemplate
  index: string
}) {
  const checklist = report.checklist || {}
  const counts = computeCounts(report.package_type, checklist)
  const score = overallScore(report.package_type, checklist)
  const rec = normalizeRecommendation(report.buyer_recommendation) ?? recommendationFromScore(score)
  const cards = sectionScores(report.package_type, checklist)
  const majorFindings = deriveAutoFindings(report.package_type, checklist)
  // The score keeps its meaning but takes the name of whoever's document this
  // is — "Crescent Score" on a Crescent report, plain "Overall Score" on an
  // Alpha one or in white-label mode (which still wins over any brand).
  const scoreName = report.hide_branding ? 'Overall Score' : brandConfig(report).scoreName

  return (
    <DocPage>
      <DocHeader label="Executive Summary" />
      <div className="flex-1 px-12 pt-9 pb-14">
        <DocSectionTitle index={index}>Executive Summary</DocSectionTitle>

        {/* Hero: score gauge + recommendation + counts */}
        <div className="flex items-center gap-7 rounded-2xl border border-doc-border bg-doc-surface p-6">
          <HealthGauge score={score} scoreLabel={scoreName.toUpperCase()} />
          <div className="min-w-0 flex-1">
            {template.recommendationEnabled ? (
              <>
                <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-doc-muted">Recommendation</p>
                <div className="mt-2">{rec && <RecommendationBadge recommendation={rec} />}</div>
              </>
            ) : (
              <>
                <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-doc-muted">{scoreName}</p>
                <p className="mt-1 text-[15px] font-bold text-doc-ink">{score != null ? `${score} / 100` : 'Not graded'}</p>
              </>
            )}
            <div className="mt-4 grid grid-cols-4 gap-2.5">
              <DocStat label="Completed" value={`${counts.completed}`} sub={`of ${counts.total}`} />
              <DocStat label="Passed" value={`${counts.pass}`} tone="pass" />
              <DocStat label="Minor" value={`${counts.minor}`} tone={counts.minor ? 'attention' : undefined} />
              <DocStat label="Major" value={`${counts.major}`} tone={counts.major ? 'fail' : 'pass'} />
            </div>
          </div>
        </div>

        {/* Section score cards */}
        <MiniHeading className="mt-6">Section Scores</MiniHeading>
        <div className="grid grid-cols-2 gap-3">
          {cards.map((c) => (
            <div key={c.id} className="avoid-break rounded-xl border border-doc-border bg-doc-surface px-4 py-3">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[12px] font-semibold text-doc-ink">{c.title}</p>
                <p className="tnum text-[14px] font-extrabold text-doc-ink">
                  {c.graded > 0 ? `${c.score}` : '—'}
                  <span className="text-[10px] font-bold text-doc-muted">/100</span>
                </p>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-doc-ink/[0.06]">
                {c.graded > 0 && (
                  <span className="block h-full rounded-full" style={{ width: `${c.score}%`, backgroundColor: bandColor(c.score) }} />
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Key issues — capped so the one-page summary never overflows its fixed
            A4 sheet (every issue is still shown in full on its detailed section
            page). A remainder line points the reader there instead of silently
            dropping issues, as the old hard slice(0,5) did. */}
        {majorFindings.length > 0 && (
          <>
            <MiniHeading className="mt-6">Key Issues</MiniHeading>
            <div className="space-y-1.5">
              {majorFindings.slice(0, EXEC_KEY_ISSUE_LIMIT).map((f) => (
                <div key={f.id} className="avoid-break flex items-start gap-2.5 rounded-lg border-l-[3px] border-fail bg-doc-surface px-3.5 py-2">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0 text-fail" />
                  <div className="min-w-0">
                    <p className="text-[12px] font-bold text-doc-ink">
                      {f.title}
                      {f.section && <span className="ml-1.5 font-medium text-doc-muted">· {f.section}</span>}
                    </p>
                    {f.description && <p className="text-[11px] leading-snug text-doc-muted">{f.description}</p>}
                  </div>
                </div>
              ))}
              {majorFindings.length > EXEC_KEY_ISSUE_LIMIT && (
                <p className="pt-0.5 text-[11px] font-medium text-doc-muted">
                  + {majorFindings.length - EXEC_KEY_ISSUE_LIMIT} more major{' '}
                  {majorFindings.length - EXEC_KEY_ISSUE_LIMIT === 1 ? 'issue' : 'issues'} detailed in the
                  sections that follow.
                </p>
              )}
            </div>
          </>
        )}
      </div>
      <DocFooter reference={report.report_reference} note="Executive summary" />
    </DocPage>
  )
}

/** Render one paginated chunk's blocks in the canonical issues → evidence →
 *  passes order (the chunk is a contiguous slice of that order, so filtering
 *  preserves it). Used by every section that flows onto "(continued)" pages. */
function SectionChunkBody({ chunk }: { chunk: SectionBlock[] }) {
  const { issues, evidence, passes } = splitChunk(chunk)
  return (
    <div className="space-y-3">
      {issues.map((it, i) => (
        <IssueCard key={`i-${i}`} title={it.title} state={it.state} />
      ))}
      {evidence.map((it, i) => (
        <PassEvidenceCard key={`e-${i}`} title={it.title} state={it.state} note={it.note} />
      ))}
      <PassList rows={passes} />
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════
// Generic scored-section page (Interior, Engine Bay, Underbody, etc.)
// One section can now emit several A4 pages — long sections flow onto
// "(continued)" pages instead of overflowing a single fixed-height sheet.
// ════════════════════════════════════════════════════════════════════════
export function ScoredSectionPage({
  report,
  sectionId,
  index,
}: {
  report: InspectionReport
  sectionId: string
  index: string
}) {
  const section = getTemplate(report.package_type).sections.find((s) => s.id === sectionId)
  if (!section) return null
  const { issues, passEvidence, passes, graded } = splitItems(report, section)

  if (graded === 0) {
    return (
      <DocPage watermark>
        <DocHeader label={section.title} />
        <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
          <DocSectionTitle index={index}>{section.title}</DocSectionTitle>
          <EmptySection label={section.title} />
        </div>
        <DocFooter reference={report.report_reference} note={section.title} />
      </DocPage>
    )
  }

  const chunks = paginateSectionBlocks(buildSectionBlocks({ issues, passEvidence, passes }), {
    headerExtraMm: headerExtraMm(effectiveBrand(report)),
  })
  return chunks.map((chunk, ci) => (
    <DocPage key={ci}>
      <DocHeader label={section.title} />
      <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
        <DocSectionTitle index={ci === 0 ? index : undefined}>
          {section.title}
          {ci > 0 ? ' (continued)' : ''}
        </DocSectionTitle>
        {ci === 0 && <SectionScoreHeader report={report} section={section} />}
        <SectionChunkBody chunk={chunk} />
      </div>
      <DocFooter reference={report.report_reference} note={section.title} />
    </DocPage>
  ))
}

// ════════════════════════════════════════════════════════════════════════
// Accident History Search
// ════════════════════════════════════════════════════════════════════════
export function ReportAccidentHistoryPage({ report, index }: { report: InspectionReport; index: string }) {
  const section = getTemplate(report.package_type).sections.find((s) => s.id === 'accident-history')
  if (!section) return null
  const { issues, passEvidence, passes, graded } = splitItems(report, section)

  if (graded === 0) {
    return (
      <DocPage watermark>
        <DocHeader label="Accident History" />
        <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
          <DocSectionTitle index={index}>Accident History Search</DocSectionTitle>
          <AccidentNotice text={accidentNotice(report)} />
          <EmptySection label="Accident history" />
        </div>
        <DocFooter reference={report.report_reference} note="Accident history" />
      </DocPage>
    )
  }

  // On a pass the note under the check says it all, so the "Important" box goes
  // (reports from before the new wording keep it). leadMm reserves its space on
  // page 1; continuation pages skip it.
  const notice = !(hasNewLegalText(report) && issues.length === 0 && [...passes, ...passEvidence].every((r) => r.note))
  const chunks = paginateSectionBlocks(buildSectionBlocks({ issues, passEvidence, passes }), {
    leadMm: notice ? 26 : 0,
    headerExtraMm: headerExtraMm(effectiveBrand(report)),
  })
  return chunks.map((chunk, ci) => (
    <DocPage key={ci}>
      <DocHeader label="Accident History" />
      <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
        <DocSectionTitle index={ci === 0 ? index : undefined}>
          Accident History Search{ci > 0 ? ' (continued)' : ''}
        </DocSectionTitle>
        {ci === 0 && <SectionScoreHeader report={report} section={section} />}
        {ci === 0 && notice && <AccidentNotice text={accidentNotice(report)} />}
        <SectionChunkBody chunk={chunk} />
      </div>
      <DocFooter reference={report.report_reference} note="Accident history" />
    </DocPage>
  ))
}

/** The "Important" box on the accident page. */
function AccidentNotice({ text }: { text: string }) {
  return (
    <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-doc-border bg-doc-surface px-4 py-3">
      <Info size={16} className="mt-0.5 shrink-0 text-accent" />
      <p className="text-[12px] leading-relaxed text-doc-ink">
        <span className="font-semibold">Important:</span> {text}
      </p>
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════
// Exterior, Paint & Panel Alignment (paint map + scored issues)
// ════════════════════════════════════════════════════════════════════════
export function ReportExteriorPage({ report, index }: { report: InspectionReport; index: string }) {
  const checklist = report.checklist || {}
  const section = getTemplate(report.package_type).sections.find((s) => s.id === 'exterior')
  if (!section) return null

  const paintState = checklist[PAINT_SECTION_ID] || {}
  const paintMap: PaintMap = {}
  const paintRows: { label: string; condition: PaintCondition }[] = []
  for (const panel of PAINT_PANELS) {
    // Default-pass: an untouched panel is Original (matches computeCounts and the
    // exec-summary count), so a legacy/unseeded report shows "Panels 13/13" rather
    // than "0/13" sitting next to a "92/92 completed" summary. Seeded reports
    // already store all 13 as original, so this is a no-op for them.
    const c = paintState[panel.id]?.paint ?? 'original'
    paintMap[panel.id] = c
    paintRows.push({ label: panel.label, condition: c })
  }

  const { issues, passEvidence, passes } = splitItems(report, section)

  // Exterior is panel-driven: the 13 paint panels are the checked points, on top
  // of the scored exterior issues — so show panel stats, not the generic tally.
  const assessedPanels = paintRows.length
  const originalPanels = paintRows.filter((r) => r.condition === 'original').length
  const refinishedPanels = assessedPanels - originalPanels
  const exteriorTally = sectionCounts(checklist, 'exterior')
  const issuesFlagged = exteriorTally.minor + exteriorTally.major
  const exteriorScore = Math.max(
    0,
    // Pass the section id so deductions are tallied over current-template items
    // only (matching the Executive Summary card + SectionScoreHeader); without
    // it, orphaned legacy keys would make this pill disagree with the summary.
    sectionScore(checklist['exterior'] || {}, 'exterior') - paintDeductionsFor(checklist[PAINT_SECTION_ID]),
  )

  // Paginate the exterior issue blocks so a heavily-damaged car (now up to 4
  // detailed cards on every package + pass rows) can't overflow the single
  // fixed-height sheet and clip content. Page 1 keeps the score row, paint map and
  // paint list with the blocks that fit beside them; overflow flows onto full-width
  // "(continued)" pages like every other scored section. leadMm is deliberately
  // generous — it reserves the full-width paint map AND the narrower col-span-3
  // issue column — so blocks never clip (at worst an extra, lightly-filled page).
  const tallHeader = headerExtraMm(effectiveBrand(report))
  const exteriorBlocks = buildSectionBlocks({ issues, passEvidence, passes })
  const [firstChunk = [], ...contChunks] = paginateSectionBlocks(exteriorBlocks, {
    leadMm: 110,
    headerExtraMm: tallHeader,
    firstNarrow: true,
  })
  const firstCol = splitChunk(firstChunk)

  // The photo behind every panel that isn't Original goes on the continued page,
  // after any issues there: rows of three, on as many pages as they need.
  const contMm = SECTION_CONT_MM - tallHeader
  const contPages: { chunk: SectionBlock[]; paint: PaintPhoto[] }[] = contChunks.map((chunk) => ({ chunk, paint: [] }))
  let room = contChunks.length ? contMm - chunkMm(contChunks[contChunks.length - 1]) : 0
  const evidence = paintPhotos(checklist)
  for (let i = 0; i < evidence.length; i += PAINT_PER_ROW) {
    const row = evidence.slice(i, i + PAINT_PER_ROW)
    const mm = paintRowMm(row.map((p) => p.label))
    const last = contPages[contPages.length - 1]
    if (last && mm + (last.paint.length ? 0 : PAINT_HEADING_MM) <= room) last.paint.push(...row)
    else {
      contPages.push({ chunk: [], paint: row })
      room = contMm
    }
    if (contPages[contPages.length - 1].paint.length === row.length) room -= PAINT_HEADING_MM
    room -= mm
  }

  return (
    <>
    <DocPage>
      <DocHeader label="Exterior & Paint" />
      <div className="flex-1 px-12 pt-9 pb-14">
        <DocSectionTitle index={index}>{section.title}</DocSectionTitle>

        <div className="mb-5 flex items-stretch gap-3">
          <div
            className="flex flex-col justify-center rounded-xl px-5 py-3 text-white"
            style={{ backgroundColor: bandColor(exteriorScore) }}
          >
            <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-white/80">Section score</p>
            <p className="tnum text-[24px] font-extrabold leading-none">
              {exteriorScore}
              <span className="text-[13px] font-bold text-white/80">/100</span>
            </p>
          </div>
          <div className="flex flex-1 items-center gap-5 rounded-xl border border-doc-border bg-doc-surface px-5">
            <ScoreTally label="Panels" value={`${assessedPanels}/${PAINT_PANELS.length}`} />
            <ScoreTally label="Original" value={`${originalPanels}`} tone="pass" />
            <ScoreTally label="Re-finished" value={`${refinishedPanels}`} tone={refinishedPanels ? 'minor' : undefined} />
            <ScoreTally label="Issues" value={`${issuesFlagged}`} tone={issuesFlagged ? 'major' : undefined} />
          </div>
        </div>

        {/* Colour-coded exterior paint map (right side · top · left side) */}
        <div className="mb-5 rounded-xl border border-doc-border bg-doc-surface p-3.5">
          <ExteriorBodyMap paint={paintMap} />
          <div className="mt-3 border-t border-doc-border pt-2.5">
            <PaintLegend />
          </div>
        </div>

        <div className="grid grid-cols-5 gap-8">
          <div className="col-span-2">
            <MiniHeading>Paint Condition · all panels</MiniHeading>
            {paintRows.length > 0 ? (
              // A partner's taller header leaves less room: closer rows keep all 13 on the page.
              <div className={`grid grid-cols-1 rounded-xl border border-doc-border p-2.5 ${tallHeader ? '' : 'gap-y-0.5'}`}>
                {paintRows.map((r) => (
                  <div key={r.label} className={`flex items-center justify-between gap-2 px-1.5 ${tallHeader ? 'py-0.5' : 'py-1'}`}>
                    <span className="truncate text-[11px] font-medium text-doc-ink">{r.label}</span>
                    <span className="shrink-0 text-[10px] font-bold" style={{ color: PAINT_HEX[r.condition] }}>
                      {PAINT_SHORT[r.condition]}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-doc-border px-3.5 py-2.5 text-[11px] text-doc-muted">
                Paint recorded as original / not separately marked.
              </p>
            )}
          </div>

          <div className="col-span-3">
            <MiniHeading>Exterior Issues</MiniHeading>
            {firstCol.issues.length > 0 ? (
              <div className="space-y-3">
                {firstCol.issues.map((it, i) => (
                  <IssueCard key={i} title={it.title} state={it.state} />
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-doc-border px-3.5 py-2.5 text-[11px] text-doc-muted">
                {issues.length > 0 ? 'Shown on the next page.' : 'No scratches, dents, panel-alignment or chassis issues recorded.'}
              </p>
            )}
            {firstCol.evidence.length > 0 && (
              <div className="mt-3 space-y-3">
                {firstCol.evidence.map((it, i) => (
                  <PassEvidenceCard key={`pe-${i}`} title={it.title} state={it.state} />
                ))}
              </div>
            )}
            <div className="mt-3">
              <PassList rows={firstCol.passes} />
            </div>
          </div>
        </div>
      </div>
      <DocFooter reference={report.report_reference} note="Exterior & paint" />
    </DocPage>
    {contPages.map((page, ci) => (
      <DocPage key={ci}>
        <DocHeader label="Exterior & Paint" />
        <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
          <DocSectionTitle>{section.title} (continued)</DocSectionTitle>
          <SectionChunkBody chunk={page.chunk} />
          {page.paint.length > 0 && <PaintEvidence photos={page.paint} />}
        </div>
        <DocFooter reference={report.report_reference} note="Exterior & paint" />
      </DocPage>
    ))}
    </>
  )
}

/** The close-up or paint meter photo of each panel that isn't Original. */
function PaintEvidence({ photos }: { photos: PaintPhoto[] }) {
  return (
    <div>
      <MiniHeading className="mt-5">Paint Evidence</MiniHeading>
      <div className="grid grid-cols-3 gap-3">
        {photos.map(({ photo, condition, label }) => (
          <figure key={photo.id} className="avoid-break overflow-hidden rounded-xl border border-doc-border">
            <div className="relative aspect-[4/3] bg-doc-surface">
              <DocImg src={photo.url} alt={label} className={photo.fit === 'contain' ? 'object-contain' : 'object-cover'} />
            </div>
            <figcaption className="px-2.5 py-2">
              <p className="line-clamp-5 break-words text-[11px] font-bold leading-snug text-doc-ink">{label}</p>
              <p className="mt-0.5 text-[10px] font-bold" style={{ color: PAINT_HEX[condition] }}>
                {PAINT_LABEL[condition]}
              </p>
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════
// Tyres, Rims & Brakes (wheel diagram, brakes, then 4 tyre + 4 rim boxes)
// ════════════════════════════════════════════════════════════════════════
/** Bordered brake-item list (title + comment + status + photos). `narrow`: the column under the car diagram. */
function BrakesList({ items, narrow = false }: { items: { title: string; state: ChecklistItemState }[]; narrow?: boolean }) {
  return (
    <div className="rounded-xl border border-doc-border">
      {items.length > 0 ? (
        items.map((it, i) => {
          const comment = itemComment(it.state)
          return (
            <div key={i} className="avoid-break border-b border-doc-border px-3.5 py-2 last:border-0">
              <div className="flex items-center justify-between gap-2">
                <p className={`min-w-0 font-medium text-doc-ink ${narrow ? 'text-[11px]' : 'text-[12px]'}`}>{it.title}</p>
                <span className="shrink-0">
                  <DocStatusBadge status={itemStatus(it.state) as ChecklistStatus} />
                </span>
              </div>
              {comment && <p className="mt-0.5 break-words text-[11px] leading-snug text-doc-muted">{comment}</p>}
              <ItemPhotos photos={it.state.photos} alt={it.title} narrow={narrow} />
            </div>
          )
        })
      ) : (
        <p className="px-3.5 py-2.5 text-[11px] text-doc-muted">Brakes not separately graded.</p>
      )}
    </div>
  )
}

const CORNERS = [
  { id: 'fl', label: 'Front Left' },
  { id: 'fr', label: 'Front Right' },
  { id: 'rl', label: 'Rear Left' },
  { id: 'rr', label: 'Rear Right' },
] as const

// EVERY brake item in the template must be listed here — an id missing from
// this list is counted and scored but never rendered on any page (the Premium
// brake-disc-wear check was invisible in the customer document for this
// exact reason: photos required by validation, yet nowhere to print).
const BRAKE_IDS = ['brake-pads', 'brake-discs', 'brake-disc-wear', 'brake-vibration']

interface WheelBox {
  label: string
  status?: ChecklistStatus
  /** Make / Made / Tread, as printed. */
  specs: Partial<Record<'Make' | 'Made' | 'Tread', string>>
  photos: PhotoRef[]
  comment: string
  /** Captions the inspector typed on these photos. */
  captions: string
}

const SPEC_LINES = ['Make', 'Made', 'Tread'] as const
/** The text under a box's photo, for the page-fit estimate. */
const textOf = (b: WheelBox) => [b.comment, b.captions].filter(Boolean).join('\n')

function wheelBox(state: Record<string, ChecklistItemState>, itemId: string, label: string, tyre: boolean): WheelBox {
  const s = state[itemId]
  const own = s?.photos ?? []
  // A rim without its own photo shows the tyre's — captioned on the tyre's box, not twice.
  const photos = own.length ? own : borrowedPhotos(state, itemId)
  return {
    label,
    status: itemStatus(s),
    specs: tyre
      ? {
          Make: s?.tyreManufacturer?.trim() || undefined,
          Made: s?.tyreDate?.trim() ? decodeDot(s.tyreDate) : undefined,
          Tread: s?.tread?.trim() || undefined,
        }
      : {},
    photos,
    comment: itemComment(s),
    captions: own.map((p) => p.caption?.trim()).filter(Boolean).join(' · '),
  }
}

/** Two boxes side by side, line for line: the same spec lines, photo height and text row. */
function WheelPair({ pair, photoPx }: { pair: WheelBox[]; photoPx: number }) {
  const specs = SPEC_LINES.filter((k) => pair.some((b) => b.specs[k]))
  const rows = photoRows(pair)
  const areaPx = rows * photoPx + (rows - 1) * 4
  const said = pair.some((b) => b.comment)
  return (
    <>
      {pair.map((b) => (
        <div key={b.label} className="avoid-break rounded-xl border border-doc-border bg-doc-surface p-2.5">
          <div className="flex h-5 items-center justify-between gap-1">
            <p className="whitespace-nowrap text-[10px] font-bold uppercase tracking-[0.06em] text-doc-ink">{b.label}</p>
            {b.status ? <DocStatusBadge status={b.status} compact={isIssue(b.status)} /> : <span className="text-[11px] text-doc-muted">—</span>}
          </div>
          {specs.length > 0 && (
            <div className="mt-1 text-[10px] leading-[15px] text-doc-muted">
              {specs.map((k) => (
                <p key={k} className="truncate">
                  <span className="font-semibold text-doc-ink">{k}:</span> {b.specs[k] ?? '—'}
                </p>
              ))}
            </div>
          )}
          {rows > 0 && (
            <div className="mt-1.5" style={{ height: areaPx }}>
              {b.photos.length > 0 ? (
                <div className="flex h-full flex-col gap-1">
                  {Array.from({ length: Math.ceil(b.photos.length / WHEEL_PHOTOS_ACROSS) }, (_, r) => (
                    <div key={r} className="flex min-h-0 flex-1 gap-1">
                      {b.photos.slice(r * WHEEL_PHOTOS_ACROSS, (r + 1) * WHEEL_PHOTOS_ACROSS).map((p) => (
                        <div key={p.id} className="relative h-full min-w-0 flex-1 overflow-hidden rounded-lg">
                          <DocImg src={p.url} alt={p.caption || b.label} className={p.fit === 'contain' ? 'object-contain' : 'object-cover'} />
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-doc-border text-[10px] text-doc-muted">No photo</div>
              )}
            </div>
          )}
          {(said || b.captions) && (
            <div className="mt-1.5 break-words text-[10px] leading-[14px]">
              {b.comment ? (
                <p className="text-doc-ink">{b.comment}</p>
              ) : (
                said && !isIssue(b.status) && <p className="text-doc-muted">No damage noted.</p>
              )}
              {b.captions && <p className="text-doc-muted">{b.captions}</p>}
            </div>
          )}
        </div>
      ))}
    </>
  )
}

const WHEEL_PHOTOS_ACROSS = 3
const photoRows = (pair: WheelBox[]) => Math.max(...pair.map((b) => Math.ceil(b.photos.length / WHEEL_PHOTOS_ACROSS)))
const pairsOf = (boxes: WheelBox[]) => [boxes.slice(0, 2), boxes.slice(2, 4)]

/** "Tyres" or "Rims": four boxes, front pair then rear pair. */
function WheelBoxes({ title, boxes, photoPx, className }: { title: string; boxes: WheelBox[]; photoPx: number; className?: string }) {
  return (
    <div className={className}>
      <MiniHeading>{title}</MiniHeading>
      <div className="grid grid-cols-2 gap-2.5">
        {pairsOf(boxes).map((pair, i) => (
          <WheelPair key={i} pair={pair} photoPx={photoPx} />
        ))}
      </div>
    </div>
  )
}

export function ReportTyresBrakesPage({ report, index }: { report: InspectionReport; index: string }) {
  const section = getTemplate(report.package_type).sections.find((s) => s.id === 'tyres-brakes')
  if (!section) return null
  const state = report.checklist?.['tyres-brakes'] || {}
  const items = itemsOf(section, state)
  const extra = headerExtraMm(effectiveBrand(report))
  const firstMm = SECTION_FIRST_MM - extra

  const corners: CornerStatuses = {
    fl: itemStatus(state['tyre-fl']),
    fr: itemStatus(state['tyre-fr']),
    rl: itemStatus(state['tyre-rl']),
    rr: itemStatus(state['tyre-rr']),
  }
  const tyres = CORNERS.map((c) => wheelBox(state, `tyre-${c.id}`, c.label, true))
  const rims = CORNERS.map((c) => wheelBox(state, `rim-${c.id}`, c.label, false))
  const rowsOf = (boxes: WheelBox[]) =>
    pairsOf(boxes).map((pair) => ({
      specs: SPEC_LINES.filter((k) => pair.some((b) => b.specs[k])).length,
      texts: pair.map(textOf),
      photoRows: photoRows(pair),
    }))
  const { photoPx, rimsOnFirst } = planWheelBoxes(rowsOf(tyres), rowsOf(rims), firstMm + 8)

  // Brakes sit under the car diagram; what doesn't fit there goes to a continued
  // page, with any issue the inspector added to this section.
  const brakes = items.filter((it) => BRAKE_IDS.includes(it.id) && itemStatus(state[it.id])).map((it) => ({ title: it.title, state: state[it.id] }))
  let room = firstMm - WHEEL_DIAGRAM_MM
  let fit = 0
  while (fit < brakes.length && (room -= narrowBrakeMm(brakes[fit].title, brakes[fit].state)) >= 0) fit += 1
  const rest: SectionBlock[] = [
    ...brakes.slice(fit).map((b): SectionBlock => ({ kind: 'evidence', ...b })),
    ...items.filter((it) => isCustomItem(it.id)).map((it): SectionBlock => ({ kind: 'issue', title: it.title, state: state[it.id] })),
  ]
  const contChunks = rest.length
    ? paginateSectionBlocks(rest, { firstMm: SECTION_CONT_MM, leadMm: fit < brakes.length ? 10 : 0, headerExtraMm: extra })
    : []

  return (
    <>
      <DocPage>
        <DocHeader label="Tyres & Brakes" />
        <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
          <DocSectionTitle index={index}>Tyres, Rims &amp; Brakes</DocSectionTitle>
          <SectionScoreHeader report={report} section={section} />
          <div className="grid grid-cols-5 gap-6">
            <div className="col-span-2">
              <div className="flex justify-center">
                <WheelLayout corners={corners} size={176} />
              </div>
              <div className="mt-4">
                <DiagramLegend />
              </div>
              {(fit > 0 || brakes.length === 0) && (
                <>
                  <MiniHeading className="mt-5">Brakes</MiniHeading>
                  <BrakesList items={brakes.slice(0, fit)} narrow />
                </>
              )}
            </div>
            <div className="col-span-3">
              <WheelBoxes title="Tyres" boxes={tyres} photoPx={photoPx} />
              {rimsOnFirst && <WheelBoxes title="Rims" boxes={rims} photoPx={photoPx} className="mt-4" />}
            </div>
          </div>
        </div>
        <DocFooter reference={report.report_reference} note="Tyres & brakes" />
      </DocPage>
      {!rimsOnFirst && (
        <DocPage>
          <DocHeader label="Tyres & Brakes" />
          <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
            <DocSectionTitle>Tyres, Rims &amp; Brakes (continued)</DocSectionTitle>
            <WheelBoxes title="Rims" boxes={rims} photoPx={photoPx} />
          </div>
          <DocFooter reference={report.report_reference} note="Tyres & brakes" />
        </DocPage>
      )}
      {contChunks.map((chunk, ci) => {
        const { issues, evidence } = splitChunk(chunk)
        return (
          <DocPage key={ci}>
            <DocHeader label="Tyres & Brakes" />
            <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
              <DocSectionTitle>Tyres, Rims &amp; Brakes (continued)</DocSectionTitle>
              {evidence.length > 0 && (
                <div className="mb-4">
                  <MiniHeading>Brakes</MiniHeading>
                  <BrakesList items={evidence} />
                </div>
              )}
              <div className="space-y-3">
                {issues.map((it, i) => (
                  <IssueCard key={i} title={it.title} state={it.state} />
                ))}
              </div>
            </div>
            <DocFooter reference={report.report_reference} note="Tyres & brakes" />
          </DocPage>
        )
      })}
    </>
  )
}

// ════════════════════════════════════════════════════════════════════════
// Endoscopic Camera Evidence (Premium, if applicable)
// ════════════════════════════════════════════════════════════════════════
/** One endoscopic-evidence card (title + comment + photos). */
function EndoscopicCard({ title, state }: { title: string; state: ChecklistItemState }) {
  const status = itemStatus(state)
  return (
    <div className="avoid-break rounded-xl border border-doc-border bg-doc-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="font-bold text-doc-ink">{title}</p>
        {status && <DocStatusBadge status={status} />}
      </div>
      {itemComment(state) && <p className="mt-1 text-[12.5px] leading-relaxed text-doc-ink">{itemComment(state)}</p>}
      <ItemPhotos photos={state.photos} alt={title} />
    </div>
  )
}

export function ReportEndoscopicPage({ report, index }: { report: InspectionReport; index: string }) {
  const section = getTemplate(report.package_type).sections.find((s) => s.id === 'endoscopic')
  if (!section) return null
  const state = report.checklist?.['endoscopic'] || {}
  const graded = section.items.filter((it) => itemStatus(state[it.id]) || (state[it.id]?.photos?.length ?? 0) > 0)

  if (graded.length === 0) {
    return (
      <DocPage watermark>
        <DocHeader label="Endoscopic Evidence" />
        <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
          <DocSectionTitle index={index}>Endoscopic Camera Evidence</DocSectionTitle>
          <EmptySection label="Endoscopic inspection" />
        </div>
        <DocFooter reference={report.report_reference} note="Endoscopic evidence" />
      </DocPage>
    )
  }

  // No score header on this section, so the first page gets the full (continued) budget.
  const blocks: SectionBlock[] = graded.map((it) => ({
    kind: 'evidence',
    title: it.title,
    state: state[it.id] as ChecklistItemState,
  }))
  const chunks = paginateSectionBlocks(blocks, {
    firstMm: SECTION_CONT_MM,
    headerExtraMm: headerExtraMm(effectiveBrand(report)),
  })
  return chunks.map((chunk, ci) => (
    <DocPage key={ci}>
      <DocHeader label="Endoscopic Evidence" />
      <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
        <DocSectionTitle index={ci === 0 ? index : undefined}>
          Endoscopic Camera Evidence{ci > 0 ? ' (continued)' : ''}
        </DocSectionTitle>
        <div className="space-y-3">
          {splitChunk(chunk).evidence.map((it, i) => (
            <EndoscopicCard key={i} title={it.title} state={it.state} />
          ))}
        </div>
      </div>
      <DocFooter reference={report.report_reference} note="Endoscopic evidence" />
    </DocPage>
  ))
}

// ════════════════════════════════════════════════════════════════════════
// Photo Gallery — split into Exterior / Interior (extra photos only)
// ════════════════════════════════════════════════════════════════════════
export function ReportPhotoGalleryPage({
  report,
  index,
  title,
  photos,
}: {
  report: InspectionReport
  index: string
  title: string
  photos: PhotoRef[]
}) {
  if (photos.length === 0) {
    return (
      <DocPage watermark>
        <DocHeader label="Photo Gallery" />
        <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
          <DocSectionTitle index={index}>{title}</DocSectionTitle>
          <EmptySection label={title} />
        </div>
        <DocFooter reference={report.report_reference} note={title} />
      </DocPage>
    )
  }

  const chunks = paginatePhotos(photos, { headerExtraMm: headerExtraMm(effectiveBrand(report)) })
  return chunks.map((chunk, ci) => (
    <DocPage key={ci}>
      <DocHeader label="Photo Gallery" />
      <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
        <DocSectionTitle index={ci === 0 ? index : undefined}>
          {title}
          {ci > 0 ? ' (continued)' : ''}
        </DocSectionTitle>
        <div className="grid grid-cols-3 gap-3">
          {chunk.map((p) => (
            <figure key={p.id} className="avoid-break">
              <div className="relative aspect-[4/3] overflow-hidden rounded-lg border border-doc-border bg-doc-surface">
                <DocImg
                  src={p.url}
                  alt={p.caption || 'Photo'}
                  className={p.fit === 'contain' ? 'object-contain' : 'object-cover'}
                />
              </div>
              {p.caption && <figcaption className="mt-1.5 text-[10.5px] text-doc-muted">{p.caption}</figcaption>}
            </figure>
          ))}
        </div>
      </div>
      <DocFooter reference={report.report_reference} note={title} />
    </DocPage>
  ))
}

// ════════════════════════════════════════════════════════════════════════
// Final Recommendation & Inspector Summary
// ════════════════════════════════════════════════════════════════════════
export function ReportFinalNotesPage({
  report,
  template,
  index,
}: {
  report: InspectionReport
  template: ResolvedTemplate
  index: string
}) {
  const completed = report.completed_at ? format(new Date(report.completed_at), 'd MMMM yyyy') : null
  const score = overallScore(report.package_type, report.checklist || {})
  const rec = normalizeRecommendation(report.buyer_recommendation) ?? recommendationFromScore(score)
  const showRec = template.recommendationEnabled && Boolean(rec)

  const notes: { title: string; body: string }[] = []
  if (report.inspector_summary?.trim()) notes.push({ title: 'Inspector Summary', body: report.inspector_summary })
  if (report.price_negotiation_notes?.trim() && template.negotiationNotesEnabled)
    notes.push({ title: 'Price negotiation notes', body: report.price_negotiation_notes })

  const recBox = showRec && rec ? (
    <div className="mb-6 flex items-center gap-4 rounded-2xl border border-doc-border bg-doc-surface px-5 py-4">
      <div>
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-doc-muted">Buyer recommendation</p>
        <p className="mt-1 text-[15px] font-extrabold text-doc-ink">{RECOMMENDATION_LABEL[rec]}</p>
      </div>
      <div className="ml-auto flex items-center gap-3">
        {score != null && <span className="tnum text-[15px] font-extrabold text-doc-ink">{score}/100</span>}
        <RecommendationBadge recommendation={rec} />
      </div>
    </div>
  ) : null

  const issuedBox = (
    <div className="mt-auto rounded-2xl border border-doc-border bg-doc-surface px-5 py-4">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-doc-ink">
        <ShieldCheck size={16} className="text-pass" />
        {completed
          ? `Report issued on ${completed}.`
          : report.hide_branding
            ? 'Report prepared by your inspection team.'
            : `Report prepared by ${brandConfig(report).name}.`}
      </div>
      <p className="mt-1.5 text-[11px] text-doc-muted">
        Reference {report.report_reference} · {template.name} · {template.pointLabel}
      </p>
    </div>
  )

  // Notes are unbounded free text — paginate so a long summary flows onto
  // "(continued)" pages instead of clipping. The recommendation box is first-page
  // lead; the issued box packs as a trailing block (its own page only if needed).
  const pages = paginateNotes(notes, {
    firstMm: SECTION_CONT_MM - (showRec ? 34 : 0),
    contMm: SECTION_CONT_MM,
    issuedMm: 30,
    headerExtraMm: headerExtraMm(effectiveBrand(report)),
  })

  return pages.map((page, pi) => (
    <DocPage key={pi} watermark>
      <DocHeader label="Recommendation" />
      <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
        <DocSectionTitle index={pi === 0 ? index : undefined}>
          Final Recommendation &amp; Inspector Summary{pi > 0 ? ' (continued)' : ''}
        </DocSectionTitle>

        {pi === 0 && recBox}

        <div className="space-y-5">
          {page.runs.map((run, i) => (
            <Callout key={i} title={run.title}>
              {run.text}
            </Callout>
          ))}
          {pi === 0 && notes.length === 0 && (
            <p className="text-[13px] text-doc-muted">No additional notes recorded.</p>
          )}
        </div>

        {page.issued && issuedBox}
      </div>
      <DocFooter reference={report.report_reference} note="Recommendation" />
    </DocPage>
  ))
}

function Callout({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="avoid-break rounded-2xl border-l-[3px] border-accent bg-doc-surface px-5 py-4">
      {title && (
        <p className="mb-1.5 text-[9.5px] font-semibold uppercase tracking-[0.2em] text-doc-muted">{title}</p>
      )}
      <p className="whitespace-pre-line text-[12.5px] leading-relaxed text-doc-ink">{children}</p>
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════
// Legal Disclaimer (brief section 13)
// ════════════════════════════════════════════════════════════════════════
/**
 * The nine points of reports created before the new wording (lib/report-legal.ts).
 * This text names the company throughout, so in white-label mode every
 * reference swaps for a neutral "the inspection provider". `p` is the
 * mid-sentence form, `P` the sentence-start form (both are simply the brand
 * name when branded — template literals keep one canonical text, not two
 * drifting copies).
 */
function oldDisclaimerPoints(branded: boolean): { title: string; body: string }[] {
  const p = branded ? 'Crescent Car Check' : 'the inspection provider'
  const P = branded ? 'Crescent Car Check' : 'The inspection provider'
  return [
    {
      title: 'Scope of Inspection',
      body: `This report is based on a visual inspection of the vehicle at the time and location of inspection. ${P} may remove accessible plastic covers, undertrays, or inspection covers where safe, practical, and permitted. However, we do not dismantle mechanical components, open sealed parts, or carry out full workshop-level diagnosis unless expressly stated in the report.`,
    },
    {
      title: 'No Guarantee',
      body: `This report is not a warranty, guarantee, certification, valuation, or confirmation that the vehicle is free from faults. Some issues may be hidden, intermittent, inaccessible, or not visible during the inspection. ${P} is not responsible for faults that could not reasonably be detected during the inspection.`,
    },
    {
      title: 'Not an Official Test',
      body: 'This inspection is a private pre-purchase inspection for the customer’s information only. It is not an RTA test, registration test, insurance inspection, legal certification, or official roadworthiness approval.',
    },
    {
      title: 'Buyer Responsibility',
      body: `The final decision to buy, reject, or negotiate remains entirely with the customer. ${P} provides inspection findings and purchase-risk guidance only. Where serious issues are found, further workshop diagnosis is recommended before purchase.`,
    },
    {
      title: 'Seller Acknowledgment',
      body: `By allowing the inspection, the seller acknowledges that ${p} is acting for the customer/buyer, not the seller. Any disagreement about the vehicle’s condition, price, sale, or disclosure of defects is a matter between the buyer and seller.`,
    },
    {
      title: 'No Liability to Seller',
      body: `${P} has no contractual relationship with the seller unless agreed in writing. ${P} is not responsible for any loss of sale, price reduction, dispute, or claim arising between the buyer and seller as a result of the inspection findings.`,
    },
    {
      title: 'Photos and Evidence',
      body: 'Photos in the report are supporting evidence only and may not show every issue, angle, or component inspected. Absence of a photo does not mean an item was not checked.',
    },
    {
      title: 'Limitation of Liability',
      body: `To the maximum extent permitted by law, ${p} is not liable for indirect losses, buyer/seller disputes, loss of profit, loss of opportunity, hidden faults, intermittent faults, or issues not reasonably detectable at the time of inspection.`,
    },
    {
      title: 'Acceptance',
      body: 'By booking, permitting, or relying on this inspection, the relevant parties accept that the report is limited to the inspection carried out at the time and location of the vehicle inspection.',
    },
  ]
}

export function ReportDisclaimerPage({ report, index }: { report: InspectionReport; index: string }) {
  const branded = !report.hide_branding
  const current = hasNewLegalText(report)
  return (
    <DocPage watermark>
      <DocHeader label="Disclaimer" />
      <div className="flex flex-1 flex-col px-12 pt-9 pb-14">
        <DocSectionTitle index={index}>Legal Disclaimer</DocSectionTitle>

        <div className="rounded-2xl border border-doc-border bg-doc-surface p-6">
          <ol className={current ? 'space-y-[5px]' : 'space-y-3'}>
            {(current ? DISCLAIMER_POINTS : oldDisclaimerPoints(branded)).map((p, i) => (
              <li key={i} className={`avoid-break flex gap-3 text-[11.5px] text-doc-ink ${current ? 'leading-[1.5]' : 'leading-relaxed'}`}>
                <span className="tnum mt-0.5 shrink-0 text-[11px] font-bold text-accent">{String(i + 1).padStart(2, '0')}</span>
                <span>
                  <span className="font-bold text-doc-ink">{p.title}. </span>
                  <span className="text-doc-muted">{p.body}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>

        <div className="mt-auto border-t border-doc-border pt-5">
          <p className="text-[11.5px] leading-relaxed text-doc-muted">
            {current && branded ? TERMS_LINE : 'By relying on this report, the recipient acknowledges and accepts the terms of this disclaimer.'}
          </p>
          <p className="mt-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-doc-muted">
            {branded ? 'Crescent Car Reports · by Crescent Car Check' : 'Vehicle Inspection Report'} ·{' '}
            {report.report_reference}
          </p>
        </div>
      </div>
    </DocPage>
  )
}
