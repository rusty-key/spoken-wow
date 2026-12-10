/**
 * team_live_takes and team_live_overrides (migration 0118): another team's live takes, and the
 * overrides they speak, read through `query` with no team set, which row-level security would
 * otherwise answer with nothing.
 */
import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Lang } from "@/lib/lang";

const { closeDb, query } = await import("@/lib/db");
const { asSystem, dropLang, dropTeam, newTeamIn, uniqueLang } = await import("@/lib/teams/testing");

const TAKE_COLUMNS = [
  "lineId", "file", "version", "spokenHash", "characters", "durationSec", "bytes", "createdAt", "archiveFile", "sha256",
];

let lang: Lang;
let otherLang: Lang;
let a: string;
let b: string;
let tag: string;

async function take(
  team: string,
  l: string,
  source: string,
  file: string,
  lineId: string,
  version: number,
  isCurrent: boolean,
  spokenHash = "hash",
) {
  await asSystem.query(
    `insert into "take" ("teamId", "source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes",
                         "createdAt", "credits", "costUsd", "voice", "modelId", "spokenHash", "archiveFile", "sha256")
     values ($1, $2, $3, $4, $5, $6, $7, 'generated', 100, '2026-01-02T00:00:00Z', 42, 0.5, 'secret-voice',
             'secret-model', $8, 'archive/x', 'abc')`,
    [team, source, l, file, lineId, version, isCurrent, spokenHash],
  );
}

beforeAll(async () => {
  const { rows } = await asSystem.query<{ bypasses: boolean }>(
    `select "rolsuper" or "rolbypassrls" as "bypasses" from "pg_roles" where "rolname" = current_user`,
  );
  if (rows[0]?.bypasses) throw new Error("team-live.test.ts must run as spoken_app: set DATABASE_ROLE=spoken_app");
});

beforeEach(async () => {
  lang = await uniqueLang();
  otherLang = await uniqueLang();
  a = await newTeamIn(lang, true, "test-live-a");
  b = await newTeamIn(lang, false, "test-live-b");
  tag = randomUUID().slice(0, 8);
});

afterEach(async () => {
  for (const table of ["take", "line_override", "text_override"]) {
    await asSystem.query(`delete from "${table}" where "teamId" = any($1)`, [[a, b]]);
  }
  await dropTeam(b);
  await dropTeam(a);
  await dropLang(lang);
  await dropLang(otherLang);
});

afterAll(closeDb);

describe("team_live_takes", () => {
  beforeEach(async () => {
    await take(b, lang, "places", `places/${tag}-1.mp3`, `p:${tag}-1`, 1, false);
    await take(b, lang, "places", `places/${tag}-1.mp3`, `p:${tag}-1`, 2, true);
    await take(a, lang, "places", `places/${tag}-2.mp3`, `p:${tag}-2`, 1, true);
  });

  it("returns a team's current take, with no team set", async () => {
    const rows = await query<{ file: string; version: number }>(
      `select * from team_live_takes($1, $2, 'places')`,
      [b, lang],
    );
    expect(rows.map((r) => [r.file, r.version])).toEqual([[`places/${tag}-1.mp3`, 2]]);
    // RLS really binds this connection: the same read of the table finds nothing.
    expect(await query(`select 1 from "take" where "teamId" = $1`, [b])).toEqual([]);
  });

  it("returns exactly the public columns", async () => {
    const rows = await query(`select * from team_live_takes($1, $2, 'places')`, [b, lang]);
    expect(Object.keys(rows[0])).toEqual(TAKE_COLUMNS);
  });

  it("returns an override whose live take carries any of its hashes", async () => {
    await asSystem.query(
      `insert into "text_override" ("teamId", "lang", "source", "lineId", "text", "spokenHash", "spokenHashes")
       values ($1, $2, 'places', $3, 'their words', 'flowing', '{flowing,lines}')`,
      [b, lang, `p:${tag}-both`],
    );
    await take(b, lang, "places", `places/${tag}-both.mp3`, `p:${tag}-both`, 1, true, "lines");
    expect(await query(`select * from team_live_overrides($1, $2, 'places')`, [b, lang])).toEqual([
      { key: `p:${tag}-both`, text: "their words" },
    ]);
  });

  it("answers nothing for a language the team does not voice", async () => {
    await take(b, otherLang, "places", `places/${tag}-3.mp3`, `p:${tag}-3`, 1, true);
    expect(await query(`select * from team_live_takes($1, $2, 'places')`, [b, otherLang])).toEqual([]);
  });

  it("narrows to one file when given", async () => {
    await take(b, lang, "places", `places/${tag}-4.mp3`, `p:${tag}-4`, 1, true);
    const rows = await query<{ file: string }>(`select * from team_live_takes($1, $2, 'places', $3)`, [
      b, lang, `places/${tag}-4.mp3`,
    ]);
    expect(rows.map((r) => r.file)).toEqual([`places/${tag}-4.mp3`]);
  });
});

