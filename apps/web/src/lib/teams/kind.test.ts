/** Needs DATABASE_URL and migrations applied. */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import type { Lang } from "@/lib/lang";

import { asTeam } from "./acting";
import { aiAllowedIn, aiLangs } from "./kind";
import { forgetTeams } from "./store";
import { dropLang, dropTeam, newTeamIn, randomLang, uniqueLang } from "./testing";

let lang: Lang;
let teams: string[];
let ai: string;
let va: string;

// A real language row, dropped with its teams: a voice actor team left voicing a language makes
// every later test's site owner read who is acting there.
beforeEach(async () => {
  teams = [];
  lang = await uniqueLang();
  ai = await newTeamIn(lang, true, "kind-ai");
  teams.push(ai);
  va = await newTeamIn(lang, false, "kind-va", "va");
  teams.push(va);
});

afterEach(async () => {
  try {
    for (const team of teams) await dropTeam(team);
  } finally {
    await dropLang(lang);
    forgetTeams();
  }
});

afterAll(closeDb);

describe("aiAllowedIn", () => {
  it("is false while acting as a voice actor team", async () => {
    expect(await asTeam(lang, va, () => aiAllowedIn(lang))).toBe(false);
  });

  it("is true while acting as an AI team", async () => {
    expect(await asTeam(lang, ai, () => aiAllowedIn(lang))).toBe(true);
  });

  it("is true where there is no team to act as", async () => {
    expect(await asTeam(null, null, () => aiAllowedIn(randomLang()))).toBe(true);
  });
});

describe("aiLangs", () => {
  it("leaves out the language worked in as a voice actor team", async () => {
    expect(await asTeam(lang, va, () => aiLangs([lang, "deDE"]))).toEqual(["deDE"]);
    expect(await asTeam(lang, ai, () => aiLangs([lang, "deDE"]))).toEqual([lang, "deDE"]);
  });
});
