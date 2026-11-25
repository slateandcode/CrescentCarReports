'use client'

import { useState } from 'react'
import { Camera } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Answer, CompareItem, CompareSection, Verdict } from '@/lib/training'
import { AnswerPill, evidenceGap, photos } from './compare-parts'

/**
 * The item-by-item half of Reports ▸ ↔ Compare (client mockup v591, read-only):
 * every section of the trainee's report beside the customer report, the rows
 * where they disagree tinted and labelled. Desktop: Item | Trainee | Customer.
 * Phone: one side at a time (a Trainee / Customer switch per section), with the
 * other side's answer spelled out on every row that differs.
 * In the comparison the customer report is the reference (`ref`), the trainee's
 * the other side (`other`).
 */

/** What a difference means for the trainee, the customer report being the reference. */
const VERDICT: Record<Exclude<Verdict, 'match'>, { label: string; chip: string; row: string }> = {
  missed: { label: 'Trainee missed', chip: 'bg-fail-muted text-fail', row: 'bg-fail/[0.06]' },
  over: { label: 'Trainee extra', chip: 'bg-attention-muted text-attention', row: 'bg-attention/[0.07]' },
  different: { label: 'Different grade', chip: 'bg-chart-7/15 text-chart-7', row: 'bg-chart-7/[0.07]' },
  'one-sided': { label: 'One package only', chip: 'bg-subtle text-text-muted', row: '' },
}

type Side = 'trainee' | 'customer'

export function CompareView({ sections }: { sections: CompareSection[] }) {
  const [onlyDiffs, setOnlyDiffs] = useState(false)
  const differs = (i: CompareItem) => i.verdict !== 'match' || !!evidenceGap(i)
  const shown = sections.map((s) => ({ ...s, items: onlyDiffs ? s.items.filter(differs) : s.items })).filter((s) => s.items.length)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-text-primary">Section by section</h2>
        <Segmented
          label="Items to show"
          value={onlyDiffs ? 'diffs' : 'all'}
          onChange={(v) => setOnlyDiffs(v === 'diffs')}
          options={[
            { value: 'all', label: 'All items' },
            { value: 'diffs', label: 'Differences only' },
          ]}
        />
      </div>
      {shown.length === 0 ? (
        <p className="rounded-card-lg border border-dashed border-border px-4 py-10 text-center text-sm text-text-secondary">
          No differences — the two reports agree on every item.
        </p>
      ) : (
        shown.map((s) => <SectionCard key={s.id} section={s} total={sections.find((x) => x.id === s.id)!} />)
      )}
    </div>
  )
}

function SectionCard({ section, total }: { section: CompareSection; total: CompareSection }) {
  const [side, setSide] = useState<Side>('trainee')
  const allAgree = total.compared > 0 && total.matched === total.compared
  return (
    <section className="overflow-hidden rounded-card-lg border border-border bg-card">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border bg-subtle/50 px-4 py-2.5 sm:px-5">
        <div className="flex min-w-0 items-baseline gap-2">
          <h3 className="text-[14.5px] font-semibold text-text-primary">{section.title}</h3>
          <span className={cn('whitespace-nowrap text-[12.5px] tabular-nums', allAgree ? 'text-text-muted' : 'font-semibold text-text-secondary')}>
            {total.matched} of {total.compared} agree
          </span>
        </div>
        {/* Phone: one report at a time. */}
        <Segmented
          className="md:hidden"
          label={`${section.title}: report to show`}
          value={side}
          onChange={(v) => setSide(v as Side)}
          options={[
            { value: 'trainee', label: 'Trainee' },
            { value: 'customer', label: 'Customer' },
          ]}
        />
      </header>
      {/* Desktop column names. */}
      <div aria-hidden className="hidden grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1fr)] gap-x-5 border-b border-border px-5 py-1.5 text-[12px] font-semibold text-text-muted md:grid">
        <span>Item</span>
        <span>Trainee</span>
        <span>Customer report</span>
      </div>
      <ul className="divide-y divide-border">
        {section.items.map((i) => (
          <Row key={i.key} item={i} side={side} />
        ))}
      </ul>
    </section>
  )
}

function Row({ item, side }: { item: CompareItem; side: Side }) {
  const v = item.verdict === 'match' ? null : VERDICT[item.verdict]
  const gap = evidenceGap(item)
  // Phone: the side picked for the section, and on a difference the other side's answer.
  const mine = side === 'trainee' ? item.other : item.ref
  const theirs = side === 'trainee' ? item.ref : item.other
  return (
    <li className={cn('px-4 py-2.5 sm:px-5 md:grid md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1fr)] md:items-start md:gap-x-5', v?.row)}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-[13.5px] font-medium leading-snug text-text-primary">{item.title}</span>
        {v && <span className={cn('whitespace-nowrap rounded-full px-2 py-[2px] text-[11.5px] font-semibold', v.chip)}>{v.label}</span>}
        {gap && <span className="whitespace-nowrap rounded-full bg-subtle px-2 py-[2px] text-[11.5px] font-semibold text-text-secondary">{gap}</span>}
      </div>
      {/* Phone */}
      <div className="mt-1.5 space-y-1 md:hidden">
        <AnswerCell answer={mine} />
        {v && item.verdict !== 'one-sided' && (
          <p className="text-[12.5px] text-text-secondary">
            {side === 'trainee' ? 'Customer report' : 'Trainee'}: <span className="font-semibold text-text-primary">{theirs?.label ?? 'Not in package'}</span>
          </p>
        )}
      </div>
      {/* Desktop */}
      <div className="hidden md:block">
        <AnswerCell answer={item.other} />
      </div>
      <div className="hidden md:block">
        <AnswerCell answer={item.ref} />
      </div>
    </li>
  )
}

function AnswerCell({ answer }: { answer: Answer | null }) {
  const n = photos(answer)
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <AnswerPill answer={answer} />
        {n > 0 && (
          <span className="inline-flex items-center gap-1 text-[12px] tabular-nums text-text-secondary" title={`${n} photo${n === 1 ? '' : 's'}`}>
            <Camera size={13} aria-hidden />
            {n}
            <span className="sr-only"> photo{n === 1 ? '' : 's'}</span>
          </span>
        )}
      </div>
      {answer?.note && <p className="break-words text-[12.5px] leading-snug text-text-secondary">{answer.note}</p>}
    </div>
  )
}

/** A two-way switch (radio group) in the app's tab style. */
function Segmented({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
  label: string
  className?: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('inline-flex rounded-input border border-border bg-subtle p-0.5', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'min-h-9 rounded-[8px] px-3 text-[13px] font-semibold transition-colors',
            value === o.value ? 'bg-card text-text-primary shadow-sm' : 'text-text-secondary hover:text-text-primary',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
