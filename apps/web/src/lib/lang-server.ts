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

import { signInHref } from "@/lib/auth-return";
import { allLangs, BASE_LANG, isLang, localeHref, stripLang, type Lang, type Place } from "@/lib/lang";
import { loadLanguages } from "@/lib/languages/catalogue";
import { isEnabled } from "@/lib/languages/store";
import { currentSession } from "@/lib/session";
import { viewerOf } from "@/lib/grants/store";
import { can, worksIn, type Viewer } from "@/lib/permissions";
import { requestAddress } from "@/lib/teams/address-team";
import { REST_HEADER } from "@/lib/teams/place";
import { ownerOf, ownPlace, teamBySlug, type TeamId } from "@/lib/teams/store";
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
 * The team the address names for `lang`, null for the core team. A slug
 * naming no team of the language is a 404; the core team's own slug is sent to the address
 * without it, so each team has one address.
 */
export const pageTeam = cache(async (lang: Lang): Promise<string | null> => {
  const asked = (await requestAddress())?.team ?? null;
  if (asked === null) return null;
  const [team, core] = await Promise.all([teamBySlug(lang, asked), teamBySlug(lang, null)]);
  if (!team) notFound();
  if (team.id === core?.id) await samePageAt(lang);
  return asked;
});

/** Redirects to the page the request asked for, query kept, at `place`. */
async function samePageAt(place: Lang | Place): Promise<never> {
  redirect(localeHref(place, stripLang((await headers()).get(REST_HEADER) ?? "/").path));
}

/** Sends somebody signed out to sign in, and from there back to the page they asked for. */
export async function redirectToSignIn(place: Place): Promise<never> {
  redirect(localeHref(place, signInHref((await headers()).get(REST_HEADER))));
}

/** The page's language with its team, for links built on the server. */
export async function pagePlace(lang: Lang): Promise<Place> {
  return { lang, team: await pageTeam(lang) };
}

/** The language and team an API call names (`?lang=`, `&team=`), unchecked: a route answers for the team it acts in. */
export async function requestPlace(lang: Lang): Promise<Place> {
  return { lang, team: (await requestAddress())?.team ?? null };
}

/**
 * For every page showing a team's work. A member of another team of the language is sent to the
 * same page of their own: links from pages naming no team (the front page, the addons) name the
 * core team. Anyone in none of its teams gets a 404, unless `anywhere` is given: the viewer of a page
 * open to a maintainer of any language, who is sent to the same page in a language they work in.
 */
export async function requireSeenTeam(lang: Lang, anywhere: Viewer | null = null): Promise<void> {
  const { maySeeTeam } = await import("@/lib/teams/viewing");
  if (await maySeeTeam(lang, await pageTeam(lang))) return;
  const own = (await ownPlace(lang)) ?? (await workPlace(anywhere));
  if (!own) notFound();
  await samePageAt(own);
}

/** The first language the viewer works in and has a team's page to open, or null. */
async function workPlace(viewer: Viewer | null): Promise<Place | null> {
  for (const lang of allLangs()) {
    // A text maintainer is in no team, so a language with several has no page for them.
    const place = worksIn(viewer, lang) ? await ownPlace(lang) : null;
    if (place) return place;
  }
  return null;
}

/**
 * requireSeenTeam that lets in a text maintainer, whose grant is in no team. Returns undefined for
 * one in none of several teams: show no team's work then, since reads fall back to the first team's.
 */
export async function requireSeenTeamOrText(lang: Lang, viewer: Viewer | null): Promise<TeamId | undefined> {
  const team = await ownerOf(lang);
  if (!team && can(viewer, "text", lang)) return undefined;
  await requireSeenTeam(lang);
  return team;
}
