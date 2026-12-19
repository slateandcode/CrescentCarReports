// Phone notifications only. No fetch handler and no cache, on purpose: the
// installed app must always run the live code, never a stale copy.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (e) => {
  let d = {}
  try {
    d = e.data ? e.data.json() : {}
  } catch {
    /* not ours */
  }
  e.waitUntil(
    self.registration.showNotification(d.title || 'Crescent Car Reports', {
      body: d.body || '',
      tag: d.tag || 'crescent',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: typeof d.url === 'string' && d.url.startsWith('/') ? d.url : '/dashboard' },
    }),
  )
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = new URL(e.notification.data?.url || '/dashboard', self.location.origin).href
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (wins) => {
      const win = wins[0]
      if (win) {
        await win.focus()
        return win.navigate(url).catch(() => self.clients.openWindow(url))
      }
      return self.clients.openWindow(url)
    }),
  )
})
