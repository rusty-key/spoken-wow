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
const { effectsOf } = await import("./effects");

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
  it("reads a team's own effects and not another team's in the same language", async () => {
    await asSystem.query(`insert into "voice_effect" ("teamId", "lang", "key", "effects") values ($1, $2, 'scourge', 'lowshelf=120:-1.5'), ($3, $2, 'scourge', 'reverb=-20:60:0.35:3500')`, [a, lang, b]);
    expect(await effectsOf(a, lang)).toEqual({ scourge: "lowshelf=120:-1.5" });
    expect(await effectsOf(b, lang)).toEqual({ scourge: "reverb=-20:60:0.35:3500" });
  });

  it("refuses a key that is not lowercase words joined by hyphens", async () => {
    await expect(asSystem.query(`insert into "voice_effect" ("teamId", "lang", "key", "effects") values ($1, $2, 'Scourge Male', 'lowshelf=120:-1.5')`, [a, lang])).rejects.toThrow(/voice_effect_key_check/);
  });
});
