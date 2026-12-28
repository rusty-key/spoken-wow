/**
 * absorb() against a real Postgres: the readables pipeline has no database harness, so the
 * test lives where the web suite can run it.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { PoolClient } from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "readables-absorb-"));
process.env.SPOKEN_READABLES_AUDIO_HISTORY = path.join(root, "audio-history");

vi.mock("server-only", () => ({}));

import { actAs, ALL_TEAMS, closeDb, db } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { asActor } from "@/lib/teams/acting";
import { forgetTeams } from "@/lib/teams/store";
import { addMember, asSystem, dropLang, dropTeam, newTeamIn, testUser, uniqueLang } from "@/lib/teams/testing";
import { readTextOverrides } from "@/lib/text-overrides/store";
import { pageById } from "./catalogue";
import { commitTake } from "@/lib/takes/commit";
import { absorb, foldMinted } from "@readables-tools/lib/absorb.mjs";

const n = 800_000_000 + Math.floor(Math.random() * 90_000_000);
const REAL = `b:${n}`;
const MINTED_FILE = `n${randomUUID()}`;
const MINTED = `b:${MINTED_FILE}`;
/** A second page of the minted book, for a book that keeps a live page after the fold. */
const MINTED_TWO = `b:n${randomUUID()}`;
/** Another language's minted copy of the real page, or a page minted into the real book. */
const MINTED_THREE = `b:n${randomUUID()}`;

async function line(lineId: string, lang: string, version: number, isCurrent: boolean, text: string) {
  await asSystem.query(
    `insert into "book_line"
       ("lineId", "lang", "version", "isCurrent", "origin", "title", "text")
     values ($1, $2, $3, $4, 'extracted', 'T', $5)`,
    [lineId, lang, version, isCurrent, text],
  );
}

async function take(lineId: string, file: string, lang: string) {
  await asSystem.query(
    `insert into "take" ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "teamId")
     values ('readables', $3, $2, $1, 1, true, 'generated', 1, team_of_lang($3))`,
    [lineId, file, lang],
  );
}

async function clean() {
  const ids = [REAL, MINTED, MINTED_TWO, MINTED_THREE];
  await asSystem.query(`delete from "contribution" where "source" = 'readables' and "key" like $1`, [`absorb-${n}%`]);
  for (const table of ["take", "report", "recording"]) {
    await asSystem.query(`delete from "${table}" where "lineId" = any($1)`, [ids]);
  }
  await asSystem.query(`delete from "book_line" where "lineId" = any($1)`, [ids]);
  await asSystem.query(`update "book_page" set "aliasOf" = null where "lineId" = any($1)`, [ids]);
  await asSystem.query(`delete from "book_page" where "lineId" = any($1)`, [ids]);
}

beforeEach(async () => {
  await clean();
  await asSystem.query(
    `insert into "book_page" ("lineId", "pageTextId", "bookId", "pageNumber")
     values ($1, $3::int, $3::int::text, 1), ($2, null, $4, 1)`,
    [REAL, MINTED, n, MINTED_FILE],
  );
  await line(REAL, "enUS", 1, true, "Elf travellers:");
  await line(REAL, "esES", 1, true, "Trotamundos de los elfos:");
  await line(MINTED, "esES", 1, false, "Old wording");
  await line(MINTED, "esES", 2, true, "Trotamundos de los elfos:");
  await line(MINTED, "frFR", 1, true, "Voyageurs elfes:");
  await take(REAL, String(n), "esES");
  await take(MINTED, MINTED_FILE, "esES");
  await asSystem.query(
    `insert into "report" ("source", "lang", "lineId", "category", "body", "teamId")
     values ('readables', 'esES', $1, 'other', 'x', team_of_lang('esES'))`,
    [MINTED],
  );
  await asSystem.query(
    `insert into "recording" ("source", "lang", "file", "lineId", "version", "format", "archiveFile", "bytes", "durationSec", "credit", "teamId")
     values ('readables', 'esES', $2, $1, 1, 'mp3', 'a', 1, 1, 'c', team_of_lang('esES'))`,
    [MINTED, MINTED_FILE],
  );
  await asSystem.query(
    `insert into "contribution" ("source", "key", "raw", "dedup", "matchLineId")
     values ('readables', $1, 'r', $1, $2)`,
    [`absorb-${n}`, MINTED],
  );
});

afterEach(clean);
afterAll(async () => {
  await closeDb();
  fs.rmSync(root, { recursive: true, force: true });
});

/**
 * `work` in a transaction of its own, as the imports run absorb and foldMinted: as the owner,
 * which row-level security does not bind, so as ALL_TEAMS here.
 */
async function inTx(work: (client: PoolClient) => Promise<unknown>) {
  const client = await db().connect();
  try {
    await client.query("begin");
    await actAs(client, ALL_TEAMS);
    await work(client);
    await client.query("commit");
  } finally {
    client.release();
  }
}

