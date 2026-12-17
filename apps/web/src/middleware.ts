/**
 * Hands a request the address it names its team by: a page its own path, an API call its
 * `?lang=` and `&team=`. A rewrite serves `/team/lang/...` from `/lang/...`, so a page cannot read
 * the address it was asked for, and a route reads headers, not its query, where the team is
 * decided.
 *
 * No rewrite here: a middleware rewrite looped in the standalone bundle, proxying the request
 * back into the server under a host it did not answer to.
 */
import { NextResponse, type NextRequest } from "next/server";

import { BASE_LANG } from "@/lib/lang";
import { PAGE_HEADER, REST_HEADER, teamPath } from "@/lib/teams/place";

export function middleware(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;
  const named = teamPath(pathname);
  let page = pathname;
  if (pathname.startsWith("/api/")) {
    const lang = searchParams.get("lang") || BASE_LANG;
    const team = searchParams.get("team");
    page = team ? `/${team}/${lang}` : `/${lang}`;
  }
  // Always set, never taken from the browser: a request acts on the address it names.
  const headers = new Headers(request.headers);
  headers.set(PAGE_HEADER, page);
  headers.set(REST_HEADER, `${named ? named.rest : pathname}${search}`);
  return NextResponse.next({ request: { headers } });
}

// Pages and the API, an audio file's route included; Next's own files and the public folder's,
// which have a dot and sit outside api/, carry no team.
export const config = { matcher: ["/((?!_next/)(?!(?!api/).*\\.).*)"] };
