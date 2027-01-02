/**
 * Against a real Postgres, like lib/takes/store.test.ts: what is worth pinning here is SQL
 * -- the language filter with its every-language rows, the keyset cursor at microsecond
 * precision, a batch's takes folded out of the page, and an event rolling back with its
 * transaction -- and a mocked database would only echo the statements back.
 *
 * Every row is written by a user made for the run and filtered by them, so the test can
 * share a database with real activity.
 *
 * Needs DATABASE_URL and migration 0050 applied.
 */
import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const { actAs, closeDb, db } = await import("@/lib/db");
const { teamOf } = await import("@/lib/teams/store");
const { asSystem, ownTeam } = await import("@/lib/teams/testing");
const { activityActors, groupRows, isDay, listActivity, recordActivities, recordActivity } = await import("./store");

let actor: string;

beforeAll(async () => {
  try {
    await asSystem.query(`select 1 from "activity" limit 1`);
  } catch (error) {
    throw new Error(
      "store.test.ts needs a migrated database (migration 0050). Run:\n" +
        '  deploy/web/bin/migrate.sh "$PWD/apps/web"\n' +
        String(error),
    );
  }
});

beforeEach(async () => {
  actor = `activity-test-${randomUUID()}`;
  await asSystem.query(
    `insert into "user" ("id", "name", "email", "emailVerified") values ($1, 'Tester', $2, true)`,
    [actor, `${actor}@example.test`],
  );
});

afterEach(async () => {
  await asSystem.query(`delete from "activity" where "actorId" = $1`, [actor]);
  await asSystem.query(`delete from "user" where "id" = $1`, [actor]);
});

afterAll(async () => {
  await closeDb();
});

describe("listActivity", () => {
  it("shows a language's rows and the every-language ones, not another language's", async () => {
    await recordActivity({ kind: "ignore.set", lang: "deDE", actorId: actor, subject: "de", detail: {} });
    await recordActivity({ kind: "ignore.set", lang: null, actorId: actor, subject: "all", detail: {} });
    await recordActivity({ kind: "ignore.set", lang: "frFR", actorId: actor, subject: "fr", detail: {} });

    const { rows } = await listActivity({ lang: "deDE", actorId: actor });

    expect(rows.map((row) => row.subject).sort()).toEqual(["all", "de"]);
    expect(rows[0].actorName).toBe("Tester");
  });

  it("filters by category", async () => {
    await recordActivity({ kind: "ignore.set", lang: "deDE", actorId: actor, detail: {} });
    await recordActivity({ kind: "grant.added", lang: "deDE", actorId: actor, detail: { capability: "edit" } });

    const { rows } = await listActivity({ lang: "deDE", actorId: actor, category: "admin" });

    expect(rows.map((row) => row.kind)).toEqual(["grant.added"]);
  });

  it("pages through rows written in the same millisecond without skipping any", async () => {
    // One statement, so every row shares a transaction timestamp to the microsecond: the
    // id is all that orders them, which is the case a cursor rounded through a Date loses.
    await recordActivities(
      Array.from({ length: 5 }, (_, n) => ({
        kind: "ignore.set" as const,
        lang: "deDE" as const,
        actorId: actor,
        subject: String(n),
        detail: {},
      })),
    );

    const seen: string[] = [];
    let before;
    for (let guard = 0; guard < 10; guard++) {
      const page = await listActivity({ lang: "deDE", actorId: actor, limit: 2, before });
      seen.push(...page.rows.map((row) => row.subject!));
      if (!page.next) break;
      before = page.next;
    }

    expect(seen.sort()).toEqual(["0", "1", "2", "3", "4"]);
  });

  it("folds a batch's takes under the batch and counts them there", async () => {
    const batchId = randomUUID();
    await recordActivity({
      kind: "batch.queued",
      lang: "deDE",
      source: "places",
      actorId: actor,
      subject: batchId,
      detail: { batchId, count: 2 },
    });
    for (const version of [1, 2]) {
      await recordActivity({
        kind: "take.generated",
        lang: "deDE",
        source: "places",
        actorId: actor,
        subject: `1411/test-${version}`,
        detail: { version, batchId },
      });
    }
    await recordActivity({
      kind: "take.generated",
      lang: "deDE",
      source: "places",
      actorId: actor,
      subject: "1411/by-hand",
      detail: { version: 1 },
    });

    const { rows } = await listActivity({ lang: "deDE", actorId: actor });

    expect(rows.map((row) => row.kind).sort()).toEqual(["batch.queued", "take.generated"]);
    expect(rows.find((row) => row.kind === "batch.queued")?.takes).toBe(2);
    expect((await groupRows("deDE", "batch", batchId)).map((row) => row.subject).sort()).toEqual([
      "1411/test-1",
      "1411/test-2",
    ]);
  });

  it("folds a grouped clear of marks under its row, in its section", async () => {
    const groupId = randomUUID();
    await recordActivities([
      { kind: "marks.cleared", lang: "deDE", source: "quests", actorId: actor, detail: { groupId, count: 2 } },
      { kind: "take.acked", lang: "deDE", source: "quests", actorId: actor, subject: "a.mp3", detail: { groupId } },
      { kind: "take.acked", lang: "deDE", source: "quests", actorId: actor, subject: "b.mp3", detail: { groupId } },
    ]);
    await recordActivity({ kind: "take.acked", lang: "deDE", source: "quests", actorId: actor, subject: "c.mp3", detail: {} });

    const { rows } = await listActivity({ lang: "deDE", actorId: actor, source: "quests" });

    expect(rows.map((row) => row.kind).sort()).toEqual(["marks.cleared", "take.acked"]);
    expect(rows.find((row) => row.kind === "take.acked")?.subject).toBe("c.mp3");
    expect((await groupRows("deDE", "marks", groupId)).map((row) => row.subject).sort()).toEqual([
      "a.mp3",
      "b.mp3",
    ]);
  });

  it("folds the batches one Stop stopped under the press", async () => {
    const groupId = randomUUID();
    const [a, b, alone] = [randomUUID(), randomUUID(), randomUUID()];
    await recordActivities([
      {
        kind: "queue.stopped",
        lang: "deDE",
        source: "quests",
        actorId: actor,
        detail: { groupId, batches: 2, cancelled: 3, reason: "Stopped by Tester" },
      },
      { kind: "batch.stopped", lang: "deDE", source: "quests", actorId: actor, subject: a, detail: { batchId: a, cancelled: 1, groupId } },
      { kind: "batch.stopped", lang: "deDE", source: "quests", actorId: actor, subject: b, detail: { batchId: b, cancelled: 2, groupId } },
    ]);
    await recordActivity({ kind: "batch.stopped", lang: "deDE", actorId: actor, subject: alone, detail: { batchId: alone } });

    const { rows } = await listActivity({ lang: "deDE", actorId: actor });

    expect(rows.map((row) => row.kind).sort()).toEqual(["batch.stopped", "queue.stopped"]);
    expect(rows.find((row) => row.kind === "batch.stopped")?.subject).toBe(alone);
    expect((await groupRows("deDE", "stops", groupId)).map((row) => row.subject).sort()).toEqual([a, b].sort());
  });
});

