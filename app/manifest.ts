import type { MetadataRoute } from 'next'

/**
 * Web app manifest (served at /manifest.webmanifest) so phones can "Add to Home
 * Screen" and open the app full-screen. Deliberately NO offline cache (public/sw.js only
 * shows phone notifications): the installed app must always run the live code, never a stale copy.
 * Icons are the brand crescent on the dark theme (public/icons, app/apple-icon.png).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/dashboard',
    name: 'Crescent Car Reports',
    short_name: 'Crescent',
    description: 'Inspection report software for Crescent Car Check.',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    background_color: '#0a0a0a',
    theme_color: '#0a0a0a',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
