'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { IS_PREVIEW_DEPLOY } from '@/lib/env'
import { PREVIEW_COOKIE, previewToken, safeNext } from '@/lib/preview-gate'

export type PreviewAccessState = { error?: string }

export async function unlockPreview(_prev: PreviewAccessState, form: FormData): Promise<PreviewAccessState> {
  const expected = process.env.PREVIEW_PASSWORD
  if (!IS_PREVIEW_DEPLOY || !expected) redirect('/dashboard')

  const password = String(form.get('password') ?? '')
  if (password !== expected) {
    // Slow guessing down a little.
    await new Promise((r) => setTimeout(r, 800))
    return { error: 'That password isn’t right.' }
  }

  ;(await cookies()).set(PREVIEW_COOKIE, await previewToken(expected), {
    httpOnly: true,
    sameSite: 'lax',
    secure: true,
    path: '/',
    maxAge: 30 * 24 * 60 * 60,
  })
  redirect(safeNext(String(form.get('next') ?? '')))
}
