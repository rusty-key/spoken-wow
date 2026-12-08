/** Needs DATABASE_URL and migrations applied. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { asTeam } from "@/lib/teams/acting";
import { forgetTeams, type TeamId } from "@/lib/teams/store";
import { addMember, dropLang, dropTeam, newTeamIn, testUser, uniqueLang } from "@/lib/teams/testing";

import { visibleGrants } from "./listing";

const OWNER = { role: "admin", grants: [] };

let lang: Lang;
let a: TeamId;
let b: TeamId;
let inA: Awaited<ReturnType<typeof testUser>>;
let inB: Awaited<ReturnType<typeof testUser>>;

beforeAll(async () => {
  lang = await uniqueLang();
  a = await newTeamIn(lang, true, "test-listing-a");
  b = await newTeamIn(lang, false, "test-listing-b");
  inA = await testUser("test-listing-in-a");
  inB = await testUser("test-listing-in-b");
  await addMember(a, inA.id, lang, "edit");
  await addMember(b, inB.id, lang, "edit");
  forgetTeams();
});

afterAll(async () => {
  for (const team of [a, b]) await dropTeam(team);
  await inA.cleanup();
  await inB.cleanup();
  await dropLang(lang);
  await closeDb();
});

const holders = async (team: TeamId) =>
  (await asTeam(lang, team, () => visibleGrants(OWNER, new Map([[lang, team]]), [lang]))).map((grant) => grant.userId);

describe("visibleGrants for a site owner", () => {
  it("lists the members of the team the page is in, not every team of the language", async () => {
    expect(await holders(a)).toEqual([inA.id]);
    expect(await holders(b)).toEqual([inB.id]);
  });
});