const fold = () => inTx((client) => absorb(client, { from: MINTED, to: REAL }));

async function bookAnswer(): Promise<number> {
  const { rows } = await asSystem.query<{ id: number }>(
    `insert into "contribution" ("source", "key", "raw", "dedup", "matchBookId", "matchPageNumber")
     values ('readables', $1, 'r', $1, $2, 1) returning "id"`,
    [`absorb-${n}-book`, MINTED_FILE],
  );
  return rows[0].id;
}

const matchBookOf = async (id: number) =>
  (await asSystem.query<{ matchBookId: string }>(`select "matchBookId" from "contribution" where "id" = $1`, [id])).rows[0]
    .matchBookId;

describe("absorb", () => {
  it("moves a minted page's texts, takes, reports, recordings and matches to the real page", async () => {
    await fold();

    const q = async (sql: string, p: unknown[]) => (await asSystem.query(sql, p)).rows;
    expect(await q(`select count(*)::int as c from "book_line" where "lineId" = $1`, [MINTED])).toEqual([{ c: 0 }]);

    // The real page's own current text is unchanged; the minted one's is history; the
    // language the real page lacked is now current.
    const es = await q(
      `select "version", "isCurrent", "text" from "book_line" where "lineId" = $1 and "lang" = 'esES' order by "version"`,
      [REAL],
    );
    expect(es).toEqual([
      { version: 1, isCurrent: true, text: "Trotamundos de los elfos:" },
      { version: 2, isCurrent: false, text: "Old wording" },
      { version: 3, isCurrent: false, text: "Trotamundos de los elfos:" },
    ]);
    expect(await q(`select "isCurrent" from "book_line" where "lineId" = $1 and "lang" = 'frFR'`, [REAL])).toEqual([
      { isCurrent: true },
    ]);

    // Two takes were current for one (lineId, lang): the newer stays, both keep their file.
    const takes = await q(`select "file", "isCurrent" from "take" where "lineId" = $1 order by "id"`, [REAL]);
    expect(takes).toEqual([
      { file: String(n), isCurrent: false },
      { file: MINTED_FILE, isCurrent: true },
    ]);
    expect(await q(`select count(*)::int as c from "report" where "lineId" = $1`, [REAL])).toEqual([{ c: 1 }]);
    expect(await q(`select count(*)::int as c from "recording" where "lineId" = $1`, [REAL])).toEqual([{ c: 1 }]);
    expect(await q(`select "matchLineId" from "contribution" where "key" = $1`, [`absorb-${n}`])).toEqual([
      { matchLineId: REAL },
    ]);
    expect(await q(`select "aliasOf" from "book_page" where "lineId" = $1`, [MINTED])).toEqual([{ aliasOf: REAL }]);
  });

  it("leaves one current take per page and language when the real page's file is committed next", async () => {
    await fold();
    await commitTake("readables", String(n), Buffer.from("audio"), { lineId: REAL }, { lang: "esES" });
    const { rows } = await asSystem.query(
      `select "file" from "take" where "lineId" = $1 and "lang" = 'esES' and "isCurrent"`,
      [REAL],
    );
    expect(rows).toEqual([{ file: String(n) }]);
    await asSystem.query(`delete from "take" where "lineId" = $1`, [REAL]);
  });

  it("still finds the folded page by its minted key", async () => {
    await fold();
    const page = await pageById("classic", MINTED.slice(2), "esES");
    expect(page?.id).toBe(REAL);
  });

  it("still finds a page by its key when the page it folded into folds as well", async () => {
    await asSystem.query(`insert into "book_page" ("lineId", "bookId", "pageNumber") values ($1, $1, 1)`, [MINTED_THREE]);
    await inTx((client) => absorb(client, { from: MINTED_THREE, to: MINTED }));
    await fold();
    expect((await pageById("classic", MINTED_THREE.slice(2), "esES"))?.id).toBe(REAL);
  });

  it("moves an answer naming the minted book to the real page's book once the minted book is empty", async () => {
    const id = await bookAnswer();
    await fold();
    expect(await matchBookOf(id)).toBe(String(n));
  });

  it("leaves an answer naming the minted book while the book has another live page", async () => {
    await asSystem.query(`insert into "book_page" ("lineId", "bookId", "pageNumber") values ($1, $2, 2)`, [MINTED_TWO, MINTED_FILE]);
    const id = await bookAnswer();
    await fold();
    expect(await matchBookOf(id)).toBe(MINTED_FILE);
  });

  it("folds every minted page whose distinctive words are a real page's", async () => {
    await inTx(async (client) => expect(await foldMinted(client)).toBeGreaterThanOrEqual(1));
    const { rows } = await asSystem.query(`select "aliasOf" from "book_page" where "lineId" = $1`, [MINTED]);
    expect(rows).toEqual([{ aliasOf: REAL }]);
  });

  it("folds a second minted copy into a real page that has absorbed one already", async () => {
    await fold();
    await asSystem.query(`insert into "book_page" ("lineId", "bookId", "pageNumber") values ($1, $1, 1)`, [MINTED_THREE]);
    await line(MINTED_THREE, "esES", 1, true, "Trotamundos de los elfos:");
    await inTx(foldMinted);
    const { rows } = await asSystem.query(`select "aliasOf" from "book_page" where "lineId" = $1`, [MINTED_THREE]);
    expect(rows).toEqual([{ aliasOf: REAL }]);
  });

  it("moves a minted page that does not fold off the place the extract gives a real page", async () => {
    await asSystem.query(`insert into "book_page" ("lineId", "bookId", "pageNumber") values ($1, $2, 2)`, [MINTED_THREE, String(n)]);
    await line(MINTED_THREE, "deDE", 1, true, "Kurz");
    await inTx(async (client) => {
      // The extract now places a real page where the minted one sits.
      await client.query(`update "book_page" set "pageNumber" = 2 where "lineId" = $1`, [REAL]);
      await foldMinted(client);
    });
    const { rows } = await asSystem.query(
      `select "lineId", "pageNumber" from "book_page" where "bookId" = $1 and "aliasOf" is null order by "pageNumber"`,
      [String(n)],
    );
    expect(rows).toEqual([
      { lineId: REAL, pageNumber: 2 },
      { lineId: MINTED_THREE, pageNumber: 3 },
    ]);
  });
});

