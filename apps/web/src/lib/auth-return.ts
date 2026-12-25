/**
 * Where signing in leads back to: `/login?next=/voices`, a page's address without its language and
 * team, which the sign-in page's own address already names.
 */
import { stripLang } from "./lang";

/** Pages that are part of signing in, or done with once signed in. */
const AUTH_PAGES = /^\/(login|register|forgot-password|reset-password|invite)(?=[/?#]|$)/;

/**
 * `next` as a page of this site, or null. It arrives in a link anybody can write, so an address
 * that leads off the site must not get through: a sign-in link to our own page would then hand
 * the person to somebody else's.
 */
export function returnPath(next: unknown): string | null {
  if (typeof next !== "string" || !next.startsWith("/")) return null;
  const site = "http://site.invalid";
  let url: URL;
  try {
    // The browser's own reading: `/\host` and `/<tab>/host` name another site.
    url = new URL(next, site);
  } catch {
    return null;
  }
  if (url.origin !== site) return null;
  const { path } = stripLang(`${url.pathname}${url.search}${url.hash}`);
  // Checked last: dropping a dot segment or a language can leave `//host`.
  if (path === "/" || path.startsWith("//") || /^\/api(?=[/?#]|$)/.test(path) || AUTH_PAGES.test(path)) return null;
  return path;
}

/** `/login` or `/register`, leading back to `next` when it is a page to come back to. */
export function signInHref(next: unknown, page: "/login" | "/register" = "/login"): string {
  const path = returnPath(next);
  return path ? `${page}?next=${encodeURIComponent(path)}` : page;
}
