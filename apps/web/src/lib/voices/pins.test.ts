/** Needs DATABASE_URL and migrations applied. */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { asActor } from "@/lib/teams/acting";
import { forgetTeams } from "@/lib/teams/store";
import { addMember, asSystem, dropTeam, newTeamIn, randomLang, testUser } from "@/lib/teams/testing";

import { pinnedVoices, savePin } from "./pins";
import { deleteReference } from "./references";

const VOICE = "narrator-male";

let lang: Lang;
let team: string;
let otherTeam: string;
let u: Awaited<ReturnType<typeof testUser>>;
let v: Awaited<ReturnType<typeof testUser>>;
let outsider: Awaited<ReturnType<typeof testUser>>;

const reference = (teamId: string) =>
  asSystem.query(
    `insert into "fish_reference" ("teamId", "voice", "lang", "sample", "startSec", "endSec", "transcript", "clipHash")
     values ($1, $2, $3, 's', 0, 15, 't', 'h')`,
    [teamId, VOICE, lang],
  );
const pins = async (user: { id: string }) => [...(await asActor(user.id, () => pinnedVoices(lang, user.id)))];
const pin = (user: { id: string }, on: boolean, voice = VOICE) =>
  asActor(user.id, () => savePin(voice, lang, user.id, on));

beforeEach(async () => {
  lang = randomLang();
  u = await testUser("test-pins-u");
  v = await testUser("test-pins-v");
  outsider = await testUser("test-pins-outsider");
  team = await newTeamIn(lang, true, "pins-a");
  otherTeam = await newTeamIn(lang, false, "pins-b");
  await addMember(team, u.id, lang, "regenerate");
  await addMember(team, v.id, lang, "regenerate");
  await addMember(otherTeam, outsider.id, lang, "regenerate");
  await reference(team);
});

afterEach(async () => {
  for (const each of [team, otherTeam]) {
    await asSystem.query(`delete from "fish_reference" where "teamId" = $1`, [each]);
    await asSystem.query(`delete from "activity" where "teamId" = $1`, [each]);
    await dropTeam(each);
  }
  for (const user of [u, v, outsider]) await user.cleanup();
  forgetTeams();
});

afterAll(closeDb);

describe("a pin", () => {
  it("is its owner's alone", async () => {
    expect(await pin(u, true)).toBe(true);
    expect(await pins(u)).toEqual([VOICE]);
    expect(await pins(v)).toEqual([]);

    // Unpinning it for oneself leaves the other person's.
    expect(await pin(v, false)).toBe(true);
    expect(await pins(u)).toEqual([VOICE]);

    expect(await pin(u, false)).toBe(true);
    expect(await pins(u)).toEqual([]);
  });

  it("may be set twice", async () => {
    await pin(u, true);
    expect(await pin(u, true)).toBe(true);
    expect(await pins(u)).toEqual([VOICE]);
  });

  it("needs a reference in the person's own team", async () => {
    expect(await pin(u, true, "no-such-slot")).toBe(false);
    expect(await pin(outsider, true)).toBe(false);
    expect(await pins(outsider)).toEqual([]);
  });

  it("goes with the reference", async () => {
    await pin(u, true);
    await asActor(u.id, () => deleteReference(VOICE, lang, u.id));
    expect(await pins(u)).toEqual([]);
  });

  it("follows the reference to another team", async () => {
    await pin(u, true);
    await asSystem.query(`update "fish_reference" set "teamId" = $2 where "teamId" = $1`, [team, otherTeam]);
    const { rows } = await asSystem.query(`select "teamId" from "voice_pin" where "userId" = $1`, [u.id]);
    expect(rows).toEqual([{ teamId: otherTeam }]);
  });
});
