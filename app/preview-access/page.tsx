import { redirect } from 'next/navigation'
import { AuthShell } from '@/components/auth/AuthShell'
import { IS_PREVIEW_DEPLOY } from '@/lib/env'
import { safeNext } from '@/lib/preview-gate'
import { PreviewAccessForm } from './PreviewAccessForm'

export const metadata = { title: 'Preview' }

/** The client preview's password screen (lib/preview-gate.ts). Anywhere else it just goes home. */
export default async function PreviewAccessPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (!IS_PREVIEW_DEPLOY) redirect('/dashboard')
  const { next } = await searchParams
  return (
    <AuthShell title="Preview" subtitle="Sample data only — nothing here is live">
      <PreviewAccessForm next={safeNext(next)} />
    </AuthShell>
  )
}
