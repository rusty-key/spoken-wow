/**
 * Reads the team from the address and hands it on: to the page as a request header, and to
 * the API calls the page makes as the acting cookie, which they carry and the address does not.
 *
 * No rewrite here: a middleware rewrite looped in the standalone bundle (locale-routes.ts).
 * next.config's rewrites serve `/team/lang/...`; this only passes the request on.
 */
import { NextResponse, type NextRequest } from "next/server";

import { BASE_LANG, LANG_SHAPE } from "@/lib/lang";
import { CORE, decodeChoice, encodeChoice, REST_HEADER, TEAM_HEADER, teamPath } from "@/lib/teams/place";

const COOKIE = "spoken_team";
const YEAR_S = 365 * 24 * 60 * 60;
const LANG = new RegExp(`^${LANG_SHAPE}$`);

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const named = teamPath(pathname);
  const first = pathname.split("/")[1] ?? "";
  const lang = named?.lang ?? (LANG.test(first) ? first : BASE_LANG);
  const team = named?.team ?? CORE;

  const choice = decodeChoice(request.cookies.get(COOKIE)?.value);
  const changed = choice[lang] !== team;
  choice[lang] = team;
  const value = encodeChoice(choice);

  const headers = new Headers(request.headers);
  headers.set(TEAM_HEADER, team);
  headers.set(REST_HEADER, named ? `${named.rest}${search}` : "");
  request.cookies.set(COOKIE, value);
  headers.set("cookie", request.cookies.toString());

  const response = NextResponse.next({ request: { headers } });
  if (changed) {
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    response.headers.append("Set-Cookie", `${COOKIE}=${value}; Path=/; Max-Age=${YEAR_S}; HttpOnly; SameSite=Lax${secure}`);
  }
  return response;
}

// Pages only: the API keeps the cookie the page last set, and files carry no team.
export const config = { matcher: ["/((?!api/|_next/|.*\\..*).*)"] };
