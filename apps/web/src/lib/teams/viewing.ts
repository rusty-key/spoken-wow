/**
 * The teams that voice a language, and the one a request may see. In a language with several,
 * teams are walled off from each other: a request sees only the team it acts in (a member's own,
 * the one a site owner's address names), and someone in none of them sees none.
 */
import "server-only";

import { query } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import type { Source } from "@/lib/sections";
import { notFound } from "next/navigation";

import { serveTake } from "@/lib/takes/serve";
import { livePath } from "@/lib/takes/store";
import type { LineOverride } from "@/lib/quests/override";
import type { OverrideView } from "@/lib/text-overrides/types";

import { currentChoice } from "./address-team";
import { CORE } from "./place";
import { ownerOf, readerOf, sharedLangs, teamsOf, type TeamId, type TeamRef } from "./store";
import type { TeamView } from "./view";

export type TeamChoice = TeamRef;

/** The teams a visitor may pick between, as teamsOf lists them: none where the language has one team, so no picker shows. */
export async function teamsVoicing(lang: Lang): Promise<TeamChoice[]> {
  if (!(await sharedLangs()).has(lang)) return [];
  return teamsOf(lang);
}

export type ViewedTeam = { team: TeamId; slug: string; name: string; own: boolean };

/**
 * The team of `lang` a request names (`slug`, null for the core team) when the request acts in
 * it, else null: another team's, an unknown slug, or a requester in none of them. Undefined for a
 * language one team voices, which everyone sees as before.
 */
export async function seenTeam(lang: Lang, slug: string | null): Promise<TeamRef | null | undefined> {
  const teams = await teamsVoicing(lang);
  if (teams.length === 0) return undefined;
  const named = slug === null || slug === CORE ? teams[0] : teams.find((team) => team.slug === slug);
  if (!named) return null;
  return named.id === (await ownerOf(lang)) ? named : null;
}

/**
 * What an explorer page needs: the teams of `lang` and the one the page's address names, which
 * must be the team the request acts in: any other is a 404. In a language with one team, or
 * none, there is no view (`viewed` null), and nothing is read beyond the memo.
 */
export async function teamView(lang: Lang): Promise<TeamView> {
  const teams = await teamsVoicing(lang);
  if (teams.length === 0) return { teams, viewed: null, home: null };
  const chosen = (await currentChoice())[lang];
  const team = await seenTeam(lang, chosen ?? null);
  if (!team) notFound();
  return { teams, viewed: { team: team.id, slug: team.slug, name: team.name, own: true }, home: teams[0].slug };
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
 * where a live take speaks it, as another team's view shows one, and never who wrote it. An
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

/** The answer to a `team` parameter naming no team of the language. */
export function unknownTeam(slug: string, lang: Lang): Response {
  return Response.json({ error: `no team ${slug} voices ${lang}` }, { status: 404 });
}

/**
 * Null when the request may see the team its `team` parameter names (none: the core team), as
 * seenTeam decides; else the 404 a team it may not see answers, as an unknown one does.
 */
export async function viewedOther(params: URLSearchParams, lang: Lang): Promise<Response | null> {
  const slug = params.get("team") || null;
  if ((await seenTeam(lang, slug)) === null) return unknownTeam(slug ?? "", lang);
  return null;
}

/** The live take of `file` for the team the request acts in, once viewedOther lets it see it. */
export async function serveViewed(request: Request, source: Source, file: string, lang: Lang): Promise<Response> {
  const refused = await viewedOther(new URL(request.url).searchParams, lang);
  if (refused) return refused;
  const perVisitor = (await sharedLangs()).has(lang);
  return serveTake(request, await livePath(source, file, lang), { immutable: false, lang, perVisitor });
}
