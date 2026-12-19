// The admin's ad spend reminder: 9 AM Dubai every day, a phone notification for
// each person in the admin role who turned reminders on, while a finished half
// month still misses a channel's ad spend (on the due day, then each day late).
// Off until VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are set. Reads only, apart from
// removing subscriptions the phone has cancelled.

import webpush from 'web-push'
import { createClient } from '@supabase/supabase-js'
import { SPEND_FROM, dueDay, halfName, lateText, lineOfDay, nextMonth, type HalfLine } from '../../lib/marketing-halves'

const CHANNELS = ['google', 'tiktok', 'meta']

const handler = async (): Promise<Response> => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  const pub = process.env.VAPID_PUBLIC_KEY
  const priv = process.env.VAPID_PRIVATE_KEY
  if (!url || !key || !pub || !priv) return new Response('off')

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const now = today.slice(0, 7)
  const db = createClient(url, key, { auth: { persistSession: false } })
  const [typed, charges, closed, people] = await Promise.all([
    db.from('marketing_period_spend').select('month, channel, line').gte('month', `${SPEND_FROM}-01`).neq('line', 'agency_fee'),
    db.from('marketing_spend').select('charge_date, channel').eq('kind', 'ads').gte('charge_date', `${SPEND_FROM}-01`),
    db.from('month_close').select('month').eq('area', 'marketing'),
    db.from('inspector_profiles').select('id, status').eq('is_manager', true),
  ])
  const error = typed.error || charges.error || closed.error || people.error
  if (error) {
    console.error('ad-spend-reminder:', error.message)
    return new Response('failed', { status: 500 })
  }
  const have = new Set([
    ...typed.data!.map((t) => `${String(t.month).slice(0, 7)}|${t.channel}|${t.line}`),
    ...charges.data!.map((c) => `${String(c.charge_date).slice(0, 7)}|${c.channel}|${lineOfDay(String(c.charge_date))}`),
  ])
  const finalized = new Set(closed.data!.map((c) => String(c.month).slice(0, 7)))
  const due: { ym: string; line: HalfLine }[] = []
  for (let ym = SPEND_FROM; ym <= now; ym = nextMonth(ym))
    for (const line of ['ads_1', 'ads_2'] as HalfLine[])
      if (!finalized.has(ym) && dueDay(ym, line) <= today && CHANNELS.some((c) => !have.has(`${ym}|${c}|${line}`))) due.push({ ym, line })
  const ids = people.data!.filter((p) => p.status !== 'suspended').map((p) => p.id)
  if (!due.length || !ids.length) return new Response('nothing to send')

  const { data: subs, error: subsError } = await db.from('push_subscriptions').select('endpoint, p256dh, auth').in('user_id', ids)
  if (subsError) {
    console.error('ad-spend-reminder:', subsError.message)
    return new Response('failed', { status: 500 })
  }
  const first = due[0]
  const body =
    due.length === 1
      ? `Ad spend for ${halfName(first.ym, first.line)} is ${lateText(dueDay(first.ym, first.line), today)}.`
      : `Ad spend is missing for ${due.map((d) => halfName(d.ym, d.line)).join(' and ')}.`
  const payload = JSON.stringify({ title: 'Enter the ad spend', body, tag: 'ad-spend', url: '/marketing/inquiries?tab=spend' })
  webpush.setVapidDetails(process.env.NEXT_PUBLIC_APP_URL?.startsWith('https://') ? process.env.NEXT_PUBLIC_APP_URL : 'https://crescentcarcheck.com', pub, priv)
  let sent = 0
  await Promise.all(
    (subs ?? []).map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 12 * 3600 })
        sent++
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode
        // The phone turned it off, or the app was removed.
        if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint)
        else console.error('ad-spend-reminder: not delivered', code ?? e)
      }
    }),
  )
  return new Response(`sent ${sent}`)
}

export default handler
export const config = { schedule: '0 5 * * *' }
