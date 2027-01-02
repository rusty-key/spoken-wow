import { beforeEach, expect, it, vi } from "vitest";

import { Roster } from "@/lib/voices/roster";

const requireOverride = vi.fn();
vi.mock("@/lib/generation/authz", () => ({ requireOverride }));
vi.mock("@/lib/voices/roster-store", () => ({
  loadRoster: async () =>
    new Roster({
      races: [{ key: "dryad", genders: [] }],
      flavors: [],
      voices: ["dryad", "narrator-male", "retired"].map((name) => ({ name, race: name, gender: "" })),
      assignments: [{ race: "dryad", gender: null, flavor: null, voice: "dryad" }],
    }),
}));

const { GET } = await import("./route");
const get = () => GET(new Request("http://localhost/api/quests/lines/override/voices?lang=enUS"));

beforeEach(() => requireOverride.mockReset());

it("lists the voices that speak, the narrator included, and not a retired one", async () => {
  requireOverride.mockResolvedValue({ lang: "enUS", session: {}, denied: null });
  expect(await (await get()).json()).toEqual({ voices: ["dryad", "narrator-male"] });
});

it("is closed to somebody who may not rewrite a line", async () => {
  requireOverride.mockResolvedValue({ lang: null, session: null, denied: new Response(null, { status: 403 }) });
  expect((await get()).status).toBe(403);
});
