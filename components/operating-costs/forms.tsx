'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { MoreHorizontal, Plus, Repeat, Receipt } from 'lucide-react'
import { addOperatingCost, deleteOperatingCost, saveFuelCardSpend, stopRecurringCost, updateOperatingCost } from '@/app/(app)/operating-costs/actions'
import { BTN_PRIMARY, BTN_SECONDARY, BTN_TEAL } from '@/components/business/PageHeader'
import { BusinessDialog, DialogLabel } from '@/components/business/Dialog'
import { DatePicker } from '@/components/ui/DatePicker'
import { Select } from '@/components/ui/Select'
import { useDeferredDelete, useHideAncestor } from '@/components/ui/UndoToast'
import { aed } from '@/components/marketing/ui'
import { MANUAL_CATEGORIES, type CostCategory, type OperatingCost, type Recurrence } from './categories'
import { cn } from '@/lib/utils'

const OFFLINE = 'Could not reach the server. Check your connection and try again.'
const ADD_FORM_ID = 'add-cost'
/** Each category with its chart colour — the dot its chip shows in the ledger. */
const CATEGORY_OPTIONS = MANUAL_CATEGORIES.map((c) => ({ value: c.key, label: c.label, dot: c.color }))

/** Header "Add cost": scrolls to the quick-add row and focuses it. */
export function AddCostButton() {
  return (
    <button
      type="button"
      className={BTN_PRIMARY}
      onClick={() => {
        const form = document.getElementById(ADD_FORM_ID)
        form?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        form?.querySelector<HTMLElement>('select, input')?.focus({ preventScroll: true })
      }}
    >
      <Plus size={16} strokeWidth={2.5} /> Add cost
    </button>
  )
}

/** One-line quick add: date, category, description, One-off or Monthly, amount. */
export function QuickAddCost({ defaultDate, max }: { defaultDate: string; max: string }) {
  const router = useRouter()
  const [date, setDate] = useState(defaultDate)
  const [category, setCategory] = useState<CostCategory | ''>('')
  const [description, setDescription] = useState('')
  const [recurrence, setRecurrence] = useState<Recurrence>('one_off')
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  return (
    <form
      id={ADD_FORM_ID}
      className="scroll-mt-24 rounded-xl bg-subtle p-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        setError(null)
        if (!category) return setError('Pick a category.')
        start(async () => {
          const r = await addOperatingCost({
            date,
            category,
            description,
            recurrence,
            amount: Number(amount),
          }).catch(() => ({ ok: false, error: OFFLINE }))
          if (!r.ok) return setError(r.error ?? 'Could not save.')
          setDescription('')
          setAmount('')
          // Back to the default: a monthly cost mustn't make the next one-off monthly too.
          setRecurrence('one_off')
          router.refresh()
        })
      }}
    >
      <div className="grid grid-cols-2 gap-1.5 md:flex md:flex-wrap md:items-center xl:flex-nowrap">
        {/* The app's own date picker and dropdown (not the browser's), like every other form. */}
        <DatePicker value={date} onChange={setDate} max={max} label="Date" className="col-span-2 md:w-[172px] md:shrink-0" buttonClassName="h-[38px]" />
        <Select
          value={category}
          onChange={setCategory}
          options={CATEGORY_OPTIONS}
          placeholder="Category"
          label="Category"
          className="col-span-2 md:w-[170px] md:shrink-0"
          buttonClassName="h-[38px]"
        />
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Description"
          aria-label="Description"
          maxLength={140}
          required
          className="input-base col-span-2 h-[38px] min-h-0 py-0 text-[13px] md:min-w-[200px] md:flex-1"
        />
        {/* Phones: its own full-width row (two equal halves) so it can't run under the amount. */}
        <RecurrencePicker value={recurrence} onChange={setRecurrence} className="col-span-2 h-[38px] md:w-auto" />
        <span className="flex h-[38px] items-center gap-2 rounded-input border border-border bg-card px-3 focus-within:border-chart-1 md:w-[130px]">
          <span className="text-[13px] font-semibold text-text-secondary">AED</span>
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
            inputMode="decimal"
            placeholder="0.00"
            aria-label="Amount in AED"
            required
            className="w-full min-w-0 self-stretch bg-transparent text-[13px] font-medium text-text-primary outline-none placeholder:text-text-muted"
          />
        </span>
        <button type="submit" disabled={pending} className={cn(BTN_TEAL, 'h-[38px] shrink-0 whitespace-nowrap py-0')}>
          {pending ? 'Saving…' : 'Add cost'}
        </button>
      </div>
      {error && <p className="px-2 pb-1 pt-2 text-[12.5px] font-medium text-fail">{error}</p>}
      {recurrence === 'monthly' && !error && (
        <p className="px-2 pb-1 pt-2 text-[12px] text-text-secondary">Counts once every month from this date until you stop it.</p>
      )}
    </form>
  )
}

