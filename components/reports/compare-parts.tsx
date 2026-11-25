import { cn } from '@/lib/utils'
import type { Answer, CompareItem, Tone } from '@/lib/training'

/** Server-safe pieces shared by the Compare page and its item list (client). */

const flagged = (a: Answer | null) => !!a && (a.tone === 'minor' || a.tone === 'major')
export const photos = (a: Answer | null) => a?.photos?.length ?? 0

/**
 * An item both reports flag whose photo or note is on one report only — the
 * evidence the other side left out (a missed / extra finding is already its
 * own difference). Null when both carry the same kind of evidence. In the
 * comparison the customer report is `ref`, the trainee's `other`.
 */
export function evidenceGap(i: CompareItem): string | null {
  if (!flagged(i.ref) || !flagged(i.other)) return null
  if (!i.ref || !i.other) return null
  const pc = photos(i.ref) > 0
  const pt = photos(i.other) > 0
  if (pc !== pt) return pc ? 'Photo on customer report only' : 'Photo on trainee report only'
  const nc = !!i.ref.note.trim()
  const nt = !!i.other.note.trim()
  if (nc !== nt) return nc ? 'Note on customer report only' : 'Note on trainee report only'
  return null
}

/** 0.924 → "92.4%", 1 → "100%". */
export const pctText = (v: number | null) => {
  if (v === null) return '–'
  const n = Math.round(v * 1000) / 10
  return `${n % 1 ? n.toFixed(1) : n}%`
}

const TONE_PILL: Record<Tone, string> = {
  pass: 'bg-pass-muted text-pass',
  minor: 'bg-attention-muted text-attention',
  major: 'bg-fail-muted text-fail',
  na: 'bg-na-muted text-na',
}

/** One report's answer: "Minor", "Re-Painted", or "Not in package". */
export function AnswerPill({ answer }: { answer: Answer | null }) {
  if (!answer) return <span className="text-[12px] text-text-muted">Not in package</span>
  return <span className={cn('inline-flex whitespace-nowrap rounded-tag px-2 py-[3px] text-[12px] font-semibold', TONE_PILL[answer.tone])}>{answer.label}</span>
}
