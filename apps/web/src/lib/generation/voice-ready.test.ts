import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  provider: "elevenlabs",
  keys: {} as Record<string, string>,
  rosters: {} as Record<string, { ids: Map<string, string>; error: string | null }>,
  pins: new Set<string>(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/api-key", () => ({ readApiKey: async (_user: string, provider: string) => state.keys[provider] ?? null }));
vi.mock("@/lib/voices/pins", () => ({ pinnedVoices: async () => state.pins }));
vi.mock("./preference", () => ({ readPreference: async () => ({ provider: state.provider }) }));
vi.mock("./speakers/for", () => ({
  speakerFrom: (provider: string) => ({ voices: async () => state.rosters[provider] }),
}));

const { knownRoster, missingVoiceFor, voicesFor, voicesUnreadResponse, VoicesUnread } = await import("./voice-ready");

const roster = (...names: string[]) => ({ ids: new Map(names.map((name) => [name, "id"])), error: null });

beforeEach(() => {
  state.provider = "elevenlabs";
  state.keys = { elevenlabs: "k" };
  state.rosters = { elevenlabs: roster("orc-male"), fish: roster("troll-male") };
  state.pins = new Set();
});

describe("voicesFor", () => {
  it("needs the narrator for a stage direction", async () => {
    const has = await voicesFor("u", "enUS");
    expect(has("Lok'tar.", "orc-male")).toBe(true);
    expect(has("<He nods.> Lok'tar.", "orc-male")).toBe(false);
    expect(has("Hey mon.", "troll-male")).toBe(false);
    expect(has("", "orc-male")).toBe(false);
  });

  it("asks fish.audio about a pinned voice, and only with a fish.audio key", async () => {
    state.pins = new Set(["troll-male", "orc-male"]);
    expect((await voicesFor("u", "enUS"))("Hey mon.", "troll-male")).toBe(false);
    state.keys.fish = "f";
    const has = await voicesFor("u", "enUS");
    expect(has("Hey mon.", "troll-male")).toBe(true);
    expect(has("Lok'tar.", "orc-male")).toBe(false);
  });

  it("follows the provider a batch is queued on", async () => {
    state.keys.fish = "f";
    expect((await voicesFor("u", "enUS", "fish"))("Hey mon.", "troll-male")).toBe(true);
  });

  it("refuses rather than answering that nothing is ready", async () => {
    state.rosters.elevenlabs = { ids: new Map(), error: "bad key" };
    await expect(voicesFor("u", "enUS")).rejects.toThrow(VoicesUnread);
    state.keys = {};
    const refused = await voicesFor("u", "enUS").catch(voicesUnreadResponse);
    expect((refused as Response).status).toBe(409);
    expect(() => voicesUnreadResponse(new Error("other"))).toThrow("other");
  });
});

describe("missingVoiceFor", () => {
  it("names a line whose narrator or marked voice is the missing one", async () => {
    const missing = await missingVoiceFor("u", "enUS");
    expect(missing("Lok'tar.", "orc-male")).toBe(false);
    expect(missing("<He nods.> Lok'tar.", "orc-male")).toBe(true);
    expect(missing("Aye. _gnome-male_ No!", "orc-male")).toBe(true);
    expect(missing("Hey mon.", "troll-male")).toBe(true);
  });

  it("asks fish.audio about a pinned voice", async () => {
    state.keys.fish = "f";
    state.pins = new Set(["troll-male", "orc-male"]);
    const missing = await missingVoiceFor("u", "enUS");
    expect(missing("Hey mon.", "troll-male")).toBe(false);
    expect(missing("Lok'tar.", "orc-male")).toBe(true);
  });

  it("misses nothing pinned without a fish.audio key, so queueing can ask for one", async () => {
    state.pins = new Set(["gnome-male"]);
    expect((await missingVoiceFor("u", "enUS"))("Hello.", "gnome-male")).toBe(false);
  });

  it("misses nothing when the voices cannot be read", async () => {
    state.rosters.elevenlabs = { ids: new Map(), error: "down" };
    expect(await knownRoster("u", "enUS")).toBeNull();
    expect((await missingVoiceFor("u", "enUS"))("Hey mon.", "troll-male")).toBe(false);
    state.keys = {};
    expect((await missingVoiceFor("u", "enUS"))("Hey mon.", "troll-male")).toBe(false);
  });
});
