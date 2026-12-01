import "server-only";

import { redirect } from "next/navigation";

import { isLang, localeHref, type Lang } from "@/lib/lang";
import { pageLang, requireSeenTeam } from "@/lib/lang-server";

type Query = Record<string, string | string[] | undefined>;

/**
 * The language an admin page acts on: the page's own, which the header's switch picks. A link
 * still naming it in `?lang=` (a release notice, a team request's mail, the storage callback) is
 * sent to the same page in that language, the rest of its query kept.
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
  redirect(localeHref(to, search ? `${path}?${search}` : path));
}
