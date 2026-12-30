/**
 * A team's pack is encoded with its own voice effects, never another team's in the same language.
 *
 * Needs DATABASE_URL and migrations through 0166 applied.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Lang } from "@/lib/lang";

vi.mock("server-only", () => ({}));

const { closeDb } = await import("@/lib/db");
const { asSystem, dropLang, dropTeam, newTeamIn, uniqueLang } = await import("@/lib/teams/testing");
const { encodingKeyFor } = await import("@/lib/takes/encode");

let lang: Lang;
let a: string;
let b: string;

beforeEach(async () => {
  lang = await uniqueLang();
  a = await newTeamIn(lang, true, "test-fx-a");
  b = await newTeamIn(lang, false, "test-fx-b");
});

afterEach(async () => {
  await asSystem.query(`delete from "voice_effect" where "lang" = $1`, [lang]);
  await dropTeam(a);
  await dropTeam(b);
  await dropLang(lang);
});

afterAll(closeDb);

describe("voice effects in the database", () => {
  const set = (team: string, effects: Record<string, string>) =>
    asSystem.query(
      `insert into "voice_effect" ("teamId", "lang", "key", "effects") select $1, $2, "key", "effects" from unnest($3::text[], $4::text[]) as t("key", "effects")`,
      [team, lang, Object.keys(effects), Object.values(effects)],
    );
  const keyOf = (team: string, voice: string | null, more: { narratorVoice?: string; origin?: string } = {}) =>
    encodingKeyFor(team, lang, { voice, origin: "generated", ...more });

  it("encodes a team's take with its own effects and not another team's in the same language", async () => {
    await set(a, { scourge: "lowshelf=120:-1.5" });
    await set(b, { scourge: "reverb=-20:60:0.35:3500" });
    expect(await keyOf(a, "scourge-male-dark")).toBe("ogg-q0-44k+lowshelf=120:-1.5");
    expect(await keyOf(b, "scourge-male-dark")).toBe("ogg-q0-44k+reverb=-20:60:0.35:3500");
  });

  it("takes a slot's own key over its race-gender, and that over its race", async () => {
    await set(a, { scourge: "reverb=-20:60:0.35:3500", "scourge-female": "lowshelf=120:-1.5", "scourge-female-warrior": "double=-15:8:18:27" });
    expect(await keyOf(a, "scourge-female-warrior")).toBe("ogg-q0-44k+double=-15:8:18:27");
    expect(await keyOf(a, "scourge-female-magic")).toBe("ogg-q0-44k+lowshelf=120:-1.5");
    expect(await keyOf(a, "scourge-male-dark")).toBe("ogg-q0-44k+reverb=-20:60:0.35:3500");
  });

  it("leaves a take as it was encoded before where no key is its voice's", async () => {
    await set(a, { orc: "lowshelf=120:-1.5" });
    expect(await keyOf(a, "orcish-male")).toBe("ogg-q0-44k");
    expect(await keyOf(a, null)).toBe("ogg-q0-44k");
  });

  it("leaves out an imported clip, and one a narrator shares with the voice", async () => {
    await set(a, { orc: "lowshelf=120:-1.5" });
    expect(await keyOf(a, "orc-male")).toBe("ogg-q0-44k+lowshelf=120:-1.5");
    expect(await keyOf(a, "orc-male", { origin: "imported" })).toBe("ogg-q0-44k");
    expect(await keyOf(a, "orc-male", { narratorVoice: "narrator" })).toBe("ogg-q0-44k");
  });

  it("refuses a key that is not lowercase words joined by hyphens", async () => {
    await expect(asSystem.query(`insert into "voice_effect" ("teamId", "lang", "key", "effects") values ($1, $2, 'Scourge Male', 'lowshelf=120:-1.5')`, [a, lang])).rejects.toThrow(/voice_effect_key_check/);
  });
});
