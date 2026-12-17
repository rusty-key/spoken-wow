/**
 * Where players met NPCs, against a real Postgres: the vouching rule lives in the query.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { closeDb, db } from "@/lib/db";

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
  await db().query(`delete from "npc" where "npcKind" = 'creature' and "npcId" in ($1, $2)`, [thork, post]);
});

afterAll(async () => {
  await closeDb();
});

describe("sightings", () => {
  it("count a zone once enough uploaders agree on it", async () => {
    expect(VOUCHERS).toBe(2);
    await recordSightings([sighting(thork, [1413])], "user:a");
    expect((await confirmedSightings(fresh())).get(`creature:${thork}`)).toBeUndefined();
    await recordSightings([sighting(thork, [1413, 1411])], "ip:b");
    expect((await confirmedSightings(fresh())).get(`creature:${thork}`)).toEqual([1413]);
  });

  it("keep one uploader's file sent twice as one voice", async () => {
    expect(await recordSightings([sighting(post, [1411])], "user:a")).toBe(1);
    expect(await recordSightings([sighting(post, [1411])], "user:a")).toBe(0);
    expect((await confirmedSightings(fresh())).get(`creature:${post}`)).toBeUndefined();
  });

  it("drop a zone no list knows, and the world and continents", async () => {
    expect(await recordSightings([sighting(thork, [999_999, 947, 1414])], "user:a")).toBe(0);
  });

  it("offer a zone once vouched for, by name", async () => {
    await recordSightings([sighting(thork, [1450])], "user:a");
    await recordSightings([sighting(thork, [1450])], "user:b");
    const zones = await offeredZones(fresh());
    expect((await confirmedSightings(fresh())).get(`creature:${thork}`)).toEqual([1450]);
    expect(zones).toContainEqual({ uiMapID: 1450, name: "Moonglade" });
    expect(zones.map((zone) => zone.name)).toEqual([...zones.map((zone) => zone.name)].sort((a, b) => a.localeCompare(b)));
  });
});

describe("an NPC met with its body", () => {
  it("becomes a client npc row, and never over one that exists", async () => {
    await recordSightings([sighting(thork, [1411], { race: "orc", gender: "female" })], "a");
    await db().query(`update "npc" set "provenance" = 'moderator', "flavor" = 'shaman' where "npcId" = $1`, [thork]);
    await recordSightings([sighting(thork, [1411], { race: "troll", gender: "male" })], "b");
    const { rows } = await db().query(`select "race", "gender", "flavor", "provenance" from "npc" where "npcId" = $1`, [thork]);
    expect(rows).toEqual([{ race: "orc", gender: "female", flavor: "shaman", provenance: "moderator" }]);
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
