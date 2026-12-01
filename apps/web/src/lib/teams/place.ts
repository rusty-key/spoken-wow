/**
 * The team in the address. A language's core team (the first teamsOf lists) has no prefix:
 * `/quests`, `/deDE/quests`. Every other team names itself before the language:
 * `/team-slug/enUS/quests`, `/team-slug/deDE/quests`.
 *
 * Shared by the middleware, next.config's rewrites and the pages, so it imports nothing that
 * needs a server.
 */
import { BASE_LANG, LANG_SHAPE } from "../lang";

/** The request header with the address past the team, for the layout's redirect of a core team's slug. */
export const REST_HEADER = "x-spoken-rest";

/** The header the middleware hands a request with the address naming its team, as a page's path. */
export const PAGE_HEADER = "x-spoken-page";

/** A language's core team, which has no slug in the address. */
export const CORE = "";

/** A team's slug as the address carries it. */
export const SLUG_SHAPE = "[a-z0-9][a-z0-9-]*";

const SLUG = new RegExp(`^${SLUG_SHAPE}$`);
const LANG = new RegExp(`^${LANG_SHAPE}$`);

/** `/team/lang/rest` as its team, language and the address without the team; null for any other path. */
export function teamPath(pathname: string): { team: string; lang: string; rest: string } | null {
  const [, first, second, ...more] = pathname.split("/");
  // A language's own address (`/deDE/...`) is no team's: a slug is lowercase, a code is not.
  if (!first || !second || !SLUG.test(first) || LANG.test(first) || !LANG.test(second)) return null;
  return { team: first, lang: second, rest: `/${[second, ...more].join("/")}` };
}

/** The language and team of a page's address; a bare one is English, a language's own its core team. */
export function placeOf(pathname: string): { lang: string; team: string } {
  const named = teamPath(pathname);
  if (named) return { lang: named.lang, team: named.team };
  const first = pathname.split("/")[1] ?? "";
  return { lang: LANG.test(first) ? first : BASE_LANG, team: CORE };
}

/**
 * The rewrites serving `/team/lang/...` from `/lang/...`. The first segment may be no page, no
 * language and none of Next's or the public folder's directories, so no other address is taken.
 */
/** First segments an address keeps for itself besides the pages: the API, Next's files, the public folder's. */
const RESERVED = ["api", "_next", "landing", "icons"];

/**
 * Whether `/slug/lang/...` can carry the slug: no page's name, which the address reads as that
 * page. `sections` defaults to the pages next.config lists.
 */
export function addressable(slug: string, sections = (process.env.SPOKEN_PAGE_SECTIONS ?? "").split(",")): boolean {
  return SLUG.test(slug) && ![...sections, ...RESERVED].includes(slug);
}

// `$` would be the end of the whole path here, so a segment ends where no slug character follows.
const END = "(?![a-z0-9-])";

function teamParam(sections: string[]): string {
  return `:team((?!(?:${[...sections, ...RESERVED].join("|")})${END})${SLUG_SHAPE})`;
}

/**
 * The language after a team. Next matches rewrites case-insensitively, so a language code would
 * also match a four-letter page (`/deDE/npcs`); no page's name is one.
 */
function langParam(sections: string[]): string {
  return `:lang((?!(?:${sections.join("|")})${END})${LANG_SHAPE})`;
}

export function teamRewrites(sections: string[]) {
  const team = teamParam(sections);
  const lang = langParam(sections);
  return [
    { source: `/${team}/${lang}`, destination: "/:lang" },
    { source: `/${team}/${lang}/:rest*`, destination: "/:lang/:rest*" },
  ];
}

/**
 * The site's own administration lives at `/back`, outside every language and team: an address
 * with either in front is sent there, and so is each page's old address under a team's `/admin`
 * (release notices and mails name them).
 */
export function backRedirects(sections: string[]) {
  const prefixes = ["", `/:lang(${LANG_SHAPE})`, `/${teamParam(sections)}/${langParam(sections)}`];
  return prefixes.flatMap((prefix) => [
    ...(prefix ? [{ source: `${prefix}/back`, destination: "/back", permanent: false }] : []),
    ...(prefix ? [{ source: `${prefix}/back/:rest*`, destination: "/back/:rest*", permanent: false }] : []),
    { source: `${prefix}/admin/users`, destination: "/back", permanent: false },
    { source: `${prefix}/admin/:page(teams|team-releases|packs)`, destination: "/back/:page", permanent: false },
  ]);
}
