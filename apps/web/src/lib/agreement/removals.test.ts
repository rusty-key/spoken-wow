/**
 * The owed-removals list against a real Postgres: "live" is whose recording is newest and kept,
 * which only the rows can say.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import { asSystem, testUser } from "@/lib/teams/testing";

import { withdrawals } from "./removals";
import { REMOVAL_DAYS } from "./text";

let actor: Awaited<ReturnType<typeof testUser>>;
let other: Awaited<ReturnType<typeof testUser>>;
let team: string;
const FILE = `removals-test-${Math.random().toString(36).slice(2, 8)}`;

async function record(file: string, version: number, by: string, deleted = false) {
  await asSystem.query(
    `insert into "recording" ("source", "lang", "file", "version", "format", "archiveFile", "bytes", "durationSec",
                              "credit", "createdBy", "teamId", "deletedAt")
     values ('quests', 'enUS', $1, $2, 'ogg', 'x.ogg', 1, 1, 'c', $3, $4, $5)`,
    [file, version, by, team, deleted ? new Date() : null],
  );
}

async function agreement(userId: string, withdrawn: boolean) {
  await asSystem.query(
    `insert into "actor_agreement" ("userId", "version", "textSha256", "signed", "legalName", "creditName", "email",
                                    "adult", "withdrawnAt", "withdrawNote")
     values ($1, 'v', $2, '[]', 'Legal', 'Credit', 'e@example.invalid', true, $3, $4)`,
    [userId, "a".repeat(64), withdrawn ? new Date("2026-12-01T00:00:00Z") : null, withdrawn ? "drop my name" : null],
  );
}

function mine() {
  return withdrawals().then((rows) => rows.find((row) => row.userId === actor.id));
}

beforeAll(async () => {
  actor = await testUser("removals-actor");
  other = await testUser("removals-other");
  team = (await asSystem.query(`select "id" from "team" where "slug" = 'english'`)).rows[0].id;
});

beforeEach(async () => {
  await asSystem.query(`delete from "recording" where "file" like $1`, [`${FILE}%`]);
  await asSystem.query(`delete from "actor_agreement" where "userId" = any($1)`, [[actor.id, other.id]]);
});

afterAll(async () => {
  await asSystem.query(`delete from "recording" where "file" like $1`, [`${FILE}%`]);
  await asSystem.query(`delete from "actor_agreement" where "userId" = any($1)`, [[actor.id, other.id]]);
  await actor.cleanup();
  await other.cleanup();
  await closeDb();
});

describe("withdrawals", () => {
  it("counts the files whose newest kept recording is the withdrawn actor's, and the deadline", async () => {
    await agreement(actor.id, true);
    await record(`${FILE}-a`, 1, actor.id);
    await record(`${FILE}-b`, 1, actor.id);
    await record(`${FILE}-b`, 2, other.id);
    await record(`${FILE}-c`, 1, actor.id, true);

    const row = await mine();
    expect(row).toMatchObject({ liveRecordings: 1, note: "drop my name", creditName: "Credit" });
    expect(new Date(row!.dueAt).getTime() - new Date(row!.withdrawnAt).getTime()).toBe(REMOVAL_DAYS * 86_400_000);
  });

  it("owes nothing once their recordings are removed", async () => {
    await agreement(actor.id, true);
    await record(`${FILE}-a`, 1, actor.id, true);
    expect((await mine())?.liveRecordings).toBe(0);
  });

  it("leaves out an actor who accepted again", async () => {
    await agreement(actor.id, true);
    await agreement(actor.id, false);
    await record(`${FILE}-a`, 1, actor.id);
    expect(await mine()).toBeUndefined();
  });
});
