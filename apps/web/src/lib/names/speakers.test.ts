/**
 * Finding a speaker by name or id, against a real Postgres: the matching and order live in the query.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import { asSystem } from "@/lib/teams/testing";

import { searchSpeakers } from "./speakers";

// Ids far above any real entity's, so the rows are this test's alone.
const machine = "990000301";
const twin = "990000302";
const vendor = "990000303";
const ids = [machine, twin, vendor];

async function named(kind: string, entityId: string, name: string, lang = "enUS") {
  await asSystem.query(
    `insert into "entity_name" ("kind", "entityId", "lang", "version", "isCurrent", "origin", "name")
     values ($1, $2, $3, 1, true, 'extracted', $4)`,
    [kind, entityId, lang, name],
  );
}

beforeEach(async () => {
  await named("gameobject", machine, "The Testlematic 990");
  await named("gameobject", twin, "The Testlematic 990");
  await named("creature", vendor, "Testlematic Vendor 100%_");
  await named("quest", machine, "The Testlematic Quest");
  await named("creature", machine, "Die Testlematic", "deDE");
});
afterEach(async () => {
  await asSystem.query(`delete from "entity_name" where "entityId" = any($1::text[])`, [ids]);
});
afterAll(closeDb);

const found = async (q: string) => (await searchSpeakers("classic", q)).filter((match) => ids.includes(String(match.npcId)));

it("finds creatures, objects and items by part of their English name, never a quest", async () => {
  expect(await found("testlematic")).toEqual([
    { npcKind: "gameobject", npcId: 990000301, npcName: "The Testlematic 990" },
    { npcKind: "gameobject", npcId: 990000302, npcName: "The Testlematic 990" },
    { npcKind: "creature", npcId: 990000303, npcName: "Testlematic Vendor 100%_" },
  ]);
});

it("puts an exact id first", async () => {
  expect((await searchSpeakers("classic", twin))[0]).toEqual({ npcKind: "gameobject", npcId: 990000302, npcName: "The Testlematic 990" });
});

it("reads % and _ as themselves", async () => {
  expect((await found("100%_")).map((match) => match.npcId)).toEqual([990000303]);
  expect(await found("Test%Vendor")).toEqual([]);
});

it("answers nothing for an empty search", async () => {
  expect(await searchSpeakers("classic", "  ")).toEqual([]);
});
