import { redirect } from 'next/navigation'

/** v591: past-pair comparisons moved to Reports ▸ Trainee reports ▸ ↔ Compare. */
export default function PairPage() {
  redirect('/reports?role=trainee')
}
