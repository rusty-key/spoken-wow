// Browser-safe: the release page checks a link before sending it.

/**
 * The donation services a team's link may point at. Spoken checks the same list in
 * addons/Spoken/Languages.lua, since a pack's .toc reaches it unsigned.
 */
export const DONATION_HOSTS = [
  "buymeacoffee.com",
  "ko-fi.com",
  "patreon.com",
  "paypal.me",
  "paypal.com",
  "liberapay.com",
  "opencollective.com",
  "boosty.to",
  "github.com",
] as const;

export const DONATION_URL_MAX = 200;

/**
 * The link as stored, or null when it will not do: https, on one of DONATION_HOSTS or its `www.`,
 * with a page past the host, and, on GitHub, a Sponsors page. A `|` would start one of the game's
 * text escapes where Spoken's settings show the link.
 */
export function donationUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.length > DONATION_URL_MAX || /[\s|]/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/^www\./, "");
  if (!(DONATION_HOSTS as readonly string[]).includes(host)) return null;
  if (url.pathname === "/" || url.pathname === "") return null;
  if (host === "github.com" && !url.pathname.startsWith("/sponsors/")) return null;
  // Encoding can lengthen it past what the schema stores.
  return url.href.length > DONATION_URL_MAX ? null : url.href;
}
