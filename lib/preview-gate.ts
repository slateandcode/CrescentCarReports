/**
 * Password gate for a deployed client preview (IS_PREVIEW_DEPLOY). The live
 * app never uses this: it has real sign-in. The preview has demo data and no
 * sign-in, so a shared password keeps the link private.
 *
 * The cookie holds a hash of the password, not the password; changing
 * PREVIEW_PASSWORD on the site logs everyone out.
 */

export const PREVIEW_COOKIE = 'crescent_preview'
export const PREVIEW_ACCESS_PATH = '/preview-access'

/** Hex SHA-256 of the password (Web Crypto: works in the proxy and in server actions). */
export async function previewToken(password: string): Promise<string> {
  const data = new TextEncoder().encode(`crescent-preview:${password}`)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Is this request's cookie the right one? (No password configured → open.) */
export async function previewUnlocked(cookie: string | undefined): Promise<boolean> {
  const password = process.env.PREVIEW_PASSWORD
  if (!password) return true
  return Boolean(cookie) && cookie === (await previewToken(password))
}

/** Only same-site paths may be the post-login destination. */
export function safeNext(next: string | null | undefined): string {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith(PREVIEW_ACCESS_PATH) ? next : '/dashboard'
}