/**
 * A batch is queued once and cuts takes for as long as the queue takes, so a day filter
 * has to find it by its takes as well as by when it was queued.
 */
describe("listActivity by day, with a batch that runs past midnight", () => {
  const DAY = "2026-03-10";
  let batchId: string;

  /** Move one of this test's rows to a time given relative to the start of DAY. */
  async function at(subject: string, offset: string) {
    await asSystem.query(
      `update "activity" set "at" = $3::date + $4::interval where "actorId" = $1 and "subject" = $2`,
      [actor, subject, DAY, offset],
    );
  }

  async function queue(offset: string, takes: Record<string, string>) {
    batchId = randomUUID();
    await recordActivity({
      kind: "batch.queued",
      lang: "deDE",
      source: "places",
      actorId: actor,
      subject: batchId,
      detail: { batchId, count: Object.keys(takes).length },
    });
    await at(batchId, offset);
    for (const [subject, cut] of Object.entries(takes)) {
      await recordActivity({
        kind: "take.generated",
        lang: "deDE",
        source: "places",
        actorId: actor,
        subject,
        detail: { version: 1, batchId },
      });
      await at(subject, cut);
    }
  }

  /** The batch's row as a day filter shows it, and what opening that row lists. */
  async function seen(range: { from?: string; to?: string }) {
    const { rows } = await listActivity({ lang: "deDE", actorId: actor, ...range });
    const row = rows.find((candidate) => candidate.kind === "batch.queued");
    const opened = await groupRows("deDE", "batch", batchId, range);
    return { row, opened: opened.map((take) => take.subject).sort() };
  }

  it("shows yesterday's batch on the day it cut a take, counting only that day's", async () => {
    await queue("-30 minutes", { "1411/before": "-20 minutes", "1411/after": "10 minutes" });

    for (const range of [{ from: DAY, to: DAY }, { from: DAY }]) {
      const { row, opened } = await seen(range);
      expect(row?.takes).toBe(1);
      expect(opened).toEqual(["1411/after"]);
    }
  });

  it("shows it up to a `to` day by when it was queued, counting that range's takes", async () => {
    await queue("-30 minutes", { "1411/before": "-20 minutes", "1411/after": "10 minutes" });

    const { row, opened } = await seen({ to: "2026-03-09" });

    expect(row?.takes).toBe(1);
    expect(opened).toEqual(["1411/before"]);
  });

  it("leaves out a batch that cut nothing in the range", async () => {
    await queue("-30 minutes", { "1411/before": "-20 minutes" });

    expect((await seen({ from: DAY, to: DAY })).row).toBeUndefined();
  });

  it("does not reach back past the queue's retention for a batch", async () => {
    await queue("-40 days", { "1411/late": "10 minutes" });

    expect((await seen({ from: DAY })).row).toBeUndefined();
  });
});

