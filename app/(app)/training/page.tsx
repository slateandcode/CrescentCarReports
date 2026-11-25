import { redirect } from 'next/navigation'

/**
 * v591: the Training page is gone. Trainee reports live on Reports (the
 * Trainee reports tile) and open "↔ Compare" from there; old links land there.
 */
export default function TrainingPage() {
  redirect('/reports?role=trainee')
}
