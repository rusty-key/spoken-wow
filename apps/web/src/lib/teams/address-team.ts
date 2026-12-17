/**
 * The team a request names in its address, with no state kept between requests: a page's path
 * (`/team/lang/...`), an API call's `?lang=` and `&team=`, both handed on by the middleware.
 * TEAMS.md lets a site owner act inside any team without being a member; for anyone else it only
 * names the team they may see, so a forged address moves nobody out of their team.
 */
import "server-only";

import { headers } from "next/headers";

import type { Lang } from "@/lib/lang";

import { outsideRequest } from "./acting";
import { PAGE_HEADER, placeOf } from "./place";
import { defaultTeamOf, sharedLangs, teamBySlug, type TeamId } from "./store";

/** The language and team the request's address names, team null for the core one; null outside a request. */
export async function requestAddress(): Promise<{ lang: string; team: string | null } | null> {
  let asked: Awaited<ReturnType<typeof headers>>;
  try {
    asked = await headers();
  } catch (error) {
    if (outsideRequest(error)) return null;
    throw error;
  }
  const page = asked.get(PAGE_HEADER);
  return page === null ? null : placeOf(page);
}

/**
 * The address's team where it voices a language of several teams. The caller checks that the
 * session's person is a site owner. Without a language of several teams the request is not read.
 */
export async function chosenTeams(): Promise<Map<string, TeamId>> {
  const shared = await sharedLangs();
  if (shared.size === 0) return new Map();
  const address = await requestAddress();
  if (!address || !shared.has(address.lang as Lang)) return new Map();
  const team = await teamBySlug(address.lang as Lang, address.team);
  return team ? new Map([[address.lang, team.id]]) : new Map();
}

/**
 * The teams a site owner acts in: in each language of several teams, the page's, else
 * their own team there, else the language's core team, so a site owner always has a
 * team to work in.
 */
export async function siteOwnerTeams(member: ReadonlyMap<string, TeamId>): Promise<Map<string, TeamId>> {
  const shared = await sharedLangs();
  if (shared.size === 0) return new Map(member);
  const unchosen = new Map<string, TeamId>();
  for (const lang of shared) {
    const first = await defaultTeamOf(lang);
    if (first) unchosen.set(lang, first.id);
  }
  return new Map([...unchosen, ...member, ...(await chosenTeams())]);
}
