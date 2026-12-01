/**
 * The language a request is in, on the server: from `?lang=` for an API route, from the
 * `[lang]` segment for a page.
 *
 * Both answer the same two questions the same way. An unknown code is the caller's mistake
 * (400 on an API, 404 on a page); a known language that is switched off is visible only to
 * somebody preparing it -- an admin or a holder of a grant in it -- and does not exist for
 * anyone else. English needs neither question asked, so no English request pays for a query
 * or a session read.
 */
import "server-only";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import { BASE_LANG, isLang, localeHref, stripLang, type Lang, type Place } from "@/lib/lang";
import { loadLanguages } from "@/lib/languages/catalogue";
import { isEnabled } from "@/lib/languages/store";
import { currentSession } from "@/lib/session";
import { viewerOf } from "@/lib/grants/store";
import { worksIn } from "@/lib/permissions";
import { CORE, PAGE_HEADER, placeOf, REST_HEADER } from "@/lib/teams/place";
import { teamsOf } from "@/lib/teams/store";
import { uiLangOf } from "@/lib/users/ui-language";

/**
 * Whether the person asking may see a language that is switched off: an admin, or anybody
 * holding a grant in it -- the translators who are preparing it.
 */
async function mayPreview(lang: Lang): Promise<boolean> {
  return worksIn(await viewerOf(await currentSession()), lang);
}

/**
 * Whether the person asking works in a language: an admin, or anybody holding a grant in
 * it. The same people mayPreview lets see it switched off, and who the explorers show who
 * and what made each take (lib/takes/made-by.ts).
 */
export async function worksHere(lang: Lang): Promise<boolean> {
  return mayPreview(lang);
}

/**
 * The language Backstage's words are read in: a signed-in reader's saved setting, English if they
 * never chose, and the `[lang]` segment for a signed-out visitor. A translator opens pages in the
 * language they maintain, and must not have the interface follow it. Only the words follow this;
 * the front page never asks, and `lang` stays the page's language for the lines, teams and packs
 * it shows. Cached: the layout, page and metadata all ask.
 */
export const readingLang = cache(async (pageLang: Lang): Promise<Lang> => {
  const session = await currentSession();
  if (!session) return pageLang;
  return (await uiLangOf(session.user.id)) ?? BASE_LANG;
});

/** Cached per render: the layout and the page under it both ask, of the same language. */
const visible = cache(async (lang: Lang): Promise<boolean> => {
  if (lang === BASE_LANG) return true;
  return (await isEnabled(lang)) || (await mayPreview(lang));
});

/**
 * An API route's language, or the response to return instead.
 *
 * Absent means English, so every URL the site built before languages existed means what it
 * always meant.
 */
export async function langParam(
  request: Request,
): Promise<{ lang: Lang; denied: null } | { lang: null; denied: Response }> {
  const raw = new URL(request.url).searchParams.get("lang");
  if (raw === null || raw === "") return { lang: BASE_LANG, denied: null };
  if (raw !== BASE_LANG) await loadLanguages();
  if (!isLang(raw)) {
    return { lang: null, denied: Response.json({ error: `unknown language ${raw}` }, { status: 400 }) };
  }
  if (!(await visible(raw))) {
    return { lang: null, denied: Response.json({ error: `${raw} is not available` }, { status: 404 }) };
  }
  return { lang: raw, denied: null };
}

/**
 * A page's language, from its `[lang]` segment. Anything not servable is a 404.
 *
 * Both this and langParam load the languages first, a memo hit almost always, so a language
 * created on the other worker is known here before the TTL would have reached it.
 */
export async function pageLang(params: Promise<{ lang: string }>): Promise<Lang> {
  const { lang } = await params;
  if (lang !== BASE_LANG) await loadLanguages();
  if (!isLang(lang) || !(await visible(lang))) notFound();
  return lang;
}

/**
 * The team the address names for `lang` (lib/teams/place.ts), null for the core team. A slug
 * naming no team of the language is a 404; the core team's own slug is sent to the address
 * without it, so each team has one address.
 */
export const pageTeam = cache(async (lang: Lang): Promise<string | null> => {
  const page = (await headers()).get(PAGE_HEADER);
  const asked = page === null ? CORE : placeOf(page).team;
  if (!asked) return null;
  const teams = await teamsOf(lang);
  const index = teams.findIndex((team) => team.slug === asked);
  if (index < 0) notFound();
  if (index === 0) redirect(localeHref(lang, stripLang((await headers()).get(REST_HEADER) ?? "/").path));
  return asked;
});

/** The page's language with its team, for links built on the server. */
export async function pagePlace(lang: Lang): Promise<Place> {
  return { lang, team: await pageTeam(lang) };
}

/** The language and team an API call names (`?lang=`, `&team=`), unchecked: a route answers for the team it acts in. */
export async function requestPlace(lang: Lang): Promise<Place> {
  let page: string | null;
  try {
    page = (await headers()).get(PAGE_HEADER);
  } catch (error) {
    // A test or a script calling a route: no request, so no team named.
    if (error instanceof Error && error.message.includes("was called outside a request scope")) page = null;
    else throw error;
  }
  return { lang, team: (page && placeOf(page).team) || null };
}

/**
 * A 404 unless the request may see the team the page's address names: in a language with several
 * teams, only the team it acts in (lib/teams/viewing.ts, seenTeam). For every page showing a
 * team's work.
 */
export async function requireSeenTeam(lang: Lang): Promise<void> {
  const { seenTeam } = await import("@/lib/teams/viewing");
  if ((await seenTeam(lang, await pageTeam(lang))) === null) notFound();
}
