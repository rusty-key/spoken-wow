"use client";

import { PAGE_HEADER } from "@/lib/teams/place";

const INSTALLED = Symbol.for("spoken.pageAddress");

/**
 * Every call the page makes to the site's API names the page's address, whose team it acts in:
 * the address is the only record of the team, and an API route cannot see it otherwise. One
 * wrapper around fetch rather than a header at every call site, so a call added later cannot
 * forget it and act in another team. Installed when this module loads, before any component's
 * effect fetches.
 */
function install() {
  const scope = window as typeof window & { [INSTALLED]?: true };
  if (scope[INSTALLED]) return;
  scope[INSTALLED] = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : String(input), window.location.href);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return original(input, init);
    const headers = new Headers(init?.headers ?? request?.headers);
    if (!headers.has(PAGE_HEADER)) headers.set(PAGE_HEADER, window.location.pathname);
    return original(input, { ...init, headers });
  };
}

if (typeof window !== "undefined") install();

/** Rendered once by the root layout, so every page loads the wrapper. */
export default function PageAddress() {
  return null;
}
