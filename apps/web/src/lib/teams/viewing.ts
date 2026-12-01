/**
 * The teams that voice a language, and the one a request may see. In a language with several,
 * teams are walled off from each other: a request sees only the team it acts in (a member's own,
 * the one a site owner's address names), and someone in none of them sees none.
 */
import "server-only";

import { query } from "@/lib/db";
import type { Lang, Place } from "@/lib/lang";
import type { Source } from "@/lib/sections";
import { serveTake } from "@/lib/takes/serve";
import { livePath } from "@/lib/takes/store";
import type { LineOverride } from "@/lib/quests/override";
import type { OverrideView } from "@/lib/text-overrides/types";

import { actingTeams } from "./acting";
import { ownerOf, readerOf, sharedLangs, teamBySlug, teamPlace, teamsOf, type TeamId, type TeamRef } from "./store";

/** The teams of `lang` where it has several, as teamsOf lists them; none where it has one. */
export async function teamsVoicing(lang: Lang): Promise<TeamRef[]> {
  if (!(await sharedLangs()).has(lang)) return [];
  return teamsOf(lang);
}

/**
 * Whether the request may see the team of `lang` a slug names (null: the core team): in a language
 * one team voices, always; in one of several, only the team it acts in.
 */
export async function maySeeTeam(lang: Lang, slug: string | null): Promise<boolean> {
  if (!(await sharedLangs()).has(lang)) return true;
  const named = await teamBySlug(lang, slug);
  return named !== undefined && named.id === (await ownerOf(lang));
}

/**
 * Where somebody refused a team works instead: their team of `lang`, else their team of another
 * language, so a maintainer arriving on another language's page lands on their own work.
 */
export async function ownPlace(lang: Lang): Promise<Place | undefined> {
  const teams = await actingTeams();
  const where = teams.has(lang) ? lang : teams.keys().next().value;
  const team = where && teams.get(where);
  return where && team ? teamPlace(where, team) : undefined;
}

/** The override text `team`'s live takes speak, by line key: a quest line's file, else its line id. */
export async function teamLiveOverrides(team: TeamId, source: Source, lang: Lang): Promise<Map<string, string>> {
  const rows = await query<{ key: string; text: string }>(`select "key", "text" from team_live_overrides($1, $2, $3)`, [
    team, lang, source,
  ]);
  return new Map(rows.map((row) => [row.key, row.text]));
}

/**
 * Entries as somebody who does not work in the language sees their team's: an override only
 * where a live take speaks it, and never who wrote it. An
 * override still in progress is the team's unfinished work, so the line shows as `base` has it.
 */
export async function asPublished<E extends { id: string; override?: OverrideView }>(
  entries: E[],
  base: () => Promise<E[]>,
  source: Exclude<Source, "quests">,
  lang: Lang,
): Promise<E[]> {
  if (!entries.some((entry) => entry.override)) return entries;
  const team = await readerOf(lang);
  const live = team ? await teamLiveOverrides(team, source, lang) : new Map<string, string>();
  const original = new Map((await base()).map((entry) => [entry.id, entry]));
  return entries.map((entry) => {
    if (!entry.override) return entry;
    if (live.get(entry.id) === entry.override.text) {
      return { ...entry, override: { ...entry.override, updatedAt: "", updatedBy: null } };
    }
    return original.get(entry.id) ?? { ...entry, override: undefined };
  });
}

/** Quest overrides as asPublished leaves them: those a live take speaks, without their author. */
export async function publishedOverrides(lang: Lang, overrides: Map<string, LineOverride>): Promise<Map<string, LineOverride>> {
  if (overrides.size === 0) return overrides;
  const team = await readerOf(lang);
  const live = team ? await teamLiveOverrides(team, "quests", lang) : new Map<string, string>();
  return new Map(
    [...overrides]
      .filter(([file, override]) => live.get(file) === override.text)
      .map(([file, override]) => [file, { ...override, updatedAt: "", updatedBy: null }]),
  );
}

/** The answer to a `team` parameter naming no team of the language, or one the request may not see. */
function unknownTeam(slug: string, lang: Lang): Response {
  return Response.json({ error: `no team ${slug} voices ${lang}` }, { status: 404 });
}

/** The 404 for a request whose `team` parameter (none: the core team) it may not see, else null. */
export async function refuseUnseenTeam(params: URLSearchParams, lang: Lang): Promise<Response | null> {
  const slug = params.get("team") || null;
  return (await maySeeTeam(lang, slug)) ? null : unknownTeam(slug ?? "", lang);
}

/** The live take of `file` for the team the request acts in, which it must name. */
export async function serveViewed(request: Request, source: Source, file: string, lang: Lang): Promise<Response> {
  const refused = await refuseUnseenTeam(new URL(request.url).searchParams, lang);
  if (refused) return refused;
  const perVisitor = (await sharedLangs()).has(lang);
  return serveTake(request, await livePath(source, file, lang), { immutable: false, lang, perVisitor });
}
