/**
 * Hands a page its own address, which names its team. A rewrite serves `/team/lang/...` from
 * `/lang/...`, and a page cannot read the address it was asked for, only the one it is served
 * from.
 *
 * No rewrite here: a middleware rewrite looped in the standalone bundle, proxying the request
 * back into the server under a host it did not answer to.
 */
import { NextResponse, type NextRequest } from "next/server";

import { PAGE_HEADER, REST_HEADER, teamPath } from "@/lib/teams/place";

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const named = teamPath(pathname);
  // Set here, never taken from the browser: the page acts on the address it was asked for.
  const headers = new Headers(request.headers);
  headers.set(PAGE_HEADER, pathname);
  headers.set(REST_HEADER, named ? `${named.rest}${search}` : "");
  return NextResponse.next({ request: { headers } });
}

// Pages only: an API call brings its page's address itself, and a file has no team.
export const config = { matcher: ["/((?!api/|_next/|.*\\..*).*)"] };
