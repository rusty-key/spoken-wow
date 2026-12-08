/** Needs DATABASE_URL and migrations through 0157. */
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { closeDb } from "@/lib/db";

import { addMember, asSystem, dropTeam, randomLang, systemRows, testUser } from "./testing";

let teams: string[] = [];
let cleanups: Array<() => Promise<void>> = [];

async function team(kind?: "ai" | "va"): Promise<string> {
  const slug = `kind-${Math.random().toString(36).slice(2, 10)}`;
  const [row] = await systemRows<{ id: string }>(
    kind
      ? `insert into "team" ("slug", "name", "kind") values ($1, $1, '${kind}') returning "id"`
      : `select new_team($1, $1) as "id"`,
    [slug],
  );
  teams.push(row.id);
  return row.id;
}

const take = (teamId: string, lang: string, version: number, isCurrent: boolean) =>
  asSystem.query(
    `insert into "take" ("teamId", "source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "archiveFile", "sha256")
     values ($1, 'quests', $2, 'f1', 'q:1:accept', $3, $4, 'generated', 10, $5, $6)`,
    [teamId, lang, version, isCurrent, `takes/${version}.mp3`, `sha-take-${version}`],
  );

const recording = (teamId: string, lang: string, version: number, deleted: boolean) =>
  asSystem.query(
    `insert into "recording" ("teamId", "source", "lang", "file", "lineId", "version", "format", "archiveFile", "bytes", "durationSec", "credit", "deletedAt")
     values ($1, 'quests', $2, 'f1', 'q:1:accept', $3, 'ogg', $4, 10, 1.5, 'Ada', $5)`,
    [teamId, lang, version, `recorded/${version}.ogg`, deleted ? new Date() : null],
  );

afterEach(async () => {
  for (const id of teams) await dropTeam(id);
  for (const cleanup of cleanups) await cleanup();
  teams = [];
  cleanups = [];
});

afterAll(closeDb);

describe("team kind", () => {
  it("defaults to ai", async () => {
    const id = await team();
    const [row] = await systemRows<{ kind: string }>(`select "kind" from "team" where "id" = $1`, [id]);
    expect(row.kind).toBe("ai");
  });

  it("cannot change", async () => {
    const id = await team();
    await expect(asSystem.query(`update "team" set "kind" = 'va' where "id" = $1`, [id])).rejects.toThrow(/kind never changes/);
  });

  it("a va team refuses regenerate and configure members", async () => {
    const id = await team("va");
    const lang = randomLang();
    const user = await testUser("test-kind");
    cleanups.push(user.cleanup);
    await expect(addMember(id, user.id, lang, "regenerate")).rejects.toThrow(/regenerate/);
    await expect(addMember(id, user.id, lang, "configure")).rejects.toThrow(/configure/);
    await addMember(id, user.id, lang, "record");
    await addMember(id, user.id, lang, "admin");
  });
});

describe("live_clip", () => {
  const clips = (teamId: string, lang: string) =>
    systemRows<Record<string, unknown>>(`select * from live_clip('quests', $1, $2)`, [lang, teamId]);

  it("reads takes for an ai team", async () => {
    const id = await team();
    const lang = randomLang();
    await take(id, lang, 1, false);
    await take(id, lang, 2, true);
    await recording(id, lang, 1, false);
    const rows = await clips(id, lang);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ file: "f1", version: 2, sha256: "sha-take-2", recorded: false, credit: null, format: null });
  });

  it("reads the newest live recording for a va team", async () => {
    const id = await team("va");
    const lang = randomLang();
    await recording(id, lang, 1, false);
    await recording(id, lang, 2, true);
    await take(id, lang, 1, true);
    const rows = await clips(id, lang);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      file: "f1", version: 1, archiveFile: "recorded/1.ogg", recorded: true, credit: "Ada", format: "ogg",
      wordTimes: null, shownText: null,
    });
  });
});
