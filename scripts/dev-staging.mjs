// Run the app against the STAGING database on http://localhost:4005 (never the live one).
// Reads the git-ignored .env.staging.local; everything it sets overrides .env.local (Next never
// overwrites a variable that's already in the environment). lib/env.ts refuses to boot a staging
// build that points at the live project, a live Stripe key or the real payment page.
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'

const LIVE = ['jwslaqufrdoodsxasxnr', 'dvbkkavbyiguqutbgscl']
const env = Object.fromEntries(
  readFileSync('.env.staging.local', 'utf8')
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
)
for (const k of ['STAGING_SUPABASE_URL', 'STAGING_SUPABASE_ANON_KEY', 'STAGING_SUPABASE_SERVICE_ROLE_KEY']) {
  if (!env[k]) throw new Error(`.env.staging.local is missing ${k} — refusing to start (it would fall back to the live keys).`)
}
if (LIVE.some((ref) => env.STAGING_SUPABASE_URL.includes(ref))) throw new Error('STAGING_SUPABASE_URL is a live project — refusing to start.')

const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', '4005'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NEXT_PUBLIC_APP_ENV: 'staging',
    NEXT_DIST_DIR: '.next-staging',
    NEXT_PUBLIC_ENABLE_GUEST_MODE: 'false',
    NEXT_PUBLIC_SUPABASE_URL: env.STAGING_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: env.STAGING_SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: env.STAGING_SUPABASE_SERVICE_ROLE_KEY,
    NEXT_PUBLIC_APP_URL: 'http://localhost:4005',
    // Test links only — never the real payment page.
    NEXT_PUBLIC_PAY_LINK_BASE: 'http://localhost:4005/staging-pay/',
    STRIPE_SECRET_KEY: env.STAGING_STRIPE_SECRET_KEY ?? '',
    PDF_TOKEN_SECRET: env.STAGING_DB_PASSWORD,
    // No dispatch pings to the live website from staging.
    DISPATCH_WEBHOOK_SECRET: '',
    REPORTS_APP_URL: '',
  },
})
child.on('exit', (code) => process.exit(code ?? 0))
