/** Needs DATABASE_URL and migrations through 0113 applied. */
import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { readOverrides, writeOverride } from "@/lib/quests/overrides";
import { forgetReferences, listReferences } from "@/lib/voices/references";

import { asActor } from "./acting";
import { forgetTeams } from "./store";
import { addMember, asSystem, dropTeam, newTeamIn, randomLang, testUser } from "./testing";

let lang: Lang;
let tag: string;
let teamA: string;
let teamB: string;
let u: Awaited<ReturnType<typeof testUser>>;
let v: Awaited<ReturnType<typeof testUser>>;

beforeEach(async () => {
  tag = randomUUID().slice(0, 8);
  lang = randomLang();
  u = await testUser("test-memo-u");
  v = await testUser("test-memo-v");
  teamA = await newTeamIn(lang, true, "memo-a");
  teamB = await newTeamIn(lang, false, "memo-b");
  await addMember(teamB, u.id, lang, "regenerate");
  await addMember(teamA, v.id, lang, "regenerate");
});

afterEach(async () => {
  for (const team of [teamA, teamB]) {
    await asSystem.query(`delete from "fish_reference" where "teamId" = $1`, [team]);
    await asSystem.query(`delete from "line_override" where "teamId" = $1`, [team]);
    await asSystem.query(`delete from "activity" where "teamId" = $1`, [team]);
    await dropTeam(team);
  }
  await u.cleanup();
  await v.cleanup();
  forgetReferences(lang);
  forgetTeams();
});

afterAll(closeDb);

describe("memos of team data", () => {
  it("keeps one reference list per team", async () => {
    await asSystem.query(
      `insert into "fish_reference" ("teamId", "voice", "lang", "sample", "startSec", "endSec", "transcript", "clipHash")
       values ($1, 'memo-voice', $2, 's', 0, 15, 't', 'h')`,
      [teamA, lang],
    );
    expect([...(await asActor(v.id, () => listReferences(lang))).keys()]).toEqual(["memo-voice"]);
    expect([...(await asActor(u.id, () => listReferences(lang))).keys()]).toEqual([]);
  });

  it("keeps one override map per team", async () => {
    const file = `memo-${tag}.mp3`;
    await asActor(u.id, () => writeOverride(lang, file, "g:memo", "second team text", u.id));
    expect((await asActor(v.id, () => readOverrides(lang))).has(file)).toBe(false);
    expect((await asActor(u.id, () => readOverrides(lang))).has(file)).toBe(true);
    expect((await asActor(v.id, () => readOverrides(lang))).has(file)).toBe(false);
  });
});
