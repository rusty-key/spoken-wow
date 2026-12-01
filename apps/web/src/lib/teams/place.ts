/**
 * The team in the address. A language's core team (the first teamsOf lists) has no prefix:
 * `/quests`, `/deDE/quests`. Every other team names itself before the language:
 * `/team-slug/enUS/quests`, `/team-slug/deDE/quests`.
 *
 * Shared by the middleware, next.config's rewrites and the pages, so it imports nothing that
 * needs a server.
 */
import { LANG_SHAPE } from "../lang";

/** The request header the middleware hands the layout: a team's slug, or empty for the core team. */
export const TEAM_HEADER = "x-spoken-team";

/** The request header with the address past the team, for the layout's redirect of a core team's slug. */
export const REST_HEADER = "x-spoken-rest";

/** The cookie's value for a language's core team, which has no slug in the address. */
export const CORE = "";

/**
 * A team's slug as the address carries it. Never four letters alone: next.config matches
 * rewrites case-insensitively, so such a slug could not be told from a language code.
 */
export const SLUG_SHAPE = "[a-z0-9][a-z0-9-]*";

const SLUG = new RegExp(`^${SLUG_SHAPE}$`);
const LANG = new RegExp(`^${LANG_SHAPE}$`);
const FOUR_LETTERS = /^[a-z]{4}$/i;

/** `/team/lang/rest` as its team, language and the address without the team; null for any other path. */
export function teamPath(pathname: string): { team: string; lang: string; rest: string } | null {
  const [, first, second, ...more] = pathname.split("/");
  if (!first || !second || !SLUG.test(first) || FOUR_LETTERS.test(first) || !LANG.test(second)) return null;
  return { team: first, lang: second, rest: `/${[second, ...more].join("/")}` };
}

/** The `{ [lang]: slug }` cookie value, as acting-cookie.ts reads it. */
export function encodeChoice(choice: Record<string, string>): string {
  return encodeURIComponent(JSON.stringify(choice));
}

export function decodeChoice(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(decodeURIComponent(raw));
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
  } catch {
    return {};
  }
}

/**
 * The rewrites serving `/team/lang/...` from `/lang/...`. The first segment may be no page, no
 * language and none of Next's or the public folder's directories, so no other address is taken.
 */
function teamParam(sections: string[]): string {
  const reserved = [...sections, "api", "_next", "landing", "icons"].join("|");
  // `$` would be the end of the whole path here, so a segment ends where no slug character follows.
  const end = "(?![a-z0-9-])";
  return `:team((?!(?:${reserved})${end})(?![a-z]{4}${end})${SLUG_SHAPE})`;
}

export function teamRewrites(sections: string[]) {
  const team = teamParam(sections);
  const lang = `:lang(${LANG_SHAPE})`;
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
  const prefixes = ["", `/:lang(${LANG_SHAPE})`, `/${teamParam(sections)}/:lang(${LANG_SHAPE})`];
  return prefixes.flatMap((prefix) => [
    ...(prefix ? [{ source: `${prefix}/back`, destination: "/back", permanent: false }] : []),
    ...(prefix ? [{ source: `${prefix}/back/:rest*`, destination: "/back/:rest*", permanent: false }] : []),
    { source: `${prefix}/admin/users`, destination: "/back", permanent: false },
    { source: `${prefix}/admin/:page(teams|team-releases|packs)`, destination: "/back/:page", permanent: false },
  ]);
}