describe("account events", () => {
  beforeEach(async () => {
    await recordActivity({ kind: "user.banned", lang: null, actorId: actor, subject: "someone", detail: { banReason: "spam" } });
    await recordActivity({ kind: "ignore.set", lang: "deDE", actorId: actor, detail: {} });
  });

  it("are shown to a global admin", async () => {
    const { rows } = await listActivity({ lang: "deDE", actorId: actor, global: true });
    expect(rows.map((row) => row.kind).sort()).toEqual(["ignore.set", "user.banned"]);
  });

  it("are hidden from somebody who is admin in one language only", async () => {
    const { rows } = await listActivity({ lang: "deDE", actorId: actor });
    expect(rows.map((row) => row.kind)).toEqual(["ignore.set"]);
  });

  it("do not put their actor in a language admin's person filter", async () => {
    await asSystem.query(`delete from "activity" where "actorId" = $1 and "kind" = 'ignore.set'`, [actor]);

    expect((await activityActors("deDE")).map((person) => person.id)).not.toContain(actor);
    expect((await activityActors("deDE", true)).map((person) => person.id)).toContain(actor);
  });
});

describe("pack events", () => {
  beforeEach(async () => {
    await recordActivity({
      kind: "pack.rejected",
      lang: null,
      actorId: actor,
      subject: "some-pack",
      detail: { packId: "some-pack", version: "1.0.0", submissionId: "1", reason: "broken" },
    });
    await recordActivity({ kind: "ignore.set", lang: "deDE", actorId: actor, detail: {} });
  });

  it("are shown to a global admin", async () => {
    const { rows } = await listActivity({ lang: "deDE", actorId: actor, global: true });
    expect(rows.map((row) => row.kind).sort()).toEqual(["ignore.set", "pack.rejected"]);
  });

  it("are hidden from somebody who is admin in one language only", async () => {
    const { rows } = await listActivity({ lang: "deDE", actorId: actor });
    expect(rows.map((row) => row.kind)).toEqual(["ignore.set"]);
  });

  it("do not put their actor in a language admin's person filter", async () => {
    await asSystem.query(`delete from "activity" where "actorId" = $1 and "kind" = 'ignore.set'`, [actor]);

    expect((await activityActors("deDE")).map((person) => person.id)).not.toContain(actor);
    expect((await activityActors("deDE", true)).map((person) => person.id)).toContain(actor);
  });
});

describe("recordActivity", () => {
  it("rolls back with the transaction it was written in", async () => {
    const client = await db().connect();
    try {
      await client.query("begin");
      await actAs(client, await teamOf("deDE"));
      await recordActivity({ kind: "ignore.set", lang: "deDE", actorId: actor, detail: {} }, client);
      await client.query("rollback");
    } finally {
      client.release();
    }

    const { rows } = await listActivity({ lang: "deDE", actorId: actor });
    expect(rows).toEqual([]);
  });

  it("does not throw outside a transaction when the row cannot be written", async () => {
    // An actor that is no user breaks the foreign key: the act it describes must not fail.
    await expect(
      recordActivity({ kind: "ignore.set", lang: "deDE", actorId: `missing-${randomUUID()}`, detail: {} }),
    ).resolves.toBeUndefined();
  });
});

