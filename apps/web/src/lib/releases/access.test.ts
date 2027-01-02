import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ released: false, game: "classic" }));
vi.mock("@/lib/features", async (original) => {
  const real = await original<typeof import("@/lib/features")>();
  return {
    ...real,
    seesFeature: (...args: Parameters<typeof real.seesFeature>) => state.released || real.seesFeature(...args),
    sourceReleased: (...args: Parameters<typeof real.sourceReleased>) => state.released || real.sourceReleased(...args),
  };
});
vi.mock("@/lib/teams/store", () => ({ gameOf: async () => state.game }));

import type { Capability, Viewer } from "@/lib/permissions";

import { releasableSections } from "./access";

const holding = (...capabilities: Capability[]) =>
  ({ role: "member", grants: capabilities.map((capability) => ({ lang: "enUS", capability })) }) as unknown as Viewer;
const siteAdmin = { role: "admin", grants: [] } as unknown as Viewer;
const PACKS = ["quests", "places", "readables", "bosses"];

beforeEach(() => {
  state.released = false;
  state.game = "classic";
});

describe("releasableSections", () => {
  it("offers the stories only to who works on them, until they are released", async () => {
    expect(await releasableSections(holding("admin"), "enUS")).toEqual(PACKS);
    expect(await releasableSections(holding("admin", "stories"), "enUS")).toEqual([...PACKS, "stories"]);
    expect(await releasableSections(siteAdmin, "enUS")).toEqual([...PACKS, "stories"]);
    state.released = true;
    expect(await releasableSections(holding("admin"), "enUS")).toEqual([...PACKS, "stories"]);
  });

  it("has no stories outside English and Classic, whoever asks", async () => {
    state.released = true;
    expect(await releasableSections(siteAdmin, "deDE")).toEqual(PACKS);
    state.game = "retail";
    expect(await releasableSections(siteAdmin, "enUS")).toEqual(PACKS);
  });
});
