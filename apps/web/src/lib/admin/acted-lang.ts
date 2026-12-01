import "server-only";

import { redirect } from "next/navigation";

import { isLang, localeHref, type Lang } from "@/lib/lang";
import { pageLang, requireSeenTeam } from "@/lib/lang-server";
import { ownerOf, teamPlace } from "@/lib/teams/store";

type Query = Record<string, string | string[] | undefined>;

/**
 * The language an admin page acts on: the page's own, which the header's switch picks. A link
 * still naming it in `?lang=` (an older release notice or team request's mail) is sent to the same
 * page of the visitor's team in that language, the rest of its query kept.
 */
export async function adminLang(params: Promise<{ lang: string }>, query: Query, path: string): Promise<Lang> {
  const lang = await pageLang(params);
  const asked = query.lang;
  if (asked === undefined) {
    await requireSeenTeam(lang);
    return lang;
  }
  const rest = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (key === "lang" || value === undefined) continue;
    for (const each of [value].flat()) rest.append(key, each);
  }
  const search = rest.toString();
  const to = typeof asked === "string" && isLang(asked) ? asked : lang;
  // To the visitor's own team there: the core team's address is no page of a member of another.
  const team = await ownerOf(to);
  redirect(localeHref(team ? await teamPlace(to, team) : to, search ? `${path}?${search}` : path));
}
