/**
 * The team the request's page names in its address (lib/teams/place.ts), with no state kept
 * between requests. A page's own request carries its address from the middleware, the API calls
 * it makes carry it from the browser's fetch, and an audio element, which can send no header,
 * carries it as its Referer. TEAMS.md lets a site owner act inside any team without being a
 * member; for anyone else it only picks the team they listen to, so a forged address moves
 * nobody out of their team.
 */
import "server-only";

import { headers } from "next/headers";

import type { Lang } from "@/lib/lang";

import { CORE, PAGE_HEADER, placeOf } from "./place";
import { defaultTeamOf, sharedLangs, teamsOf, type TeamId } from "./store";

/** The page's language and team as `{ [lang]: slug }`, CORE for its core team; none outside a page's request. */
export async function currentChoice(): Promise<Record<string, string>> {
  let asked: Awaited<ReturnType<typeof headers>>;
  try {
    asked = await headers();
  } catch (error) {
    // The worker, a script or a test: no page, so no team named.
    if (error instanceof Error && error.message.includes("was called outside a request scope")) return {};
    throw error;
  }
  let page = asked.get(PAGE_HEADER);
  if (page === null) {
    const referer = asked.get("referer");
    try {
      page = referer ? new URL(referer).pathname : null;
    } catch {
      page = null;
    }
  }
  if (page === null) return {};
  const { lang, team } = placeOf(page);
  return { [lang]: team };
}

/**
 * The page's team where it voices its language, from the memo; CORE names the first. The caller
 * checks that the session's person is a site owner. Without a language of several teams the
 * request is not read.
 */
export async function chosenTeams(): Promise<Map<string, TeamId>> {
  const shared = await sharedLangs();
  const chosen = new Map<string, TeamId>();
  if (shared.size === 0) return chosen;
  for (const [key, slug] of Object.entries(await currentChoice())) {
    const lang = key as Lang;
    if (!shared.has(lang)) continue;
    const teams = await teamsOf(lang);
    const team = slug === CORE ? teams[0] : teams.find((candidate) => candidate.slug === slug);
    if (team) chosen.set(lang, team.id);
  }
  return chosen;
}

/**
 * The teams a site owner acts in: in each language of several teams, the page's, else
 * their own team there, else the first as the picker lists them, so a site owner always has a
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
