'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser } from '@/lib/auth'

/**
 * Admin: set a member's weekly day off (0 = Sunday … 6 = Saturday, null =
 * none) — used by Bookings dispatch. Goes through the admin_set_day_off RPC
 * (migration 028), because inspector_profiles UPDATE is column-granted.
 */
export async function setInspectorDayOff(memberId: string, day: number | null): Promise<{ ok: boolean; error?: string }> {
  const session = await getSessionUser()
  if (!session || session.profile.role !== 'admin') return { ok: false, error: 'Only admins can change days off.' }
  if (day !== null && !(Number.isInteger(day) && day >= 0 && day <= 6)) return { ok: false, error: 'Pick a weekday.' }

  // v591: no weekly cash handover day any more (everyone hands cash straight to the CEO), so any weekday can be a day off.

  if (IS_DEMO) {
    const { demoBookingsState } = await import('@/lib/bookings-demo')
    const i = demoBookingsState().inspectors.find((x) => x.id === memberId)
    if (!i) return { ok: false, error: 'Preview mode — only the demo inspectors have a day off.' }
    i.day_off = day
  } else {
    const supabase = await createClient()
    const { error } = await supabase.rpc('admin_set_day_off', { p_id: memberId, p_day: day })
    if (error) {
      if (/admin_set_day_off|day_off|schema cache/i.test(error.message)) {
        return { ok: false, error: 'Apply migration 028 (inspector day off) first.' }
      }
      return { ok: false, error: error.message }
    }
  }
  revalidatePath(`/settings/members/${memberId}`)
  revalidatePath('/bookings')
  return { ok: true }
}

/** "25.2048, 55.2708" (a pasted pin) → [lat, lng]; anything else → null. */
function parsePin(raw: string): [number, number] | null {
  const m = raw.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/)
  if (!m) return null
  const lat = Number(m[1])
  const lng = Number(m[2])
  return lat >= 22 && lat <= 27 && lng >= 51 && lng <= 57 ? [lat, lng] : null
}

/**
 * Admin (CEO or manager): where a member's working day starts and ends —
 * dispatch, the team timeline and travel legs measure from here (migration
 * 031). `place` is an area ("Ajman", "Al Nahda, Sharjah") or a pasted pin.
 */
export async function setInspectorHome(memberId: string, place: string, pin: string): Promise<{ ok: boolean; error?: string }> {
  const session = await getSessionUser()
  if (!session || session.profile.role !== 'admin') return { ok: false, error: 'Only admins can change home locations.' }
  const label = place.trim().slice(0, 120)
  const point = pin.trim() ? parsePin(pin) : null
  if (pin.trim() && !point) return { ok: false, error: 'Paste the pin as "latitude, longitude" (e.g. 25.40, 55.51).' }
  if (!label && !point) return { ok: false, error: 'Enter the home area.' }

  if (IS_DEMO) {
    const [{ DEMO_TEAM }, { demoBookingsState }] = await Promise.all([import('@/lib/demo'), import('@/lib/bookings-demo')])
    for (const m of [...DEMO_TEAM, ...demoBookingsState().inspectors]) {
      if (m.id !== memberId) continue
      m.home_label = label || null
      m.home_lat = point?.[0] ?? null
      m.home_lng = point?.[1] ?? null
    }
  } else {
    const supabase = await createClient()
    const { error } = await supabase.rpc('admin_set_home', { p_id: memberId, p_label: label, p_lat: point?.[0] ?? null, p_lng: point?.[1] ?? null })
    if (error) {
      if (/admin_set_home|schema cache/i.test(error.message)) return { ok: false, error: 'Apply migration 031 (roles + home bases) first.' }
      return { ok: false, error: error.message }
    }
  }
  revalidatePath(`/settings/members/${memberId}`)
  revalidatePath('/bookings')
  return { ok: true }
}

/** CEO only: make an inspector a manager (Khalid) or take it away (migration 031). */
export async function setMemberManager(memberId: string, manager: boolean): Promise<{ ok: boolean; error?: string }> {
  const session = await getSessionUser()
  if (!session || session.access !== 'ceo') return { ok: false, error: 'Only the CEO can change who manages.' }
  if (IS_DEMO) {
    const { DEMO_TEAM } = await import('@/lib/demo')
    const m = DEMO_TEAM.find((x) => x.id === memberId && x.role === 'inspector')
    if (!m) return { ok: false, error: 'Only inspectors can be made admin.' }
    m.is_manager = manager
  } else {
    const supabase = await createClient()
    const { error } = await supabase.rpc('ceo_set_manager', { p_id: memberId, p_manager: manager })
    if (error) {
      if (/ceo_set_manager|schema cache/i.test(error.message)) return { ok: false, error: 'Apply migration 031 (roles + home bases) first.' }
      if (error.message.includes('NOT_AN_INSPECTOR')) return { ok: false, error: 'Only inspectors can be made admin.' }
      return { ok: false, error: error.message }
    }
  }
  revalidatePath(`/settings/members/${memberId}`)
  revalidatePath('/settings')
  return { ok: true }
}
