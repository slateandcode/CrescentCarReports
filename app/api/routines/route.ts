import { NextResponse, type NextRequest } from 'next/server'
import * as save from '@/lib/routines-save'

const OPS = {
  done: save.setStepDone,
  date: save.setStepDate,
  remove: save.removeStep,
  add: save.addStep,
  remind: save.addReminder,
  reminderDone: save.doneReminder,
  reminderRemove: save.removeReminder,
  chase: save.logChase,
  detail: save.loadHomeDetail,
}
export type RoutineOps = typeof OPS

/** { op, args } from lib/routines-client.ts. Each operation checks who is signed in and what it was given. */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { op?: string; args?: unknown[] } | null
  const op = body?.op && Object.hasOwn(OPS, body.op) ? OPS[body.op as keyof RoutineOps] : null
  if (!op || !Array.isArray(body?.args)) return NextResponse.json({ ok: false, error: 'Could not save. Try again.' }, { status: 400 })
  try {
    return NextResponse.json(await (op as (...a: unknown[]) => Promise<unknown>)(...body.args))
  } catch (e) {
    console.error('[routines]', body.op, e instanceof Error ? e.message : e)
    return NextResponse.json({ ok: false, error: 'Could not save. Try again.' }, { status: 500 })
  }
}
