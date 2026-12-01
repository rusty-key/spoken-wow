import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { config, middleware } from "./middleware";

/** The header the request goes on with, as the route reads it. */
function handed(url: string, headers: Record<string, string> = {}): string | null {
  const response = middleware(new NextRequest(new URL(url, "http://x"), { headers }));
  return response.headers.get("x-middleware-request-x-spoken-page");
}

describe("the address a request names its team by", () => {
  it("is a page's own path", () => {
    expect(handed("/crew-2/deDE/quests?q=1")).toBe("/crew-2/deDE/quests");
    expect(handed("/deDE/quests")).toBe("/deDE/quests");
  });

  it("is an API call's language and team, audio included", () => {
    expect(handed("/api/quests/search?lang=deDE&team=crew-2")).toBe("/crew-2/deDE");
    expect(handed("/api/quests/audio/quests/1.mp3?team=crew-2")).toBe("/crew-2/enUS");
    expect(handed("/api/quests/search?lang=deDE")).toBe("/deDE");
    expect(handed("/api/quests/search")).toBe("/enUS");
  });

  it("hands a page the address it was asked for, query included, and an API call none", () => {
    const rest = (url: string) =>
      middleware(new NextRequest(new URL(url, "http://x"))).headers.get("x-middleware-request-x-spoken-rest");
    expect(rest("/quests?q=1")).toBe("/quests?q=1");
    expect(rest("/crew-2/deDE/quests?q=1")).toBe("/crew-2/deDE/quests?q=1");
    expect(rest("/api/quests/search?lang=deDE")).toBe("");
  });

  it("is never the browser's own claim", () => {
    expect(handed("/api/quests/search?lang=deDE", { "x-spoken-page": "/crew-2/deDE" })).toBe("/deDE");
  });

  it("is read for pages and the API, not Next's files or the public folder's", () => {
    const matcher = new RegExp(`^${config.matcher[0].replace(/^\//, "\\/")}$`);
    for (const path of ["/quests", "/crew-2/deDE/quests", "/api/quests/search", "/api/quests/audio/quests/1.mp3"]) {
      expect(matcher.test(path), path).toBe(true);
    }
    for (const path of ["/_next/static/x.js", "/landing/hero.jpg", "/favicon.ico"]) {
      expect(matcher.test(path), path).toBe(false);
    }
  });
});
