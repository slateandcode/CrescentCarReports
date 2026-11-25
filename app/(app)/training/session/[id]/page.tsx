import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/auth'
import { resolveViewer, sessionCardsFor } from '@/lib/training'

/**
 * v591: a training session's page is now its trainee report's Compare
 * (Reports ▸ Trainee reports). Old links (notifications, bookmarks) go
 * straight there when the trainee report exists, else to the trainee list.
 */
export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, session] = await Promise.all([params, requireUser()])
  const card = (await sessionCardsFor(await resolveViewer(session), [id])).get(id)
  redirect(card?.trainee.reportId ? `/reports/${card.trainee.reportId}/compare` : '/reports?role=trainee')
}
