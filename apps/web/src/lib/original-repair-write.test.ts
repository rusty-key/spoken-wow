/**
 * Runs in a real Postgres, in transactions that are always rolled back.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import type { PoolClient } from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { ALL_TEAMS, closeDb, withTeam } from "@/lib/db";
import { spokenHash } from "@/lib/generation/spoken-hash";
import { MOVED, undoMoves, writeMoves, type Move, type MoveOverride, type Section } from "@/lib/original-repair-write";

const LANG = "koKR";
const BEFORE = "[calm] 가시오.";
const AFTER = "가시오.";
const HASH = spokenHash(AFTER);

afterAll(closeDb);

const rolledBack = new Error("rolled back");
async function trial(work: (client: PoolClient, team: string) => Promise<void>): Promise<void> {
  await withTeam(ALL_TEAMS, async (client) => {
    const { rows } = await client.query<{ id: string }>(`select "id" from "team" order by "createdAt" limit 1`);
    await work(client, rows[0].id);
    throw rolledBack;
  }).catch((error) => {
    if (error !== rolledBack) throw error;
  });
}

const INSERT: Record<string, string> = {
  quests: `insert into "quest_line" ("lineId", "lang", "version", "isCurrent", "origin", "source", "fileName", "text", "originalText", "localeText")
           values ($1, '${LANG}', 3, true, 'contributed', 'accept', $1, $2, 'Go.', 'kept')`,
  readables: `insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text") values ($1, '${LANG}', 3, true, 'contributed', 'kept', $2)`,
  places: `insert into "lore_line" ("lineId", "lang", "version", "isCurrent", "origin", "mapID", "kind", "name", "full", "short")
           values ($1, '${LANG}', 3, true, 'translated', 1, 'zone', 'kept', $2, $2)`,
};
const SHAPE: Record<string, { table: string; text: string; kept: string }> = {
  quests: { table: "quest_line", text: "text", kept: "localeText" },
  readables: { table: "book_line", text: "text", kept: "title" },
  places: { table: "lore_line", text: "full", kept: "name" },
};

const move = (section: Section, lineId: string, overrides: MoveOverride[]): Move => ({
  lineId, variant: section === "quests" ? 0 : null, before: BEFORE, after: AFTER,
  short: section === "places" ? AFTER : null, generatable: true, skipReason: null, overrides,
});
const written = (teamId: string, key: string): MoveOverride => ({ teamId, key, text: BEFORE, originalHash: HASH, spokenHashes: ["one", "two"], was: null });

async function versions(client: PoolClient, section: Section, lineId: string) {
  const { table, text, kept } = SHAPE[section];
  return (await client.query(
    `select "version", "isCurrent", "origin", "${text}" as "text", "${kept}" as "kept", "note" from "${table}" where "lineId" = $1 and "lang" = $2 order by "version"`,
    [lineId, LANG],
  )).rows;
}
const overridesOf = async (client: PoolClient, lineId: string) =>
  (await client.query(
    `select "text", "originalHash", "spokenHashes" from "line_override" where "lang" = $1 and "lineId" = $2
     union all select "text", "originalHash", "spokenHashes" from "text_override" where "lang" = $1 and "lineId" = $2`,
    [LANG, lineId],
  )).rows;
const setOverride = (client: PoolClient, team: string, lineId: string, text: string, hash: string) =>
  client.query(`insert into "line_override" ("teamId", "lang", "file", "lineId", "text", "originalHash") values ($1, $2, $3, $3, $4, $5)`, [team, LANG, lineId, text, hash]);

describe.each(["quests", "readables", "places"] as const)("moving a direction in %s", (section) => {
  it("adds a version, writes the override, and undoes both", () =>
    trial(async (client, team) => {
      const id = `test-move-${section}`;
      await client.query(INSERT[section], [id, BEFORE]);
      const was = await versions(client, section, id);
      const result = await writeMoves(client, section, LANG, [move(section, id, [written(team, id)])], []);

      expect(await versions(client, section, id)).toEqual([
        { ...was[0], isCurrent: false },
        { version: 4, isCurrent: true, origin: "edited", text: AFTER, kept: "kept", note: MOVED },
      ]);
      expect(await overridesOf(client, id)).toEqual([{ text: BEFORE, originalHash: HASH, spokenHashes: ["one", "two"] }]);

      // As the script keeps it, in a file.
      expect(await undoMoves(client, JSON.parse(JSON.stringify(result)))).toEqual({ lines: 1, overrides: 1, captions: 0 });
      expect((await versions(client, section, id))[0]).toEqual(was[0]);
      expect(await overridesOf(client, id)).toEqual([]);
    }));
});

describe("what somebody changed", () => {
  it("is left alone when it changed after the plan", () =>
    trial(async (client, team) => {
      for (const id of ["test-move-a", "test-move-b", "test-move-c"]) await client.query(INSERT.quests, [id, id.endsWith("a") ? "새 글." : BEFORE]);
      await setOverride(client, team, "test-move-b", "내 글.", "theirs");
      const ids = ["test-move-a", "test-move-b", "test-move-c"];
      const result = await writeMoves(client, "quests", LANG, ids.map((id) => move("quests", id, [written(team, id)])), []);

      expect(result.skipped).toEqual(["test-move-a", "test-move-b"]);
      expect(result.lines).toHaveLength(1);
      expect(await versions(client, "quests", "test-move-a")).toHaveLength(1);
      expect(await overridesOf(client, "test-move-a")).toEqual([]);
      expect(await overridesOf(client, "test-move-b")).toMatchObject([{ text: "내 글.", originalHash: "theirs" }]);
    }));

  it("is left alone when it changed after the write", () =>
    trial(async (client, team) => {
      const id = "test-move-d";
      await client.query(INSERT.quests, [id, BEFORE]);
      const result = await writeMoves(client, "quests", LANG, [move("quests", id, [written(team, id)])], []);
      await client.query(`update "quest_line" set "isCurrent" = false where "lineId" = $1`, [id]);
      await client.query(INSERT.quests.replace(", 3, true", ", 5, true"), [id, "새 글."]);
      await client.query(`update "line_override" set "text" = '내 글.' where "lineId" = $1`, [id]);

      expect(await undoMoves(client, result)).toEqual({ lines: 0, overrides: 0, captions: 0 });
      expect((await versions(client, "quests", id)).map((v) => v.isCurrent)).toEqual([false, false, true]);
      expect(await overridesOf(client, id)).toMatchObject([{ text: "내 글." }]);
    }));
});

it("marks a team's own override as seen and keeps its text and hashes", () =>
  trial(async (client, team) => {
    const id = "test-move-e";
    const was = { text: "내 글.", originalHash: spokenHash(BEFORE) };
    await client.query(INSERT.quests, [id, BEFORE]);
    await setOverride(client, team, id, was.text, was.originalHash);
    await client.query(`update "line_override" set "spokenHashes" = '{kept}' where "lineId" = $1`, [id]);
    const result = await writeMoves(client, "quests", LANG, [
      move("quests", id, [{ teamId: team, key: id, text: was.text, originalHash: HASH, spokenHashes: null, was }]),
    ], []);
    expect(await overridesOf(client, id)).toEqual([{ text: was.text, originalHash: HASH, spokenHashes: ["kept"] }]);
    await undoMoves(client, result);
    expect(await overridesOf(client, id)).toEqual([{ ...was, spokenHashes: ["kept"] }]);
  }));

it.each([String, Number])("changes a recording's words and times together, and puts both back (its id a %o)", (idAs) =>
  trial(async (client, team) => {
    const { rows } = await client.query<{ id: string }>(
      `insert into "take" ("source", "lang", "file", "version", "origin", "lineId", "bytes", "teamId", "shownText", "wordTimes")
       select 'quests', $1, f, 1, 'generated', f, 1, $2, $3, '{0,0.5}' from unnest('{test-move-f,test-move-g}'::text[]) f returning "id"::text as "id"`,
      [LANG, team, BEFORE],
    );
    const ids = rows.map((row) => row.id);
    await client.query(`update "take" set "shownText" = '새 글.' where "id" = $1`, [ids[1]]);
    const result = await writeMoves(client, "quests", LANG, [], ids.map((id) => ({ id: idAs(id), before: BEFORE, after: AFTER, was: [0, 0.5], times: [0.5] })));
    const saved = async () => (await client.query(`select "shownText", "wordTimes" from "take" where "id" = any($1::bigint[]) order by "id"`, [ids])).rows;

    expect(await saved()).toEqual([{ shownText: AFTER, wordTimes: [0.5] }, { shownText: "새 글.", wordTimes: [0, 0.5] }]);
    expect(await undoMoves(client, result)).toMatchObject({ captions: 1 });
    expect(await saved()).toEqual([{ shownText: BEFORE, wordTimes: [0, 0.5] }, { shownText: "새 글.", wordTimes: [0, 0.5] }]);
  }));
