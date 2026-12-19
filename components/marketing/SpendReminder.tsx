'use client'

import { useEffect, useState } from 'react'
import { Bell, BellRing } from 'lucide-react'
import { savePushSubscription } from '@/app/(app)/marketing/actions'

type State = 'loading' | 'off' | 'on' | 'blocked' | 'install' | 'unsupported'

const keyBytes = (k: string) => {
  const s = atob(k.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(k.length / 4) * 4, '='))
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}

/** Offers the admin a phone reminder on the day ad spend is due, and each day it's late. */
export function SpendReminder({ publicKey }: { publicKey: string | null }) {
  const [state, setState] = useState<State>('loading')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!publicKey) return
    const look = async (): Promise<State> => {
      const installed = window.matchMedia('(display-mode: standalone)').matches
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
        // iPhones allow notifications only once the app is on the Home Screen.
        return !installed && /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'install' : 'unsupported'
      if (Notification.permission === 'denied') return 'blocked'
      const reg = await navigator.serviceWorker.getRegistration('/')
      return (await reg?.pushManager.getSubscription()) && Notification.permission === 'granted' ? 'on' : 'off'
    }
    look()
      .catch((): State => 'unsupported')
      .then(setState)
  }, [publicKey])

  if (!publicKey || state === 'loading' || state === 'unsupported') return null

  const turnOn = async () => {
    setBusy(true)
    setError(null)
    try {
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') return setState(permission === 'denied' ? 'blocked' : 'off')
      await navigator.serviceWorker.register('/sw.js')
      const reg = await navigator.serviceWorker.ready
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }))
      const { endpoint, keys } = sub.toJSON()
      const r = await savePushSubscription({ endpoint: endpoint ?? '', p256dh: keys?.p256dh ?? '', auth: keys?.auth ?? '' })
      if (!r.ok) {
        await sub.unsubscribe().catch(() => {})
        return setError(r.error ?? 'Could not turn reminders on.')
      }
      setState('on')
    } catch (e) {
      console.error(e)
      setError('Could not turn reminders on. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const Icon = state === 'on' ? BellRing : Bell
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-card-lg border border-border bg-card px-5 py-4">
      <Icon size={18} aria-hidden className={state === 'on' ? 'text-pass' : 'text-text-secondary'} />
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold text-text-primary">{state === 'on' ? 'Reminders are on for this device' : 'Get a reminder on this phone'}</p>
        <p className="text-[12.5px] text-text-secondary">
          {state === 'blocked'
            ? 'Notifications are blocked for this site. Allow them in your browser settings, then reload.'
            : state === 'install'
              ? 'On iPhone, add the app to your Home Screen first (Share, then Add to Home Screen) and open it from there.'
              : 'At 9 in the morning on the day ad spend is due, and each day it is late.'}
        </p>
        {error && (
          <p role="alert" className="mt-1 text-[12.5px] font-medium text-fail">
            {error}
          </p>
        )}
      </div>
      {state === 'off' && (
        <button type="button" onClick={turnOn} disabled={busy} className="btn-secondary h-11 px-4 text-sm">
          {busy ? 'Turning on…' : 'Turn on'}
        </button>
      )}
    </div>
  )
}
