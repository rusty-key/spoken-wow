import { beforeEach, expect, it, vi } from "vitest";

import { can, canGrant, type Capability, type Viewer } from "@/lib/permissions";

const released = vi.hoisted(() => ({ stories: false }));
vi.mock("@/lib/features", () => ({
  seesFeature: (role: string | null) => released.stories || role === "admin",
}));

import { mayWorkOnStories } from "./access";

beforeEach(() => {
  released.stories = false;
});

const SITE_ADMIN: Viewer = { role: "admin", grants: [] };
const holder = (capability: Capability, lang = "enUS"): Viewer => ({ role: "member", grants: [{ lang, capability }] });

it.each<[string, Viewer | null, boolean, boolean]>([
  ["a site admin", SITE_ADMIN, true, true],
  ["a story writer", holder("stories"), true, true],
  ["a text maintainer", holder("text"), false, true],
  ["a text maintainer of another language", holder("text", "deDE"), false, false],
  ["a team admin", holder("admin"), false, false],
  ["somebody who regenerates", holder("regenerate"), false, false],
  ["somebody signed out", null, false, false],
])("%s: %#", (_who, viewer, before, after) => {
  expect(mayWorkOnStories(viewer, "enUS")).toBe(before);
  released.stories = true;
  expect(mayWorkOnStories(viewer, "enUS")).toBe(after);
});

it("gives a story writer no other grant", () => {
  expect((["text", "edit", "regenerate", "admin"] as const).filter((each) => can(holder("stories"), each, "enUS"))).toEqual([]);
});

it("is given by a site admin only, in an English Classic team", () => {
  expect(canGrant(SITE_ADMIN, "stories", "enUS", false)).toBe(true);
  expect(canGrant(SITE_ADMIN, "stories", "deDE", false)).toBe(false);
  expect(canGrant(SITE_ADMIN, "stories", "enUS", false, "ai", "retail")).toBe(false);
  for (const each of ["admin", "stories", "text"] as const) {
    expect(canGrant(holder(each), "stories", "enUS", true)).toBe(false);
  }
});