/**
 * Row "···" menu: Edit, then for a monthly cost "Stop after <month>" (earlier
 * months keep counting), and Delete. A one-off cost goes at once with a 6 s
 * Undo; a monthly cost — gone from every month — still asks first, then Undo.
 */
export function CostRowActions({ cost, stopMonth, stopLabel, max }: { cost: OperatingCost; stopMonth: string | null; stopLabel: string | null; max: string }) {
  const { id, description } = cost
  const monthly = cost.recurrence === 'monthly'
  const router = useRouter()
  const [mode, setMode] = useState<'idle' | 'menu' | 'confirm' | 'edit'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const closeEdit = useCallback(() => setMode('idle'), [])
  const del = useDeferredDelete()
  // The row is server-rendered; this cell hides it while the delete can still be undone.
  const anchor = useRef<HTMLElement | null>(null)
  useHideAncestor(anchor, del.isHidden(id))

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError(null)
      const r = await fn().catch(() => ({ ok: false, error: OFFLINE }))
      if (!r.ok) return setError(r.error ?? 'Could not save.')
      setMode('idle')
      router.refresh()
    })
  const remove = () => {
    setMode('idle')
    setError(null)
    del.remove(id, { label: description, commit: () => deleteOperatingCost(id), onDone: () => router.refresh() })
  }

  const body =
    mode === 'idle' || mode === 'edit' ? (
      <>
        <button
          ref={(el) => {
            anchor.current = el
          }}
          type="button"
          onClick={() => setMode('menu')}
          aria-label={`Actions for ${description}`}
          // 36px to tap; the negative margin keeps the row as tall as the old 24px icon button.
          className="-m-1.5 inline-flex h-9 w-9 items-center justify-center rounded-md text-text-muted hover:bg-subtle hover:text-text-primary"
        >
          <MoreHorizontal size={16} />
        </button>
        {mode === 'edit' && <EditCostDialog cost={cost} max={max} onClose={closeEdit} />}
      </>
    ) : (
      <span
        ref={(el) => {
          anchor.current = el
        }}
        className="inline-flex flex-wrap items-center justify-end gap-x-2.5 gap-y-1 text-xs font-semibold"
        title={error ?? undefined}
      >
        {mode === 'menu' ? (
          <>
            <button type="button" disabled={pending} onClick={() => setMode('edit')} className="-my-2.5 inline-flex min-h-9 items-center text-chart-1">
              Edit
            </button>
            {monthly && stopMonth && (
              <button type="button" disabled={pending} onClick={() => run(() => stopRecurringCost(id, stopMonth))} className="-my-2.5 inline-flex min-h-9 items-center whitespace-nowrap text-chart-1">
                Stop after {stopLabel}
              </button>
            )}
            <button type="button" disabled={pending} onClick={() => (monthly ? setMode('confirm') : remove())} className="-my-2.5 inline-flex min-h-9 items-center text-fail">
              {monthly ? 'Delete…' : 'Delete'}
            </button>
          </>
        ) : (
          <button type="button" disabled={pending} onClick={remove} className="-my-2.5 inline-flex min-h-9 items-center whitespace-nowrap text-fail">
            Delete every month
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setMode('idle')
            setError(null)
          }}
          className="-my-2.5 inline-flex min-h-9 items-center text-text-secondary"
        >
          Keep
        </button>
        {error && <span className="basis-full text-right text-[11px] font-medium text-fail">{error}</span>}
      </span>
    )

  return (
    <>
      {body}
      {del.toast}
    </>
  )
}

