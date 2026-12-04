/** Needs DATABASE_URL and migrations applied. */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import type { Lang } from "@/lib/lang";

import { asTeam } from "./acting";
import { aiAllowedIn, aiLangs } from "./kind";
import { forgetTeams } from "./store";
import { dropTeam, newTeamIn, randomLang } from "./testing";

let lang: Lang;
let ai: string;
let va: string;

beforeEach(async () => {
  lang = randomLang();
  ai = await newTeamIn(lang, true, "kind-ai");
  va = await newTeamIn(lang, false, "kind-va", "va");
});

afterEach(async () => {
  for (const team of [ai, va]) await dropTeam(team);
  forgetTeams();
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
