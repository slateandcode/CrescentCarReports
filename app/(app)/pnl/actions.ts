'use server'

import { getSessionUser } from '@/lib/auth'
import { IS_DEMO } from '@/lib/env'
import { createClient } from '@/lib/supabase/server'
import { isMissingSchema } from '@/lib/supabase/fetch-all'
import type { Scenario, ScenarioData } from '@/lib/pnl-scenarios'

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NOT_CEO = 'Only the CEO can save scenarios.'
const failed = (error: { code?: string; message?: string }) =>
  isMissingSchema(error) ? 'Saving scenarios isn’t switched on yet.' : 'That didn’t save. Check your connection and try again.'

const isCeo = async () => (await getSessionUser())?.access === 'ceo'

/** Save a new scenario, or (with `id`) the changes to one. */
export async function saveScenario(input: { id?: string; name: string; data: ScenarioData }): Promise<Result<{ scenario: Scenario }>> {
  if (!(await isCeo())) return { ok: false, error: NOT_CEO }
  if (IS_DEMO) return { ok: false, error: 'Scenarios can’t be saved in the demo.' }
  const name = String(input.name ?? '').trim().slice(0, 80)
  if (!name) return { ok: false, error: 'Give the scenario a name.' }
  if (input.id !== undefined && !UUID.test(input.id)) return { ok: false, error: 'That scenario no longer exists.' }
  const { data } = input
  if (!data?.inputs || !data.summary || JSON.stringify(data).length > 60_000) return { ok: false, error: 'That scenario is too large to save.' }

  const supabase = await createClient()
  const row = { name, data, updated_at: new Date().toISOString() }
  const table = supabase.from('pnl_scenarios')
  const { data: saved, error } = await (input.id ? table.update(row).eq('id', input.id) : table.insert(row)).select('id, name, updated_at, data').maybeSingle()
  if (error) return { ok: false, error: failed(error) }
  if (!saved) return { ok: false, error: 'That scenario was deleted. Save it as new instead.' }
  return { ok: true, scenario: { id: saved.id, name: saved.name, savedAt: saved.updated_at, data: saved.data as ScenarioData } }
}

export async function deleteScenario(id: string): Promise<Result> {
  if (!(await isCeo())) return { ok: false, error: NOT_CEO }
  if (!UUID.test(id)) return { ok: false, error: 'That scenario no longer exists.' }
  const supabase = await createClient()
  const { error } = await supabase.from('pnl_scenarios').delete().eq('id', id)
  return error ? { ok: false, error: 'That didn’t delete. Check your connection and try again.' } : { ok: true }
}
