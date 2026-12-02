// The donation services a team's link may point at, as the site accepts them
// (apps/web/src/lib/pack-donations/url.ts). A link elsewhere is never shown or opened.
const DONATION_HOSTS = new Set([
  'buymeacoffee.com',
  'ko-fi.com',
  'patreon.com',
  'paypal.me',
  'paypal.com',
  'liberapay.com',
  'opencollective.com',
  'boosty.to',
  'github.com'
])

const DONATION_URL_MAX = 200

/** A plain https page on a donation service, or its `www.`; on GitHub, a Sponsors page. */
export function isDonationUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > DONATION_URL_MAX) return false
  let u: URL
  try {
    u = new URL(value)
  } catch {
    return false
  }
  const host = u.hostname.replace(/^www\./, '')
  if (u.protocol !== 'https:' || u.username !== '' || u.password !== '' || u.port !== '' || !DONATION_HOSTS.has(host)) return false
  if (u.pathname === '/' || u.pathname === '') return false
  return host !== 'github.com' || u.pathname.startsWith('/sponsors/')
}
