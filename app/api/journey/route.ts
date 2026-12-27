import { NextResponse, type NextRequest } from 'next/server'
import { getSessionUser, inspects } from '@/lib/auth'
import { parseDay, unpaidOn } from '@/lib/my-day'
import * as journeys from '@/lib/journeys'
import type { JourneyAnswer, JourneyOp } from '@/lib/journey-types'

const FAILED: JourneyAnswer = { ok: false, error: 'Could not save. Try again.' }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)
const num = (v: unknown) => (typeof v === 'number' ? v : NaN)

/** The day's journey (lib/journey-client.ts): always the signed-in person's own. */
export async function POST(request: NextRequest) {
  const session = await getSessionUser()
  if (!session || !inspects(session)) return NextResponse.json({ ok: false, error: 'Sign in again.' } satisfies JourneyAnswer, { status: 401 })
  const body = (await request.json().catch(() => null)) as (Partial<Record<string, unknown>> & { op?: JourneyOp['op'] }) | null
  const date = parseDay(body?.date)
  if (!body || !date) return NextResponse.json(FAILED, { status: 400 })
  try {
    const unpaid = await unpaidOn(session.id, date)
    const day = [session.id, date, unpaid] as const
    const answer = await (() => {
      switch (body.op) {
        case 'readings':
          return journeys.saveReadings(...day, journeys.cleanReadings(body))
        case 'send':
          return journeys.sendJourney(...day, journeys.cleanReadings(body))
        case 'skip':
          return typeof body.booking === 'string' ? journeys.setSkipped(...day, body.booking, body.skip === true) : FAILED
        case 'remove':
          return isId(body.id) ? journeys.removeStop(...day, body.id) : FAILED
        case 'add': {
          const here = body.here as { lat?: unknown; lng?: unknown } | null | undefined
          return isId(body.id)
            ? journeys.addStop(...day, {
                id: body.id,
                type: body.type as journeys.NewStop['type'],
                after: num(body.after),
                pos: num(body.pos),
                here: here ? { lat: num(here.lat), lng: num(here.lng) } : null,
                text: typeof body.text === 'string' ? body.text : null,
              })
            : FAILED
        }
        default:
          return FAILED
      }
    })()
    return NextResponse.json(answer)
  } catch (e) {
    console.error('[journey]', body.op, e instanceof Error ? e.message : e)
    return NextResponse.json(FAILED, { status: 500 })
  }
}