/** Edit one cost line: the same fields as the quick add. */
function EditCostDialog({ cost, max, onClose }: { cost: OperatingCost; max: string; onClose: () => void }) {
  const router = useRouter()
  const [date, setDate] = useState(cost.cost_date)
  const [category, setCategory] = useState<CostCategory>(cost.category)
  const [description, setDescription] = useState(cost.description)
  const [recurrence, setRecurrence] = useState<Recurrence>(cost.recurrence)
  const [amount, setAmount] = useState(String(cost.amount_aed))
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const monthly = recurrence === 'monthly'

  const save = () =>
    start(async () => {
      setError(null)
      const r = await updateOperatingCost(cost.id, { date, category, description, recurrence, amount: Number(amount) }).catch(() => ({ ok: false, error: OFFLINE }))
      if (!r.ok) return setError(r.error ?? 'Could not save.')
      onClose()
      router.refresh()
    })

  return (
    <BusinessDialog
      title="Edit cost"
      sub={cost.created_by_name ? `Added by ${cost.created_by_name}` : undefined}
      onClose={onClose}
      busy={pending}
      footer={
        <div className="space-y-3">
          {error && (
            <p role="alert" className="text-[13px] font-medium text-fail">
              {error}
            </p>
          )}
          <div className="flex gap-2.5 sm:justify-end">
            <button type="button" disabled={pending} onClick={onClose} className={cn(BTN_SECONDARY, 'flex-1 justify-center sm:flex-none')}>
              Cancel
            </button>
            <button type="button" disabled={pending} onClick={save} className={cn(BTN_TEAL, 'flex-[2] sm:flex-none')}>
              {pending ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>
      }
    >
      <form
        // Tall enough for the date calendar to open without scrolling the sheet.
        className="min-h-[370px] space-y-4 text-left"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <div className="grid grid-cols-1 gap-4 xs:grid-cols-2">
          <div>
            <DialogLabel>{monthly ? 'First charged on' : 'Date'}</DialogLabel>
            <DatePicker value={date} onChange={setDate} max={max} label={monthly ? 'First charged on' : 'Date'} />
          </div>
          <div>
            <DialogLabel>Category</DialogLabel>
            <Select value={category} onChange={setCategory} options={CATEGORY_OPTIONS} label="Category" buttonClassName="text-[14px]" />
          </div>
        </div>
        <div>
          <DialogLabel htmlFor="edit-cost-description">Description</DialogLabel>
          <input
            id="edit-cost-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={140}
            className="input-base h-[42px] min-h-0 py-0 text-[14px]"
          />
        </div>
        {/* One column: the One-off / Monthly choice needs the full sheet width on a phone. */}
        <div className="grid grid-cols-1 gap-4">
          <div>
            <DialogLabel>Repeats</DialogLabel>
            <RecurrencePicker value={recurrence} onChange={setRecurrence} className="h-[42px]" />
          </div>
          <div>
            <DialogLabel htmlFor="edit-cost-amount">{monthly ? 'Amount per month' : 'Amount'}</DialogLabel>
            <span className="flex h-[42px] items-center gap-2 rounded-input border border-border bg-card px-3 focus-within:border-chart-1">
              <span className="text-[13px] font-semibold text-text-secondary">AED</span>
              <input
                id="edit-cost-amount"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
                inputMode="decimal"
                className="w-full min-w-0 self-stretch bg-transparent text-[14px] font-medium text-text-primary outline-none tabular-nums"
              />
            </span>
          </div>
        </div>
        {cost.recurrence === 'monthly' && (
          <p className="rounded-xl bg-subtle px-3.5 py-2.5 text-[12.5px] leading-snug text-text-secondary">
            Changes apply to every month this cost has been charged. For a new price from now on, use “Stop after” and add a new cost instead.
          </p>
        )}
        {/* Lets Enter submit from the text fields. */}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </BusinessDialog>
  )
}

// ── Alaan live preview (v456 v456PreviewAlaanMonthly) ────────────────────────
// While the CEO types an Alaan figure, that inspector's "To recover" and the
// section's totals follow it at once — before it's saved (saving stays on blur /
// Enter). Month view only, where Alaan is editable: recovery = max(0, Alaan −
// that month's allowance), the same rule as lib/operating-costs.ts.

/** inspectorId → the figure being typed (null = cleared); absent = use the saved figure. */
type Drafts = Record<string, number | null>
const AlaanDrafts = createContext<{ drafts: Drafts; setDraft: (id: string, v: number | null | undefined) => void } | null>(null)

export function AlaanPreview({ children }: { children: React.ReactNode }) {
  const [drafts, setDrafts] = useState<Drafts>({})
  const setDraft = useCallback(
    (id: string, v: number | null | undefined) =>
      setDrafts((d) => {
        if (v === undefined) {
          if (!(id in d)) return d
          const next = { ...d }
          delete next[id]
          return next
        }
        return d[id] === v ? d : { ...d, [id]: v }
      }),
    [],
  )
  return <AlaanDrafts.Provider value={{ drafts, setDraft }}>{children}</AlaanDrafts.Provider>
}

const round2 = (v: number) => Math.round(v * 100) / 100
/** One inspector's Alaan + recovery: the typed draft when there is one, else the saved figures. */
function liveRow(drafts: Drafts | undefined, r: AlaanRow): { alaan: number | null; toRecover: number | null } {
  if (!drafts || !(r.id in drafts)) return { alaan: r.alaan, toRecover: r.toRecover }
  const v = drafts[r.id]
  return { alaan: v, toRecover: v === null ? null : round2(Math.max(0, v - r.allowance)) }
}

export interface AlaanRow {
  id: string
  alaan: number | null
  toRecover: number | null
  /** The month's fuel allowance (work km × cost per km). */
  allowance: number
}

/** What the company keeps paying: the Alaan spend less what's recovered (= the part within the allowance). */
const bearsOf = (r: { alaan: number | null; toRecover: number | null }) => (r.alaan === null ? null : round2(r.alaan - (r.toRecover ?? 0)))

/**
 * One inspector's "To recover" or "Company bears", following the typed Alaan
 * figure. No Alaan entered → "–": nothing to judge yet (not "within allowance").
 */
export function AlaanFigure({ row, field, className }: { row: AlaanRow; field: 'recover' | 'bears'; className?: string }) {
  const ctx = useContext(AlaanDrafts)
  const live = liveRow(ctx?.drafts, row)
  const v = field === 'recover' ? live.toRecover : bearsOf(live)
  if (v === null) return <span className={cn('text-text-muted', className)} title="Enter the Alaan fuel spend first">{aed(null)}</span>
  return <span className={cn('tabular-nums', field === 'recover' && v > 0 ? 'text-fail' : 'text-text-primary', className)}>{aed(v)}</span>
}

/** The section's Alaan, recovery or company-bears total, following every typed figure. */
export function AlaanTotal({ rows, field, className }: { rows: AlaanRow[]; field: 'alaan' | 'recover' | 'bears'; className?: string }) {
  const ctx = useContext(AlaanDrafts)
  const live = rows.map((r) => liveRow(ctx?.drafts, r))
  const pick = (r: { alaan: number | null; toRecover: number | null }) => (field === 'alaan' ? r.alaan : field === 'recover' ? r.toRecover : bearsOf(r))
  const total = round2(live.reduce((a, r) => a + (pick(r) ?? 0), 0))
  const none = live.every((r) => r.alaan === null)
  const unsaved = !!ctx && rows.some((r) => r.id in ctx.drafts && ctx.drafts[r.id] !== r.alaan)
  return (
    <span className={cn('tabular-nums', field === 'recover' && total > 0 ? 'text-fail' : 'text-text-primary', className)} title={unsaved ? 'Includes figures not saved yet' : undefined}>
      {/* Nothing entered yet: a dash, not a misleading AED 0. */}
      {none ? aed(null) : aed(total)}
    </span>
  )
}

/**
 * Inline Alaan petrol input for one inspector and month. Saves on blur or
 * Enter; a failed save keeps the typed value and flags it so it can be retried.
 * Inside an AlaanPreview, every keystroke updates that inspector's "To recover"
 * and the section totals before the save.
 */
export function AlaanInput({ inspectorId, month, initial, name, className }: { inspectorId: string; month: string; initial: number | null; name: string; className?: string }) {
  const router = useRouter()
  const [value, setValue] = useState(initial === null ? '' : String(initial))
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [, start] = useTransition()
  const setDraft = useContext(AlaanDrafts)?.setDraft
  // Remounted with the saved figure after a refresh (keyed on it): the draft goes with the old input.
  useEffect(() => () => setDraft?.(inspectorId, undefined), [setDraft, inspectorId])

  const save = () => {
    const next = value.trim() === '' ? null : Number(value)
    if (next !== null && !Number.isFinite(next)) return setState('error')
    if (next === initial && state !== 'error') return
    setState('saving')
    start(async () => {
      const r = await saveFuelCardSpend(inspectorId, month, next).catch(() => ({
        ok: false,
      }))
      if (!r.ok) return setState('error')
      setState('saved')
      router.refresh()
    })
  }

  return (
    <span className={cn('inline-flex w-[110px] flex-col items-start gap-1', className)}>
      <span
        className={cn(
          'flex h-9 w-full items-center gap-1.5 rounded-input border bg-card px-2.5 transition-colors focus-within:border-chart-1',
          state === 'error' ? 'border-fail' : 'border-border-hover',
        )}
      >
        <span className="text-[11.5px] font-semibold text-text-secondary">AED</span>
        <input
          value={value}
          onChange={(e) => {
            const v = e.target.value.replace(/[^\d.]/g, '')
            setValue(v)
            if (state !== 'error') setState('idle')
            // Live preview: a half-typed "12." still previews as 12; junk keeps the last figure.
            const n = v.trim() === '' ? null : Number(v)
            if (n === null || Number.isFinite(n)) setDraft?.(inspectorId, n)
          }}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              save()
            }
          }}
          inputMode="decimal"
          placeholder="–"
          aria-label={`Alaan fuel spend for ${name}`}
          className="h-full w-full min-w-0 bg-transparent text-[13px] font-semibold text-text-primary outline-none tabular-nums placeholder:text-text-muted"
        />
        {state === 'saving' && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-chart-2" aria-hidden />}
        {state === 'saved' && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-chart-positive" aria-hidden />}
      </span>
      {/* Visible on phones too (a tooltip isn't). */}
      {state === 'error' && (
        <span role="alert" className="text-[11px] font-medium text-fail">
          Not saved — press Enter to retry
        </span>
      )}
    </span>
  )
}

