/** Needs DATABASE_URL and migrations applied. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { asTeam } from "@/lib/teams/acting";
import { forgetTeams, type TeamId } from "@/lib/teams/store";
import { addMember, asSystem, dropLang, dropTeam, newTeamIn, testUser, uniqueLang } from "@/lib/teams/testing";

import { visibleGrants } from "./listing";

const OWNER = { role: "admin", grants: [] };

let lang: Lang;
let a: TeamId;
let b: TeamId;
let inA: Awaited<ReturnType<typeof testUser>>;
let inB: Awaited<ReturnType<typeof testUser>>;
let maintainer: Awaited<ReturnType<typeof testUser>>;

beforeAll(async () => {
  lang = await uniqueLang();
  a = await newTeamIn(lang, true, "test-listing-a");
  b = await newTeamIn(lang, false, "test-listing-b");
  inA = await testUser("test-listing-in-a");
  inB = await testUser("test-listing-in-b");
  await addMember(a, inA.id, lang, "edit");
  await addMember(b, inB.id, lang, "edit");
  maintainer = await testUser("test-listing-text");
  await asSystem.query(
    `insert into "language_grant" ("userId", "lang", "capability", "grantedBy") values ($1, $2, 'edit', $1)`,
    [maintainer.id, lang],
  );
  forgetTeams();
});

afterAll(async () => {
  for (const team of [a, b]) await dropTeam(team);
  await inA.cleanup();
  await inB.cleanup();
  await dropLang(lang);
  await maintainer.cleanup();
  await closeDb();
});

const holders = async (team: TeamId) =>
  (await asTeam(lang, team, () => visibleGrants(OWNER, new Map([[lang, team]]), [lang]))).map((grant) => grant.userId);

describe("visibleGrants for a site owner", () => {
  it("lists the members of the team the page is in, not every team of the language", async () => {
    expect((await holders(a)).filter((id) => id !== maintainer.id)).toEqual([inA.id]);
    expect((await holders(b)).filter((id) => id !== maintainer.id)).toEqual([inB.id]);
  });
});

describe("visibleGrants for a team admin", () => {
  const adminOf = (teamKind: "ai" | "va") => ({ role: null, grants: [{ lang, capability: "admin" as const, teamKind }] });
  const seen = async (teamKind: "ai" | "va") =>
    (await asTeam(lang, a, () => visibleGrants(adminOf(teamKind), new Map([[lang, a]]), [lang]))).map((grant) => grant.userId);

  it("shows the text maintainers to an AI team's admin, not to a voice actor team's", async () => {
    expect(await seen("ai")).toContain(maintainer.id);
    expect(await seen("va")).not.toContain(maintainer.id);
  });
});
