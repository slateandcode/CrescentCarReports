import { redirect } from 'next/navigation'
import { isCeo, requireAdmin } from '@/lib/auth'

/** The old Spend tab: ad spend is typed per half month now, on each channel's page (CEO) or the Ad spend tab (admin). */
export default async function SpendPage() {
  redirect(isCeo(await requireAdmin()) ? '/marketing' : '/marketing/inquiries?tab=spend')
}