describe("absorb, for a team's overrides", () => {
  let lang: Lang;
  let a: string;
  let b: string;
  let u: { id: string; cleanup: () => Promise<void> };

  async function override(team: string, lineId: string, text: string) {
    await asSystem.query(
      `insert into "text_override" ("teamId", "lang", "source", "lineId", "text") values ($1, $2, 'readables', $3, $4)`,
      [team, lang, lineId, text],
    );
  }

  const overrides = async () =>
    (
      await asSystem.query<{ teamId: string; lineId: string; text: string }>(
        `select "teamId", "lineId", "text" from "text_override" where "lang" = $1 order by "teamId" = $2, "lineId"`,
        [lang, b],
      )
    ).rows;

  beforeEach(async () => {
    lang = await uniqueLang();
    a = await newTeamIn(lang, true);
    b = await newTeamIn(lang, false);
    u = await testUser();
    await addMember(b, u.id, lang, "regenerate");
  });

  afterEach(async () => {
    await asSystem.query(`delete from "text_override" where "lang" = $1`, [lang]);
    for (const team of [a, b]) await dropTeam(team);
    await u.cleanup();
    await dropLang(lang);
    forgetTeams();
  });

  it("moves a minted page's override to a real page that has none", async () => {
    await override(b, MINTED, "The minted page, rewritten.");
    await fold();
    expect(await overrides()).toEqual([{ teamId: b, lineId: REAL, text: "The minted page, rewritten." }]);
  });

  it("keeps the real page's override where the team has one, and drops the minted page's", async () => {
    await override(b, REAL, "The real page, rewritten.");
    await override(b, MINTED, "The minted page, rewritten.");
    // Another team's has nothing on the real page to yield to, so it moves.
    await override(a, MINTED, "Another team's rewrite.");
    await fold();
    expect(await overrides()).toEqual([
      { teamId: a, lineId: REAL, text: "Another team's rewrite." },
      { teamId: b, lineId: REAL, text: "The real page, rewritten." },
    ]);
  });

  it("keeps each team's take current where both pages had one", async () => {
    const teamTake = (team: string, lineId: string, file: string) =>
      asSystem.query(
        `insert into "take" ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "teamId")
         values ('readables', $1, $2, $3, 1, true, 'generated', 1, $4)`,
        [lang, file, lineId, team],
      );
    await teamTake(a, REAL, String(n));
    await teamTake(b, MINTED, MINTED_FILE);
    await fold();
    const { rows } = await asSystem.query(
      `select "teamId", "file", "isCurrent" from "take" where "lineId" = $1 and "lang" = $2 order by "id"`,
      [REAL, lang],
    );
    expect(rows).toEqual([
      { teamId: a, file: String(n), isCurrent: true },
      { teamId: b, file: MINTED_FILE, isCurrent: true },
    ]);
    await asSystem.query(`delete from "take" where "lang" = $1`, [lang]);
  });

  it("is seen by a worker that read the overrides before the fold", async () => {
    await override(b, MINTED, "The minted page, rewritten.");
    const read = () => asActor(u.id, () => readTextOverrides("readables", lang));
    expect([...(await read()).keys()]).toEqual([MINTED]);
    await fold();
    expect([...(await read()).keys()]).toEqual([REAL]);
  });
});