/**
 * One-off or Monthly — two separate buttons, each with a radio dot and an icon, so
 * "Monthly" reads as a choice you can pick (a plain segmented bar made it look like a label).
 */
function RecurrencePicker({ value, onChange, className }: { value: Recurrence; onChange: (v: Recurrence) => void; className?: string }) {
  const options = [
    { value: 'one_off' as const, label: 'One-off', title: 'Counts once, in this month', Icon: Receipt },
    { value: 'monthly' as const, label: 'Monthly', title: 'Repeats every month until you stop it', Icon: Repeat },
  ]
  return (
    <div role="radiogroup" aria-label="Repeats" className={cn('grid grid-cols-2 gap-1.5', className)}>
      {options.map(({ value: v, label, title, Icon }) => {
        const on = value === v
        return (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={on}
            title={title}
            onClick={() => onChange(v)}
            className={cn(
              'flex h-full min-w-0 items-center justify-center gap-2 whitespace-nowrap rounded-input border px-3 text-[13px] font-semibold transition-colors',
              on ? 'border-chart-1 bg-chart-1/10 text-text-primary' : 'border-border bg-card text-text-secondary hover:border-text-muted hover:text-text-primary',
            )}
          >
            <span aria-hidden className={cn('flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border-[1.5px]', on ? 'border-chart-1' : 'border-text-muted')}>
              {on && <span className="h-1.5 w-1.5 rounded-full bg-chart-1" />}
            </span>
            <Icon size={14} aria-hidden className={on ? 'text-chart-1' : 'text-text-muted'} />
            {label}
          </button>
        )
      })}
    </div>
  )
}
