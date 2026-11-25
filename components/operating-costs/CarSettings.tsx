'use client'

import { useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Pencil, X } from 'lucide-react'
import { saveInspectorCar } from '@/app/(app)/operating-costs/actions'
import { BTN_SECONDARY, BTN_TEAL } from '@/components/business/PageHeader'
import { FUEL_GRADES, gradeLabel, isFuelGrade, type FuelGrade, type InspectorCar } from './categories'
import { cn } from '@/lib/utils'

export interface CarInspector {
  id: string
  name: string
  car: InspectorCar | null
}

const Label = ({ children }: { children: React.ReactNode }) => (
  <span className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">{children}</span>
)

const str = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))

/**
 * "Car settings": car label, the fuel it takes and its real-world average (km
 * per litre, 051) — the rate is then that month's pump price ÷ the average, so
 * it follows the price month by month. The full-tank cost and range stay as the
 * fallback (no average, or no price typed yet): cost per km = tank ÷ range. `variant="pencil"` is the ✎ on an
 * inspector's row (that inspector only); `variant="button"` is the card-header
 * button with an inspector picker.
 */
export function CarSettings({
  inspectors,
  inspectorId,
  variant,
  month,
  prices,
}: {
  inspectors: CarInspector[]
  inspectorId?: string
  variant: 'button' | 'pencil'
  /** YYYY-MM on screen: the save is refused while that month is finalized. */
  month?: string
  /** The month's pump prices, for the rate preview (absent: the preview says so). */
  prices?: { grade: FuelGrade; aed: number | null }[]
}) {
  const router = useRouter()
  const ref = useRef<HTMLDialogElement>(null)
  const [id, setId] = useState(inspectorId ?? inspectors[0]?.id ?? '')
  const [label, setLabel] = useState('')
  const [tank, setTank] = useState('')
  const [range, setRange] = useState('')
  const [kmpl, setKmpl] = useState('')
  const [grade, setGrade] = useState<FuelGrade>('special95')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const load = (next: string) => {
    const car = inspectors.find((i) => i.id === next)?.car ?? null
    setId(next)
    setLabel(car?.car_label ?? '')
    setTank(str(car?.tank_cost_aed))
    setRange(str(car?.range_km))
    setKmpl(str(car?.km_per_litre))
    setGrade(car?.fuel_grade ?? 'special95')
    setError(null)
  }

  const open = () => {
    load(inspectorId ?? (id || inspectors[0]?.id || ''))
    ref.current?.showModal()
  }

  const t = Number(tank)
  const r = Number(range)
  const k = Number(kmpl)
  const price = prices?.find((p) => p.grade === grade)?.aed ?? null
  const tankRate = tank && range && t > 0 && r > 0 ? t / r : null
  const priceRate = kmpl && k > 0 && price ? price / k : null
  const perKm = priceRate ?? tankRate
  const rateNote = priceRate
    ? `AED ${price!.toFixed(2)} a litre ÷ ${kmpl} km/L`
    : kmpl && k > 0
      ? prices
        ? `No ${gradeLabel(grade)} price this month yet${tankRate ? ' — tank ÷ range until then' : ''}`
        : 'This month’s pump price ÷ the average'
      : tankRate
        ? 'Full tank ÷ range'
        : ''
  const name = inspectors.find((i) => i.id === id)?.name ?? ''

  return (
    <>
      {variant === 'pencil' ? (
        <button
          type="button"
          onClick={open}
          aria-label={`Car settings for ${inspectors.find((i) => i.id === inspectorId)?.name ?? name}`}
          className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-border px-2.5 text-[12px] font-semibold text-text-secondary transition-colors hover:bg-subtle hover:text-text-primary"
        >
          <Pencil size={11} /> {inspectors.find((i) => i.id === inspectorId)?.car ? 'Edit car' : 'Add car'}
        </button>
      ) : (
        <button type="button" onClick={open} disabled={!inspectors.length} className={BTN_SECONDARY}>
          Car settings
        </button>
      )}

      <dialog
        ref={ref}
        onClose={() => setError(null)}
        className="m-auto w-[calc(100%-32px)] max-w-[420px] rounded-card-lg border border-border bg-card p-0 text-text-primary shadow-xl backdrop:bg-black/40"
      >
        <form
          className="p-5 sm:p-6"
          onSubmit={(e) => {
            e.preventDefault()
            setError(null)
            if ((tank && !(t > 0)) || (range && !(r > 0))) return setError('Tank cost and range must be above zero.')
            if (kmpl && !(k > 0 && k <= 60)) return setError('The average is km per litre — usually between 8 and 25.')
            start(async () => {
              const res = await saveInspectorCar({ inspectorId: id, carLabel: label, tankCost: tank ? t : null, rangeKm: range ? r : null, kmPerLitre: kmpl ? k : null, fuelGrade: grade, month }).catch(() => ({
                ok: false,
                error: 'Could not reach the server. Check your connection and try again.',
              }))
              if (!res.ok) return setError(res.error ?? 'Could not save.')
              ref.current?.close()
              router.refresh()
            })
          }}
        >
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold leading-tight">{name ? `${name}’s car` : 'Car settings'}</h2>
              <p className="mt-1 text-[12.5px] text-text-secondary">Its fuel and average set the rate, with each month’s pump price.</p>
            </div>
            <button type="button" onClick={() => ref.current?.close()} aria-label="Close" className="-m-1.5 inline-flex h-9 w-9 items-center justify-center rounded-md text-text-muted hover:bg-subtle hover:text-text-primary">
              <X size={16} />
            </button>
          </div>

          <div className="space-y-4">
            {variant === 'button' ? (
              <label className="block">
                <Label>Inspector</Label>
                <select value={id} onChange={(e) => load(e.target.value)} className="input-base h-[42px] min-h-0 py-0 text-[13px]">
                  {inspectors.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="text-[13px] font-semibold">{name}</p>
            )}
            <label className="block">
              <Label>Car</Label>
              <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Corolla 2019" maxLength={60} className="input-base h-[42px] min-h-0 py-0 text-[13px]" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <Label>Fuel</Label>
                <select value={grade} onChange={(e) => isFuelGrade(e.target.value) && setGrade(e.target.value)} className="input-base h-[42px] min-h-0 py-0 text-[13px]">
                  {FUEL_GRADES.map((g) => (
                    <option key={g.key} value={g.key}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <Label>Average</Label>
                <span className="flex h-[42px] items-center gap-2 rounded-input border border-border bg-card px-3 focus-within:border-chart-1">
                  <input
                    value={kmpl}
                    onChange={(e) => setKmpl(e.target.value.replace(/[^\d.]/g, ''))}
                    inputMode="decimal"
                    placeholder="0"
                    aria-label="Car average in km per litre"
                    className="w-full min-w-0 self-stretch bg-transparent text-[13px] font-medium outline-none placeholder:text-text-muted"
                  />
                  <span className="whitespace-nowrap text-[13px] font-semibold text-text-secondary">km/L</span>
                </span>
              </label>
            </div>
            <p className="-mt-1 text-[11.5px] leading-snug text-text-secondary">Without an average (or before the month’s price is in), the full tank ÷ range below is used.</p>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <Label>A full tank costs</Label>
                <span className="flex h-[42px] items-center gap-2 rounded-input border border-border bg-card px-3 focus-within:border-chart-1">
                  <span className="text-[13px] font-semibold text-text-secondary">AED</span>
                  <input
                    value={tank}
                    onChange={(e) => setTank(e.target.value.replace(/[^\d.]/g, ''))}
                    inputMode="decimal"
                    placeholder="0"
                    aria-label="Full tank cost in AED"
                    className="w-full min-w-0 self-stretch bg-transparent text-[13px] font-medium outline-none placeholder:text-text-muted"
                  />
                </span>
              </label>
              <label className="block">
                <Label>A full tank lasts</Label>
                <span className="flex h-[42px] items-center gap-2 rounded-input border border-border bg-card px-3 focus-within:border-chart-1">
                  <input
                    value={range}
                    onChange={(e) => setRange(e.target.value.replace(/[^\d.]/g, ''))}
                    inputMode="decimal"
                    placeholder="0"
                    aria-label="Real-world range in km"
                    className="w-full min-w-0 self-stretch bg-transparent text-[13px] font-medium outline-none placeholder:text-text-muted"
                  />
                  <span className="text-[13px] font-semibold text-text-secondary">km</span>
                </span>
              </label>
            </div>
            <div className="rounded-[10px] bg-subtle px-3.5 py-2.5 text-[13px]">
              <div className="flex items-center justify-between">
                <span className="text-text-secondary">Fuel rate</span>
                <span className={cn('font-semibold tabular-nums', perKm === null && 'text-text-muted')}>AED {perKm === null ? '–' : perKm.toFixed(2)} / km</span>
              </div>
              {rateNote && <p className="mt-0.5 text-right text-[11.5px] text-text-secondary">{rateNote}</p>}
            </div>
          </div>

          {error && <p className="mt-3 text-[12.5px] font-medium text-fail">{error}</p>}

          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => ref.current?.close()} className={BTN_SECONDARY}>
              Cancel
            </button>
            <button type="submit" disabled={pending || !id} className={BTN_TEAL}>
              {pending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  )
}
