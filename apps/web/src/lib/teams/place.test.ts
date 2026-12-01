import { match } from "next/dist/compiled/path-to-regexp";
import { describe, expect, it } from "vitest";

import { localeRewrites } from "../locale-routes";

import { addressable, backRedirects, teamPath, teamRewrites } from "./place";

/** Next's matching, as locale-routes.test.ts does it: case-insensitive. */
function route(rules: { source: string; destination: string }[], path: string): string | null {
  for (const rule of rules) {
    const found = match<Record<string, string | string[]>>(rule.source, { decode: decodeURIComponent })(path);
    if (!found) continue;
    return rule.destination.replace(/\/:(\w+)\*?/g, (_, name: string) => {
      const value = found.params[name];
      const filled = Array.isArray(value) ? value.join("/") : (value ?? "");
      return filled ? `/${filled}` : "";
    });
  }
  return null;
}

const sections = ["quests", "npcs", "places", "admin"];
const rules = [...teamRewrites(sections), ...localeRewrites(sections)];

describe("the team in the URL", () => {
  it("serves a team's address from its language's pages", () => {
    expect(route(rules, "/crew-2/deDE/quests")).toBe("/deDE/quests");
    expect(route(rules, "/crew-2/enUS/quests/lines/42")).toBe("/enUS/quests/lines/42");
    expect(route(rules, "/crew-2/deDE")).toBe("/deDE");
  });

  it("serves a four-letter team's address", () => {
    expect(route(rules, "/crew/deDE/quests")).toBe("/deDE/quests");
    expect(teamPath("/crew/deDE/quests")).toEqual({ team: "crew", lang: "deDE", rest: "/deDE/quests" });
  });

  it("takes no page's, language's or file's address for a team's", () => {
    expect(route(teamRewrites(sections), "/deDE/npcs")).toBeNull();
    expect(route(teamRewrites(sections), "/places/Elwy")).toBeNull();
    expect(route(teamRewrites(sections), "/admin/team")).toBeNull();
    expect(route(teamRewrites(sections), "/api/deDE")).toBeNull();
    expect(route(rules, "/quests")).toBe("/enUS/quests");
  });

  it("reads the team, the language and the rest for the middleware", () => {
    expect(teamPath("/crew-2/deDE/quests")).toEqual({ team: "crew-2", lang: "deDE", rest: "/deDE/quests" });
    expect(teamPath("/crew-2/enUS")).toEqual({ team: "crew-2", lang: "enUS", rest: "/enUS" });
    expect(teamPath("/deDE/quests")).toBeNull();
    expect(teamPath("/deDE/npcs")).toBeNull();
    expect(teamPath("/quests")).toBeNull();
    expect(teamPath("/")).toBeNull();
  });
});

describe("the site's administration", () => {
  const back = backRedirects(sections);

  it("has one address, outside every language and team", () => {
    expect(route(back, "/deDE/back")).toBe("/back");
    expect(route(back, "/deDE/back/teams")).toBe("/back/teams");
    expect(route(back, "/crew-2/enUS/back/packs")).toBe("/back/packs");
    expect(route(back, "/back")).toBeNull();
    expect(route(back, "/back/teams")).toBeNull();
  });

  it("answers the addresses it had under /admin", () => {
    expect(route(back, "/admin/users")).toBe("/back");
    expect(route(back, "/admin/team-releases")).toBe("/back/team-releases");
    expect(route(back, "/deDE/admin/packs")).toBe("/back/packs");
    expect(route(back, "/crew-2/deDE/admin/teams")).toBe("/back/teams");
    expect(route(back, "/admin/release")).toBeNull();
    expect(route(back, "/deDE/admin")).toBeNull();
  });
});

describe("a slug an address can carry", () => {
  it("is no page's name and none of the address's own", () => {
    expect(addressable("crew-2", sections)).toBe(true);
    expect(addressable("crew", sections)).toBe(true);
    expect(addressable("quests", sections)).toBe(false);
    expect(addressable("api", sections)).toBe(false);
    expect(addressable("Crew_2", sections)).toBe(false);
  });
});
