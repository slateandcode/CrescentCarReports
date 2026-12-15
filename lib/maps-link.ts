/**
 * Google Maps links as people paste them (client-safe): a share link
 * (maps.app.goo.gl), a full google.com/maps URL, or a WhatsApp location
 * (maps.google.com/?q=…) — alone or inside a message ("Villa 12 https://…").
 * The same file lives in the reports app and the website.
 */
const GOOGLE_HOST = /^(?:(?:www|maps)\.)?google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/
const LINK_IN_TEXT = /(?:https?:\/\/)?(?:maps\.app\.goo\.gl|goo\.gl|(?:(?:www|maps)\.)?google\.[a-z.]+)\/[^\s<>"']+/i

/** The Google Maps link in a text, as https — or null when there is none. */
export function mapsLinkIn(text: string | null | undefined): string | null {
  const raw = (text ?? '').match(LINK_IN_TEXT)?.[0]
  if (!raw) return null
  let u: URL
  try {
    u = new URL(raw.replace(/^(?:https?:\/\/)?/i, 'https://'))
  } catch {
    return null
  }
  const host = u.hostname.toLowerCase()
  const ok =
    host === 'maps.app.goo.gl' ? u.pathname.length > 1
    : host === 'goo.gl' ? u.pathname.startsWith('/maps/')
    : GOOGLE_HOST.test(host) && (host.startsWith('maps.') || /^\/maps(?:\/|$)/.test(u.pathname))
  return ok && u.href.length <= 500 ? u.href : null
}
