/**
 * The team in the address of the page last opened in each language, which the middleware keeps
 * in a cookie so the API calls that page makes act in it too. TEAMS.md lets a site owner act
 * inside any team without being a member; for anyone else it only picks the team they listen
 * to, so editing it moves nobody out of their team.
 */
import "server-only";

import { cookies } from "next/headers";

import type { Lang } from "@/lib/lang";

import { CORE, decodeChoice } from "./place";
import { defaultTeamOf, sharedLangs, teamsOf, type TeamId } from "./store";

export const ACTING_COOKIE = "spoken_team";

/** The cookie's `{ [lang]: slug }`, CORE for a core team; anything else, a forged value included, is no choice. */
export const parseChoice = decodeChoice;

/** The request's choice, unchecked: for the route that changes it and for showing it. */
export async function currentChoice(): Promise<Record<string, string>> {
  return parseChoice((await cookies()).get(ACTING_COOKIE)?.value);
}

/**
 * The cookie's choices that name a team voicing their language, from the memo; CORE names the first. The caller checks
 * that the session's person is a site owner. Without a language of several teams the cookie is
 * not read.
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
 * The teams a site owner acts in: in each language of several teams, the cookie's choice, else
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
