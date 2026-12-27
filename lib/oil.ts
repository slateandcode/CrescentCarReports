import { createClient, createServiceClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { assertRead, isMissingSchema } from '@/lib/supabase/fetch-all'
import { readBusinessKm, type FuelRow } from '@/lib/operating-costs'
import { DEFAULT_OIL_PLAN, oilPlanError, type OilCar, type OilPlan } from '@/lib/oil-types'

type ChangeRow = { id: string; inspector_id: string; changed_on: string; odometer_km: number; cost_aed: number | string; note: string | null }
type ReadingRow = { inspector_id: string; work_date: string; start_km: number | null; end_km: number | null }

/**
 * Every car's oil changes and how far it has gone since (admins only, by RLS).
 * The odometer is the one inspectors type on My Jobs; a car without a reading
 * since its last change counts its business km instead. Null before migration 060.
 */
export async function getOilChanges(rows: Pick<FuelRow, 'id' | 'name' | 'car'>[], today: string): Promise<{ plan: OilPlan; cars: OilCar[] } | null> {
  if (IS_DEMO) return { plan: DEFAULT_OIL_PLAN, cars: rows.map((r) => ({ id: r.id, name: first(r.name), car: r.car?.car_label ?? null, odometer: null, businessKmSince: null, changes: [] })) }
  const db = await createClient()
  const [changes, setting, ...readings] = await Promise.all([
    db.from('oil_changes').select('id, inspector_id, changed_on, odometer_km, cost_aed, note').order('odometer_km', { ascending: false }),
    createServiceClient().from('app_settings').select('value').eq('key', 'oil_plan').maybeSingle(),
    ...rows.map((r) =>
      db.from('journeys').select('inspector_id, work_date, start_km, end_km').eq('inspector_id', r.id).or('start_km.not.is.null,end_km.not.is.null').order('work_date', { ascending: false }).limit(1),
    ),
  ])
  if (isMissingSchema(changes.error)) return null
  assertRead('Oil changes', changes.error)
  const saved = setting.data?.value as OilPlan | undefined
  const plan = saved && !oilPlanError(saved) ? { km: saved.km, months: saved.months } : DEFAULT_OIL_PLAN

  const cars = rows.map((r, i): OilCar => {
    const mine = ((changes.data ?? []) as ChangeRow[]).filter((c) => c.inspector_id === r.id).map((c) => ({ id: c.id, date: c.changed_on, odometer: c.odometer_km, cost: Number(c.cost_aed), note: c.note }))
    const read = (readings[i].data?.[0] as ReadingRow | undefined) ?? null
    const km = read ? Math.max(read.start_km ?? 0, read.end_km ?? 0) : 0
    const counts = read && (!mine[0] || (km >= mine[0].odometer && read.work_date >= mine[0].date))
    return { id: r.id, name: first(r.name), car: r.car?.car_label ?? null, odometer: counts ? { km, date: read.work_date } : null, businessKmSince: null, changes: mine }
  })

  const without = cars.filter((c) => c.changes[0] && !c.odometer)
  if (without.length) {
    const from = without.map((c) => c.changes[0].date).sort()[0]
    const days = await readBusinessKm(from, today)
    for (const c of without) c.businessKmSince = Math.round(days.filter((d) => d.inspectorId === c.id && d.date > c.changes[0].date).reduce((a, d) => a + d.km, 0))
  }
  return { plan, cars }
}

const first = (name: string) => name.trim().split(/\s+/)[0] || name
