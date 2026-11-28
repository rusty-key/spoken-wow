/** Against the real database: a slot's settings belong to its team, one row per slot. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { closeDb } = await import("@/lib/db");
const { asSystem, dropLang, dropTeam, newTeamIn, testUser, uniqueLang } = await import("@/lib/teams/testing");
const settings = await import("./sample-settings");

const VOICE = { stability: 0.8, similarity_boost: 0.5, style: 0.1, use_speaker_boost: false };

let lang: Awaited<ReturnType<typeof uniqueLang>>;
let other: Awaited<ReturnType<typeof uniqueLang>>;
let teams: string[] = [];
let user: Awaited<ReturnType<typeof testUser>>;

beforeAll(async () => {
  lang = await uniqueLang();
  other = await uniqueLang();
  teams = [await newTeamIn(lang, true), await newTeamIn(other, true)];
  user = await testUser("sample-settings");
});

afterAll(async () => {
  for (const team of teams) {
    await asSystem.query(`delete from "voice_design_setting" where "teamId" = $1`, [team]);
    await dropTeam(team);
  }
  await dropLang(lang);
  await dropLang(other);
  await user.cleanup();
  await closeDb();
});

describe("a slot's sample settings", () => {
  it("are kept per slot, replaced on a second save, and gone when cleared", async () => {
    expect(await settings.readSampleSettings(lang, "orc-male-shady")).toBeNull();
    await settings.writeSampleSettings(lang, "orc-male-shady", { modelId: "eleven_v3", voiceSettings: VOICE }, user.id);
    await settings.writeSampleSettings(lang, "orc-male-shady", { modelId: "eleven_multilingual_v2", voiceSettings: VOICE }, user.id);
    await settings.writeSampleSettings(lang, "orc-male-grunt", { modelId: "eleven_v3", voiceSettings: VOICE }, user.id);
    expect(await settings.readSampleSettings(lang, "orc-male-shady")).toEqual({ modelId: "eleven_multilingual_v2", voiceSettings: VOICE });
    expect(Object.keys(await settings.listSampleSettings(lang)).sort()).toEqual(["orc-male-grunt", "orc-male-shady"]);

    await settings.clearSampleSettings(lang, "orc-male-shady");
    expect(await settings.readSampleSettings(lang, "orc-male-shady")).toBeNull();
    expect(await settings.readSampleSettings(lang, "orc-male-grunt")).not.toBeNull();
  });

  it("are the team's: another language's team sees none of them", async () => {
    await settings.writeSampleSettings(lang, "troll-male-dark", { modelId: "eleven_v3", voiceSettings: VOICE }, user.id);
    expect(await settings.listSampleSettings(other)).toEqual({});
    expect(await settings.readSampleSettings(other, "troll-male-dark")).toBeNull();
  });
});

describe("parseSampleSettings", () => {
  it("keeps the model and voice settings, and nothing else", () => {
    expect(settings.parseSampleSettings({ modelId: "eleven_v3", voiceSettings: VOICE, seedStrategy: "npc", raceTags: {} })).toEqual({
      modelId: "eleven_v3",
      voiceSettings: VOICE,
    });
  });

  it.each([
    [{ voiceSettings: VOICE }, /modelId/],
    [{ modelId: "eleven_v3", voiceSettings: { ...VOICE, stability: 2 } }, /stability/],
    [{ modelId: "eleven_v3" }, /voiceSettings/],
  ])("refuses %j", (body, error) => {
    expect(() => settings.parseSampleSettings(body)).toThrow(error);
  });
});

describe("withOverride", () => {
  const own = { modelId: "eleven_v4", voiceSettings: { ...VOICE, stability: 0.4 }, seedStrategy: "npc" as const };

  it("puts the slot's model and voice settings over the voicer's, keeping the rest", () => {
    expect(settings.withOverride(own, { modelId: "eleven_v3", voiceSettings: VOICE })).toEqual({ modelId: "eleven_v3", voiceSettings: VOICE, seedStrategy: "npc" });
    expect(settings.withOverride(own, null)).toBe(own);
  });
});

describe("priced", () => {
  it("gives each settings its model's rate per character, keeping what else it carries", async () => {
    const all = await settings.priced([
      { modelId: "eleven_v3", voiceSettings: VOICE, slot: "a" },
      { modelId: "eleven_multilingual_v2", voiceSettings: VOICE, slot: "b" },
      { modelId: "eleven_v3", voiceSettings: VOICE, slot: "c" },
    ]);
    expect(all.map((entry) => entry.slot)).toEqual(["a", "b", "c"]);
    expect(all.every((entry) => typeof entry.rate === "number" && entry.rate > 0)).toBe(true);
    expect(all[0].rate).toBe(all[2].rate);
  });
});
