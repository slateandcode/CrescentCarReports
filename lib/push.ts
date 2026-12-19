import 'server-only'

/**
 * Phone notifications (the admin's ad spend reminder). The key pair lives in
 * VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY; without both, the offer never shows and
 * netlify/functions/ad-spend-reminder does nothing.
 */
export const pushKey = (): string | null => (process.env.VAPID_PRIVATE_KEY && process.env.VAPID_PUBLIC_KEY) || null
