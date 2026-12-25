/**
 * What /api/grants and /api/invites answer: the grants and open invites in the languages the
 * viewer administers.
 */
import "server-only";

import { listTeamGrants, type GrantRow } from "@/lib/grants/store";
import type { Lang } from "@/lib/lang";
import { administersText, isAdmin, langsWhere, type Viewer } from "@/lib/permissions";
import { actingTeams, memberTeams } from "@/lib/teams/acting";
import { groupByTeam, onlyTeamOf, type TeamId } from "@/lib/teams/store";

import { listInvites, type InviteRow } from "./store";

export const notAllowed = () => Response.json({ error: "not allowed" }, { status: 403 });

type Teams = ReadonlyMap<string, TeamId>;

/**
 * The team the viewer's admin pages show in each language: for a site owner, the one the page's
 * address names (actingTeams); for anyone else, the one they work in.
 */
export async function viewerTeams(viewer: Viewer, userId: string): Promise<Teams> {
  return isAdmin(viewer.role) ? actingTeams() : memberTeams(userId);
}

/**
 * A site owner's team in each of `langs`: the acting one, else a single-team language's team,
 * which actingTeams leaves out. Nobody else gets the fallback: it is no team of theirs.
 */
async function teamsIn(viewer: Viewer, teams: Teams, langs: readonly string[]): Promise<Map<string, TeamId>> {
  const own = new Map<string, TeamId>();
  for (const lang of langs) {
    const team = teams.get(lang) ?? (isAdmin(viewer.role) ? await onlyTeamOf(lang as Lang) : undefined);
    if (team) own.set(lang, team);
  }
  return own;
}

/**
 * The grants in `langs` that the viewer sees: in each, their team's rows (for a site owner, the
 * team the page's address names), and the `text` rows where they administer text.
 */
export async function visibleGrants(viewer: Viewer, teams: Teams, langs: readonly string[]): Promise<GrantRow[]> {
  const textLangs = langs.filter((lang) => administersText(viewer, lang as Lang));
  return listTeamGrants(await teamsIn(viewer, teams, langs), textLangs);
}

/**
 * The open invites in `langs` that the viewer sees: in each, the ones that join their team
 * there (for a site owner, the address's), or the language's one team when they are in none.
 */
export async function visibleInvites(viewer: Viewer, teams: Teams, langs: readonly string[]): Promise<InviteRow[]> {
  const owners: [TeamId | undefined, string][] = [];
  for (const lang of langs) owners.push([teams.get(lang) ?? (await onlyTeamOf(lang as Lang)), lang]);
  const byTeam = groupByTeam(owners);
  const lists = await Promise.all([...byTeam].map(([team, inTeam]) => listInvites(inTeam, team)));
  return lists.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function listingFor(
  viewer: Viewer,
  userId: string,
  extra: Record<string, unknown> = {},
): Promise<Response> {
  const langs = langsWhere(viewer, "admin");
  if (langs.length === 0) return notAllowed();
  const teams = await viewerTeams(viewer, userId);
  const [grants, invites] = await Promise.all([
    visibleGrants(viewer, teams, langs),
    visibleInvites(viewer, teams, langs),
  ]);
  return Response.json({ grants, invites, ...extra });
}