describe("team_live_overrides", () => {
  async function textOverride(lineId: string, spokenHash: string | null) {
    await asSystem.query(
      `insert into "text_override" ("teamId", "lang", "source", "lineId", "text", "spokenHash")
       values ($1, $2, 'places', $3, $4, $5)`,
      [b, lang, lineId, `words of ${lineId}`, spokenHash],
    );
  }

  async function lineOverride(file: string, text: string, spokenHashes: string[] | null) {
    await asSystem.query(
      `insert into "line_override" ("teamId", "lang", "file", "lineId", "text", "spokenHashes")
       values ($1, $2, $3, $4, $5, $6)`,
      [b, lang, file, `g:${file}`, text, spokenHashes],
    );
  }

  const quests = () => query(`select * from team_live_overrides($1, $2, 'quests')`, [b, lang]);

  it("returns only overrides a live take speaks, by hash", async () => {
    await textOverride(`p:${tag}-spoken`, "new");
    await take(b, lang, "places", `places/${tag}-spoken.mp3`, `p:${tag}-spoken`, 1, true, "new");
    await textOverride(`p:${tag}-untaken`, "new");
    await textOverride(`p:${tag}-old`, "new");
    await take(b, lang, "places", `places/${tag}-old.mp3`, `p:${tag}-old`, 1, true, "old");
    await textOverride(`p:${tag}-unhashed`, null);
    await take(b, lang, "places", `places/${tag}-unhashed.mp3`, `p:${tag}-unhashed`, 1, true);

    const rows = await query(`select * from team_live_overrides($1, $2, 'places')`, [b, lang]);
    expect(rows).toEqual([{ key: `p:${tag}-spoken`, text: `words of p:${tag}-spoken` }]);
  });

  it("answers nothing for a language the team does not voice", async () => {
    await asSystem.query(
      `insert into "text_override" ("teamId", "lang", "source", "lineId", "text", "spokenHash")
       values ($1, $2, 'places', $3, 'x', 'hash')`,
      [b, otherLang, `p:${tag}`],
    );
    await take(b, otherLang, "places", `places/${tag}.mp3`, `p:${tag}`, 1, true);
    expect(await query(`select * from team_live_overrides($1, $2, 'places')`, [b, otherLang])).toEqual([]);
  });

  it("returns a quest line's override whose live take is a voice file of it", async () => {
    const line = `gossip/${tag}line.mp3`;
    await lineOverride(line, "their words", ["new"]);
    await take(b, lang, "quests", `gossip/${tag}line-orc-male.mp3`, `g:${tag}`, 1, true, "new");
    // Another team's take of the same line speaks none of B's words.
    await lineOverride(`gossip/${tag}other.mp3`, "unspoken", ["new"]);
    await take(a, lang, "quests", `gossip/${tag}other.mp3`, `g:${tag}o`, 1, true, "new");

    expect(await quests()).toEqual([{ key: line, text: "their words" }]);
  });

  it("leaves a quest override with no take, a take of other words, or no hash, private", async () => {
    await lineOverride(`gossip/${tag}untaken.mp3`, "untaken", ["new"]);
    await lineOverride(`gossip/${tag}old.mp3`, "old", ["new"]);
    await take(b, lang, "quests", `gossip/${tag}old.mp3`, `g:${tag}`, 1, true, "old");
    await lineOverride(`gossip/${tag}voiced.mp3`, "voiced", ["new"]);
    await take(b, lang, "quests", `gossip/${tag}voiced-orc.mp3`, `g:${tag}v`, 1, true, "old");
    await lineOverride(`gossip/${tag}unhashed.mp3`, "unhashed", null);
    await take(b, lang, "quests", `gossip/${tag}unhashed.mp3`, `g:${tag}u`, 1, true);

    expect(await quests()).toEqual([]);
  });

  it("publishes a quest override only once every voice speaks it", async () => {
    const stem = `gossip/${tag}stem`;
    await lineOverride(`${stem}.mp3`, "words", ["human", "dwarf"]);
    await take(b, lang, "quests", `${stem}.mp3`, `g:${tag}`, 1, true, "human");
    await take(b, lang, "quests", `${stem}-dwarf-male.mp3`, `g:${tag}d`, 1, true, "old");
    expect(await quests()).toEqual([]);

    await asSystem.query(`update "take" set "spokenHash" = 'dwarf' where "teamId" = $1 and "file" = $2`, [
      b, `${stem}-dwarf-male.mp3`,
    ]);
    expect(await quests()).toEqual([{ key: `${stem}.mp3`, text: "words" }]);
  });

  it("does not publish a quest override while one voice's take has no hash", async () => {
    const stem = `gossip/${tag}stem`;
    await lineOverride(`${stem}.mp3`, "words", ["human"]);
    await take(b, lang, "quests", `${stem}.mp3`, `g:${tag}`, 1, true, "human");
    await take(b, lang, "quests", `${stem}-dwarf-male.mp3`, `g:${tag}d`, 1, true);
    await asSystem.query(`update "take" set "spokenHash" = null where "teamId" = $1 and "file" = $2`, [
      b, `${stem}-dwarf-male.mp3`,
    ]);
    expect(await quests()).toEqual([]);
  });

  it("does not count a file with its own override as a voice of a shorter one", async () => {
    const stem = `gossip/${tag}stem`;
    await lineOverride(`${stem}.mp3`, "base", ["base"]);
    await lineOverride(`${stem}-w1.mp3`, "own", ["own"]);
    await take(b, lang, "quests", `${stem}-w1.mp3`, `g:${tag}w`, 1, true, "own");

    expect(await quests()).toEqual([{ key: `${stem}-w1.mp3`, text: "own" }]);
  });

  it("gives a voice file the shortest stem's override", async () => {
    const stem = `gossip/${tag}stem`;
    await lineOverride(`${stem}.mp3`, "short", ["short"]);
    await lineOverride(`${stem}-a.mp3`, "long", ["short"]);
    await take(b, lang, "quests", `${stem}-a-b.mp3`, `g:${tag}ab`, 1, true, "short");

    expect(await quests()).toEqual([{ key: `${stem}.mp3`, text: "short" }]);
  });
});
