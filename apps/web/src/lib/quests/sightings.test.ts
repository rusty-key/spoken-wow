/**
 * Where players met NPCs, against a real Postgres: the vouching rule lives in the query.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { closeDb, db } from "@/lib/db";
import { listBodySuggestions } from "@/lib/npc/suggestions";

import { confirmedSightings, offeredZones, recordSightings, uploaderOf, VOUCHERS } from "./sightings";

// Ids far above any real creature's, so the rows are this test's alone.
const thork = 990_000_001;
const post = 990_000_002;
let clock = Date.now();
// confirmedSightings keeps a minute; each read here is a minute after the last.
const fresh = () => (clock += 120_000);
const sighting = (npcId: number, zones: number[], body: { race: string; gender: string } | null = null) =>
  ({ npcType: "creature" as const, npcId, zones, locale: null, name: null, body });

afterEach(async () => {
  await db().query(`delete from "npc_sighting" where "npcId" in ($1, $2)`, [thork, post]);
  await db().query(`delete from "entity_name" where "kind" = 'creature' and "entityId" = $1`, [String(thork)]);
  await db().query(`delete from "npc" where "npcKind" = 'creature' and "npcId" in ($1, $2)`, [thork, post]);
});

afterAll(async () => {
  await closeDb();
});

describe("sightings", () => {
  it("count a zone once enough uploaders agree on it", async () => {
    expect(VOUCHERS).toBe(2);
    await recordSightings("classic", [sighting(thork, [1413])], "user:a");
    expect((await confirmedSightings("classic", fresh())).get(`creature:${thork}`)).toBeUndefined();
    await recordSightings("classic", [sighting(thork, [1413, 1411])], "ip:b");
    expect((await confirmedSightings("classic", fresh())).get(`creature:${thork}`)).toEqual([1413]);
  });

  it("keep one uploader's file sent twice as one voice", async () => {
    expect(await recordSightings("classic", [sighting(post, [1411])], "user:a")).toBe(1);
    expect(await recordSightings("classic", [sighting(post, [1411])], "user:a")).toBe(0);
    expect((await confirmedSightings("classic", fresh())).get(`creature:${post}`)).toBeUndefined();
  });

  it("drop a zone no list knows, and the world and continents", async () => {
    expect(await recordSightings("classic", [sighting(thork, [999_999, 947, 1414])], "user:a")).toBe(0);
  });

  it("offer a zone once vouched for, by name", async () => {
    await recordSightings("classic", [sighting(thork, [1450])], "user:a");
    await recordSightings("classic", [sighting(thork, [1450])], "user:b");
    const zones = await offeredZones("classic", fresh());
    expect((await confirmedSightings("classic", fresh())).get(`creature:${thork}`)).toEqual([1450]);
    expect(zones).toContainEqual({ uiMapID: 1450, name: "Moonglade" });
    expect(zones.map((zone) => zone.name)).toEqual([...zones.map((zone) => zone.name)].sort((a, b) => a.localeCompare(b)));
  });
});

describe("an NPC met with its body", () => {
  const suggested = async () =>
    (await db().query(`select "race", "sex"::int as "sex", "status" from "npc_body_suggestion" where "npcId" = $1 order by "id"`, [thork])).rows;
  const answer = async () =>
    (await db().query(`select "race", "gender", "provenance" from "npc" where "npcId" = $1`, [thork])).rows;

  it("has the body suggested, and no answer until someone decides", async () => {
    await recordSightings("classic", [sighting(thork, [1411], { race: "orc", gender: "female" })], "a");
    await recordSightings("classic", [sighting(thork, [1411], { race: "orc", gender: "female" })], "b");
    expect(await answer()).toEqual([{ race: null, gender: null, provenance: "client" }]);
    expect(await suggested()).toEqual([{ race: "orc", sex: 3, status: "new" }]);
    expect((await listBodySuggestions("classic")).filter((row) => row.npcId === thork)).toMatchObject([
      { race: "orc", gender: "female", current: { race: null, gender: null, flavor: null }, evidence: [] },
    ]);
  });

  const named = (name: string, locale: string, body: { race: string; gender: string } | null = null) =>
    ({ ...sighting(thork, [1411], body), name, locale });
  const suggestedName = async () =>
    (await listBodySuggestions("classic")).find((row) => row.npcId === thork)?.suggestedName;

  it("has its name suggested, in English once an English client sends it", async () => {
    await recordSightings("classic", [named("Donnerfaust", "deDE", { race: "orc", gender: "male" })], "a");
    expect(await suggestedName()).toEqual({ name: "Donnerfaust", lang: "deDE" });
    await recordSightings("classic", [named("Thunderfist", "enGB")], "b");
    expect(await suggestedName()).toEqual({ name: "Thunderfist", lang: "enUS" });
    await recordSightings("classic", [named("Vandal", "enUS")], "c");
    expect(await suggestedName()).toEqual({ name: "Thunderfist", lang: "enUS" });
    const { rows } = await db().query(`select 1 from "entity_name" where "entityId" = $1`, [String(thork)]);
    expect(rows).toEqual([]);
  });

  it("names a suggestion that was already waiting without one", async () => {
    await recordSightings("classic", [sighting(thork, [1411], { race: "orc", gender: "male" })], "a");
    expect(await suggestedName()).toBeNull();
    await recordSightings("classic", [named("Thunderfist", "enUS", { race: "orc", gender: "male" })], "b");
    expect(await suggestedName()).toEqual({ name: "Thunderfist", lang: "enUS" });
  });

  it("suggests nothing for an NPC that has a body, nor a body Spoken has no type for", async () => {
    await recordSightings("classic", [sighting(thork, [1411], { race: "notarace", gender: "male" })], "a");
    expect(await answer()).toEqual([]);
    await db().query(
      `insert into "npc" ("npcKind", "npcId", "race", "gender", "provenance") values ('creature', $1, 'orc', 'female', 'moderator')`,
      [thork],
    );
    await recordSightings("classic", [sighting(thork, [1411], { race: "troll", gender: "male" })], "b");
    expect(await answer()).toEqual([{ race: "orc", gender: "female", provenance: "moderator" }]);
    expect(await suggested()).toEqual([]);
  });
});

describe("uploaderOf", () => {
  it("names the account, else the install, else this upload alone", () => {
    expect(uploaderOf({ userId: "u1", installId: "i1" })).toBe("user:u1");
    expect(uploaderOf({ userId: null, installId: "i1" })).toBe("install:i1");
    const anonymous = uploaderOf({ userId: null, installId: null });
    expect(anonymous).toMatch(/^upload:[0-9a-f-]{36}$/);
    expect(uploaderOf({ userId: null, installId: null })).not.toBe(anonymous);
  });
});
