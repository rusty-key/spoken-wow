/**
 * Every call the browser makes to the API names the page's team, through withLang.
 *
 * Written after the same miss came back three times: a `fetch("/api/…")` that left the team
 * out acted in the language's core team, so a site owner on another team's page granted,
 * resolved and saved into the wrong one. withLang's type makes a call through it name the
 * team; this catches the calls that skip it. The routes below belong to no team, so they may.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..");

/** Routes that act in no team, with why. */
const SITE_WIDE: Record<string, string> = {
  "/api/broadcast-text": "the game's own text, shared by every team",
  "/api/contributions": "a player's upload, before any team has seen it",
  "/api/agreement": "the person's own agreement, whichever team they record for",
  "/api/contributions/batch": "a player's upload, before any team has seen it",
  "/api/generation/lexicon/preview": "reads its language from the query, as English today",
  "/api/grants/mine": "the person's own grants, in every language",
  "/api/invites/accept": "the invite names its own team",
  "/api/languages": "the site's languages",
  "/api/npcs": "who every NPC is, in every language",
  "/api/npcs/body": "who every NPC is, in every language",
  "/api/profile/api-key": "the person's own key",
  "/api/profile/tokens": "the person's own tokens",
  "/api/profile/ui-language": "the person's own setting",
  "/api/releases/": "a release run names its own team",
  "/api/releases/delist": "a site owner's, across teams",
  "/api/releases/queue": "a site owner's, across teams",
  "/api/reports/contribute": "a report names its own team",
  "/api/teams/": "a site owner's, across teams",
  "/api/voice-emails": "a site admin's, across teams",
  "/api/voices/generator": "the person's own settings, in every language",
};

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return path === join(SRC, "app", "api") ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("the API calls the browser makes", () => {
  it("name the page's team through withLang, unless the route belongs to no team", () => {
    const bare: string[] = [];
    for (const file of sources(SRC)) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/fetch\(\s*[`"'](\/api\/[^`"'?$]*)/g)) {
        if (!(match[1] in SITE_WIDE)) bare.push(`${relative(SRC, file)}: ${match[1]}`);
      }
    }
    expect(bare).toEqual([]);
  });
});