describe("an act's team", () => {
  const teamsOf = async () =>
    (await asSystem.query<{ lang: string | null; teamId: string | null }>(
      `select "lang", "teamId" from "activity" where "actorId" = $1 order by "lang" nulls first`,
      [actor],
    )).rows;

  it("is none for an act on every language", async () => {
    await recordActivity({ kind: "ignore.set", lang: null, actorId: actor, detail: {} });
    expect(await teamsOf()).toEqual([{ lang: null, teamId: null }]);
  });

  it("is each act's language's, in one call", async () => {
    const german = await ownTeam("deDE");
    try {
      await recordActivities([
        { kind: "ignore.set", lang: null, actorId: actor, detail: {} },
        { kind: "ignore.set", lang: "deDE", actorId: actor, detail: {} },
        { kind: "ignore.set", lang: "enUS", actorId: actor, detail: {} },
      ]);
      const { teamOf } = await import("@/lib/teams/store");
      expect(await teamsOf()).toEqual([
        { lang: null, teamId: null },
        { lang: "deDE", teamId: german.team },
        { lang: "enUS", teamId: await teamOf("enUS") },
      ]);
      expect((await listActivity({ lang: "deDE", actorId: actor })).rows.map((row) => row.lang)).toEqual([
        "deDE",
        null,
      ]);
    } finally {
      await asSystem.query(`delete from "activity" where "actorId" = $1`, [actor]);
      await german.restore();
    }
  });
  it("is the acting team's in a language of several teams, else the event's, else none", async () => {
    const { asTeam } = await import("@/lib/teams/acting");
    const { dropLang, dropTeam, newTeamIn, uniqueLang } = await import("@/lib/teams/testing");
    const lang = await uniqueLang();
    const a = await newTeamIn(lang, false, "test-activity-a");
    const b = await newTeamIn(lang, false, "test-activity-b");
    try {
      await asTeam(lang, b, () => recordActivity({ kind: "ignore.set", lang, actorId: actor, subject: "acting", detail: {} }));
      await recordActivity({ kind: "ignore.set", lang, actorId: actor, subject: "event", detail: {}, team: a });
      await recordActivity({ kind: "ignore.set", lang, actorId: actor, subject: "outsider", detail: {} });
      const { rows } = await asSystem.query<{ subject: string; teamId: string | null }>(
        `select "subject", "teamId" from "activity" where "actorId" = $1 order by "subject"`,
        [actor],
      );
      expect(rows).toEqual([
        { subject: "acting", teamId: b },
        { subject: "event", teamId: a },
        { subject: "outsider", teamId: null },
      ]);
    } finally {
      await asSystem.query(`delete from "activity" where "actorId" = $1`, [actor]);
      for (const team of [a, b]) await dropTeam(team);
      await dropLang(lang);
    }
  });
});

describe("isDay", () => {
  it("takes a real calendar day and nothing else", () => {
    expect(["2026-03-10", "2024-02-29", "0001-01-01"].every(isDay)).toBe(true);
    expect(["2026-02-30", "2025-02-29", "2026-13-01", "0000-01-01", "2026-3-10", "", undefined].some(isDay)).toBe(false);
  });
});

describe("story events", () => {
  beforeEach(() => recordActivity({ kind: "text.edited", lang: "deDE", source: "stories", actorId: actor, subject: "some-story", detail: { version: 1 } }));

  it("are for a global admin only while stories are not released", async () => {
    const kinds = async (global: boolean) => (await listActivity({ lang: "deDE", actorId: actor, global })).rows.map((row) => row.kind);
    expect(await kinds(true)).toEqual(["text.edited"]);
    expect(await kinds(false)).toEqual([]);
    expect((await activityActors("deDE")).map((person) => person.id)).not.toContain(actor);
  });

  it("take a release of the stories' pack with them", async () => {
    await recordActivity({ kind: "release.started", lang: "deDE", actorId: actor, detail: { section: "stories" } });
    await recordActivity({ kind: "release.started", lang: "deDE", actorId: actor, detail: { section: "quests" } });
    const sections = async (global: boolean) =>
      (await listActivity({ lang: "deDE", actorId: actor, global })).rows.map((row) => row.detail.section).filter(Boolean).sort();
    expect(await sections(true)).toEqual(["quests", "stories"]);
    expect(await sections(false)).toEqual(["quests"]);
  });

  it("stay hidden when a Stop that also stopped quests is opened", async () => {
    const groupId = randomUUID();
    const stopped = (source: "quests" | "stories") =>
      ({ kind: "batch.stopped", lang: "deDE", source, actorId: actor, subject: source, detail: { batchId: randomUUID(), cancelled: 1, groupId } }) as const;
    await recordActivities([stopped("quests"), stopped("stories")]);

    const opened = async (global: boolean) => (await groupRows("deDE", "stops", groupId, { global })).map((row) => row.subject).sort();
    expect(await opened(true)).toEqual(["quests", "stories"]);
    expect(await opened(false)).toEqual(["quests"]);
  });
});
