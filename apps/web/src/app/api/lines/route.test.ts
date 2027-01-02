/**
 * An admin deleting a line's text in one language, in each section.
 *
 * Needs DATABASE_URL and migrations applied. Every line, page, place and boss here is this run's
 * own, numbered far outside anything the game files.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import { asSystem, systemRows } from "@/lib/teams/testing";

const ADMIN = "test-lines-delete-route";
let admin = true;

vi.mock("@/lib/generation/authz", () => ({
  requireAdminSession: async () =>
    admin
      ? { session: { user: { id: ADMIN } }, denied: null }
      : { session: null, denied: Response.json({ error: "not allowed" }, { status: 403 }) },
}));
vi.mock("@/lib/lang-server", () => ({
  langParam: async (request: Request) => ({
    lang: new URL(request.url).searchParams.get("lang") || "enUS",
    denied: null,
  }),
}));

import { DELETE } from "./route";
import { POST as UNDO } from "./undo/route";

const base = 990_000_000 + Math.floor(Math.random() * 9_000_000);
const QUEST = `q:${base}:accept`;
const PAGE = `b:n00000000-0000-4000-8000-${String(base).padStart(12, "0")}`;
const PLACE = `s:${base}:test-delete`;
const BOSS_MAP = base;
const BOSS = `boss:${BOSS_MAP}:test-delete`;

function remove(source: string, lineId: string, lang = "enUS"): Promise<Response> {
  const params = new URLSearchParams({ source, lineId, lang });
  return DELETE(new Request(`http://localhost/api/lines?${params}`, { method: "DELETE" }));
}

function undo(id: unknown): Promise<Response> {
  return UNDO(new Request("http://localhost/api/lines/undo", { method: "POST", body: JSON.stringify({ id }) }));
}

/** Every row of `tables` that matches, as Postgres has it, to compare before and after. */
async function rowsOf(tables: [table: string, where: string, param: unknown][]): Promise<unknown[]> {
  return Promise.all(
    tables.map(([table, where, param]) =>
      systemRows(`select to_jsonb(t) as "row" from "${table}" t where ${where} order by to_jsonb(t)::text`, [param]),
    ),
  );
}

async function count(sql: string, params: unknown[]): Promise<number> {
  const [row] = await systemRows<{ n: number }>(`select count(*)::int as n from ${sql}`, params);
  return row.n;
}

beforeAll(async () => {
  await asSystem.query(
    `insert into "user" ("id", "name", "email", "emailVerified") values ($1, 'Test Lines Admin', $2, false)
     on conflict ("id") do nothing`,
    [ADMIN, `${ADMIN}@example.invalid`],
  );
});

afterEach(async () => {
  admin = true;
  await asSystem.query(`delete from "quest_line_speaker" where "lineId" = $1`, [QUEST]);
  await asSystem.query(`delete from "line_ignore" where "lineId" = $1`, [QUEST]);
  await asSystem.query(`delete from "line_override" where "lineId" like $1`, [`${QUEST}%`]);
  await asSystem.query(`delete from "gossip_broadcast" where "lineId" = $1`, [QUEST]);
  await asSystem.query(`delete from "quest_line" where "lineId" like $1`, [`${QUEST}%`]);
  await asSystem.query(`delete from "book_line" where "lineId" = $1`, [PAGE]);
  await asSystem.query(`delete from "book_page" where "lineId" = $1`, [PAGE]);
  await asSystem.query(`delete from "lore_line" where "lineId" = $1`, [PLACE]);
  await asSystem.query(`delete from "text_override" where "lineId" = any($1::text[])`, [[PAGE, PLACE, BOSS]]);
  await asSystem.query(`delete from "boss_line" where "bossId" = $1`, [base]);
  await asSystem.query(`delete from "boss" where "id" = $1`, [base]);
  await asSystem.query(`delete from "boss_instance" where "map" = $1`, [BOSS_MAP]);
  await asSystem.query(`delete from "activity" where "actorId" = $1`, [ADMIN]);
  await asSystem.query(`delete from "deletion" where "deletedBy" = $1`, [ADMIN]);
});

afterAll(async () => {
  await asSystem.query(`delete from "user" where "id" = $1`, [ADMIN]);
  await closeDb();
});

async function seedQuest(lang: string, { speaker = true } = {}): Promise<void> {
  for (const version of [1, 2]) {
    await asSystem.query(
      `insert into "quest_line" ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId",
                                 "fileName", "text", "originalText")
       values ($1, 0, $2, $3, $4, 'contributed', 'accept', $5, $6, 'Words.', 'Words.')`,
      [QUEST, lang, version, version === 2, base, `quests/${base}-accept`],
    );
  }
  if (!speaker) return;
  await asSystem.query(
    `insert into "quest_line_speaker" ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName",
                                       "race", "gender", "flavor", "voice")
     values ($1, 0, $2, $3, 'creature', $4, 'Test Giver', 'human', 'male', null, 'human_male')`,
    [QUEST, lang, 1_900_000_000 + (lang === "enUS" ? 0 : 1) + (base % 1_000_000) * 2, base],
  );
}

describe("DELETE /api/lines", () => {
  it("refuses anybody but an admin", async () => {
    admin = false;
    await seedQuest("enUS");
    expect((await remove("quests", QUEST)).status).toBe(403);
    expect(await count(`"quest_line" where "lineId" = $1`, [QUEST])).toBe(2);
  });

  it("answers 404 for a line with no text in the language", async () => {
    await seedQuest("enUS");
    expect((await remove("quests", QUEST, "deDE")).status).toBe(404);
    expect((await remove("nonsense", QUEST)).status).toBe(400);
    expect((await remove("stories", "st:a-tale:k3f9x2ma")).status).toBe(400);
  });

  it("deletes a quest line's every version, speaker and ignore in one language, and no other", async () => {
    await seedQuest("enUS");
    await seedQuest("deDE");
    await asSystem.query(`insert into "line_ignore" ("lineId", "lang", "reason") values ($1, 'deDE', 'bad')`, [QUEST]);
    await asSystem.query(
      `insert into "gossip_broadcast" ("lineId", "broadcastTextId", "matchedBy") values ($1, $2, 'text')`,
      [QUEST, base],
    );

    // A voice's row names the line by its own id.
    const response = await remove("quests", `${QUEST}~human_male`, "deDE");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ lineId: QUEST, versions: 2 });

    expect(await count(`"quest_line" where "lineId" = $1 and "lang" = 'deDE'`, [QUEST])).toBe(0);
    expect(await count(`"quest_line_speaker" where "lineId" = $1 and "lang" = 'deDE'`, [QUEST])).toBe(0);
    expect(await count(`"line_ignore" where "lineId" = $1`, [QUEST])).toBe(0);
    expect(await count(`"quest_line" where "lineId" = $1 and "lang" = 'enUS'`, [QUEST])).toBe(2);
    expect(await count(`"quest_line_speaker" where "lineId" = $1 and "lang" = 'enUS'`, [QUEST])).toBe(1);
    // English still has the line, so its broadcast link holds.
    expect(await count(`"gossip_broadcast" where "lineId" = $1`, [QUEST])).toBe(1);

    const [activity] = await systemRows<{ kind: string; source: string; detail: unknown }>(
      `select "kind", "source", "detail" from "activity" where "actorId" = $1`,
      [ADMIN],
    );
    expect(activity).toEqual({ kind: "line.deleted", source: "quests", detail: { versions: 2 } });

    expect((await remove("quests", QUEST)).status).toBe(200);
    expect(await count(`"gossip_broadcast" where "lineId" = $1`, [QUEST])).toBe(0);
  });

  it("keeps English's speakers while another language, which reads them, still has the line", async () => {
    await seedQuest("enUS");
    await seedQuest("deDE", { speaker: false });

    expect((await remove("quests", QUEST)).status).toBe(200);
    expect(await count(`"quest_line" where "lineId" = $1`, [QUEST])).toBe(2);
    expect(await count(`"quest_line_speaker" where "lineId" = $1 and "lang" = 'enUS'`, [QUEST])).toBe(1);

    expect((await remove("quests", QUEST, "deDE")).status).toBe(200);
    expect(await count(`"quest_line_speaker" where "lineId" = $1`, [QUEST])).toBe(0);
  });

  it("deletes an override made on a voice's row of the line", async () => {
    await seedQuest("deDE");
    await asSystem.query(
      `insert into "line_override" ("teamId", "file", "lineId", "lang", "text")
       select "id", $1, $2, 'deDE', 'Said.' from "team" limit 1`,
      [`quests/${base}-accept-human_male.mp3`, `${QUEST}~human_male`],
    );
    expect((await remove("quests", QUEST, "deDE")).status).toBe(200);
    expect(await count(`"line_override" where "lineId" like $1`, [`${QUEST}%`])).toBe(0);
  });

  it("deletes a page's text, and the page once no language has any", async () => {
    await asSystem.query(
      `insert into "book_page" ("lineId", "bookId", "pageNumber") values ($1, $2, 1)`,
      [PAGE, `n${base}`],
    );
    for (const lang of ["enUS", "frFR"]) {
      await asSystem.query(
        `insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text")
         values ($1, $2, 1, true, 'contributed', 'A Test Tome', 'Page words.')`,
        [PAGE, lang],
      );
    }
    await asSystem.query(
      `insert into "text_override" ("teamId", "lang", "source", "lineId", "text")
       select "id", 'frFR', 'readables', $1, 'Said.' from "team" limit 1`,
      [PAGE],
    );

    expect((await remove("readables", PAGE, "frFR")).status).toBe(200);
    expect(await count(`"book_line" where "lineId" = $1`, [PAGE])).toBe(1);
    expect(await count(`"text_override" where "lineId" = $1`, [PAGE])).toBe(0);
    expect(await count(`"book_page" where "lineId" = $1`, [PAGE])).toBe(1);

    expect((await remove("readables", PAGE)).status).toBe(200);
    expect(await count(`"book_page" where "lineId" = $1`, [PAGE])).toBe(0);
  });

  it("deletes a place's lore in one language", async () => {
    for (const lang of ["enUS", "esMX"]) {
      await asSystem.query(
        `insert into "lore_line" ("lineId", "lang", "version", "isCurrent", "origin", "mapID", "kind", "key", "name", "full", "short")
         values ($1, $2, 1, true, 'scraped', $3, 'subzone', 'test-delete', 'Test Dell', 'Lore.', 'Lore.')`,
        [PLACE, lang, base],
      );
    }
    expect((await remove("places", PLACE, "esMX")).status).toBe(200);
    expect(await count(`"lore_line" where "lineId" = $1 and "lang" = 'esMX'`, [PLACE])).toBe(0);
    expect(await count(`"lore_line" where "lineId" = $1 and "lang" = 'enUS'`, [PLACE])).toBe(1);
  });

  it("deletes a boss's story in one language and keeps the boss", async () => {
    await asSystem.query(
      `insert into "boss_instance" ("map", "kind", "zone", "position") values ($1, 'dungeon', 0, -2)`,
      [BOSS_MAP],
    );
    await asSystem.query(
      `insert into "boss" ("id", "map", "key", "position", "encounterIds") values ($1, $2, 'test-delete', 0, $3)`,
      [base, BOSS_MAP, [base]],
    );
    await asSystem.query(
      `insert into "boss_line" ("bossId", "lang", "version", "isCurrent", "origin", "text")
       values ($1, 'enUS', 1, true, 'rewritten', 'Story.')`,
      [base],
    );
    expect((await remove("bosses", BOSS)).status).toBe(200);
    expect(await count(`"boss_line" where "bossId" = $1`, [base])).toBe(0);
    expect(await count(`"boss" where "id" = $1`, [base])).toBe(1);
  });
});

describe("POST /api/lines/undo", () => {
  const QUEST_ROWS: [string, string, unknown][] = [
    ["quest_line", `"lineId" = $1`, QUEST],
    ["quest_line_speaker", `"lineId" = $1`, QUEST],
    ["line_ignore", `"lineId" = $1`, QUEST],
    ["line_override", `"lineId" like $1`, `${QUEST}%`],
    ["gossip_broadcast", `"lineId" = $1`, QUEST],
  ];

  it("puts back every row a quest line's last language lost, as it was", async () => {
    await seedQuest("deDE");
    await asSystem.query(`insert into "line_ignore" ("lineId", "lang", "reason") values ($1, 'deDE', 'bad')`, [QUEST]);
    await asSystem.query(`insert into "gossip_broadcast" ("lineId", "broadcastTextId", "matchedBy") values ($1, 7, 'text')`, [QUEST]);
    await asSystem.query(
      `insert into "line_override" ("teamId", "file", "lineId", "lang", "text", "spokenHashes")
       select "id", $1, $2, 'deDE', 'Said.', '{a,b}' from "team" limit 1`,
      [`quests/${base}-accept-human_male.mp3`, `${QUEST}~human_male`],
    );
    const before = await rowsOf(QUEST_ROWS);

    const { undoId } = await (await remove("quests", QUEST, "deDE")).json();
    expect(await rowsOf(QUEST_ROWS)).toEqual([[], [], [], [], []]);
    expect((await undo(undoId)).status).toBe(200);
    expect(await rowsOf(QUEST_ROWS)).toEqual(before);
    expect(await count(`"activity" where "actorId" = $1 and "kind" = 'line.undeleted'`, [ADMIN])).toBe(1);

    expect((await undo(undoId)).status).toBe(404);
    expect(await rowsOf(QUEST_ROWS)).toEqual(before);
  });

  it("gives a speaker a new place when another line took its own", async () => {
    await seedQuest("deDE");
    const [{ ord }] = await systemRows<{ ord: number }>(`select "ord" from "quest_line_speaker" where "lineId" = $1`, [QUEST]);
    const { undoId } = await (await remove("quests", QUEST, "deDE")).json();
    const other = `q:${base}:complete`;
    await asSystem.query(
      `insert into "quest_line_speaker" ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "voice")
       values ($1, 0, 'deDE', $2, 'creature', $3, 'Other', 'human', 'male', 'human_male')`,
      [other, ord, base],
    );
    try {
      expect((await undo(undoId)).status).toBe(200);
      const [back] = await systemRows<{ ord: number }>(`select "ord" from "quest_line_speaker" where "lineId" = $1`, [QUEST]);
      expect(back.ord).toBeGreaterThan(ord);
    } finally {
      await asSystem.query(`delete from "quest_line_speaker" where "lineId" = $1`, [other]);
    }
  });

  it("refuses once the line has text again, and keeps that text", async () => {
    await seedQuest("enUS");
    const { undoId } = await (await remove("quests", QUEST)).json();
    await seedQuest("enUS", { speaker: false });
    const after = await rowsOf(QUEST_ROWS);
    expect((await undo(undoId)).status).toBe(409);
    expect(await rowsOf(QUEST_ROWS)).toEqual(after);
  });

  it("refuses once the line was accepted anew as a male and a female reader's", async () => {
    await seedQuest("enUS");
    const { undoId } = await (await remove("quests", QUEST)).json();
    await asSystem.query(
      `insert into "quest_line" ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId",
                                 "playerGender", "fileName", "text", "originalText")
       values ($1, 0, 'enUS', 1, true, 'contributed', 'accept', $2, 'm', $3, 'New.', 'New.')`,
      [`${QUEST}:m`, base, `quests/m-${base}-accept`],
    );
    expect((await undo(undoId)).status).toBe(409);

    // A side that was there before the delete is no newer text, even edited since.
    await asSystem.query(`update "quest_line" set "createdAt" = now() - interval '1 day' where "lineId" = $1`, [`${QUEST}:m`]);
    expect((await undo(undoId)).status).toBe(200);
  });

  it("undoes two languages' deletes only last first, as the last one holds the speakers", async () => {
    await seedQuest("enUS");
    await seedQuest("deDE", { speaker: false });
    const before = await rowsOf(QUEST_ROWS);
    const german = await (await remove("quests", QUEST, "deDE")).json();
    const english = await (await remove("quests", QUEST)).json();

    const refused = await undo(german.undoId);
    expect([refused.status, (await refused.json()).reason]).toEqual([409, "order"]);
    expect(await count(`"quest_line" where "lineId" = $1`, [QUEST])).toBe(0);
    expect((await undo(english.undoId)).status).toBe(200);
    expect((await undo(german.undoId)).status).toBe(200);
    expect(await rowsOf(QUEST_ROWS)).toEqual(before);
  });

  it("puts back a page with its place in the book, and refuses once another page has it", async () => {
    await asSystem.query(`insert into "book_page" ("lineId", "bookId", "pageNumber") values ($1, $2, 1)`, [PAGE, `n${base}`]);
    await asSystem.query(
      `insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text")
       values ($1, 'enUS', 1, true, 'contributed', 'A Test Tome', 'Page words.')`,
      [PAGE],
    );
    const tables: [string, string, unknown][] = [
      ["book_page", `"lineId" = $1`, PAGE],
      ["book_line", `"lineId" = $1`, PAGE],
    ];
    const before = await rowsOf(tables);
    const first = await (await remove("readables", PAGE)).json();
    expect((await undo(first.undoId)).status).toBe(200);
    expect(await rowsOf(tables)).toEqual(before);

    const second = await (await remove("readables", PAGE)).json();
    const squatter = `${PAGE}-other`;
    await asSystem.query(`insert into "book_page" ("lineId", "bookId", "pageNumber") values ($1, $2, 1)`, [squatter, `n${base}`]);
    try {
      expect((await undo(second.undoId)).status).toBe(409);
    } finally {
      await asSystem.query(`delete from "book_page" where "lineId" = $1`, [squatter]);
    }
  });

  it("puts back a place's lore and a boss's story", async () => {
    await asSystem.query(
      `insert into "lore_line" ("lineId", "lang", "version", "isCurrent", "origin", "mapID", "kind", "key", "name", "full", "short")
       values ($1, 'esMX', 1, true, 'scraped', $2, 'subzone', 'test-delete', 'Test Dell', 'Lore.', 'Lore.')`,
      [PLACE, base],
    );
    await asSystem.query(`insert into "boss_instance" ("map", "kind", "zone", "position") values ($1, 'dungeon', 0, -2)`, [BOSS_MAP]);
    await asSystem.query(
      `insert into "boss" ("id", "map", "key", "position", "encounterIds") values ($1, $2, 'test-delete', 0, $3)`,
      [base, BOSS_MAP, [base]],
    );
    await asSystem.query(
      `insert into "boss_line" ("bossId", "lang", "version", "isCurrent", "origin", "text")
       values ($1, 'enUS', 1, true, 'rewritten', 'Story.')`,
      [base],
    );
    await asSystem.query(
      `insert into "text_override" ("teamId", "lang", "source", "lineId", "text")
       select "id", 'enUS', 'bosses', $1, 'Said.' from "team" where "game" = 'classic' limit 1`,
      [BOSS],
    );
    const tables: [string, string, unknown][] = [
      ["lore_line", `"lineId" = $1`, PLACE],
      ["boss_line", `"bossId" = $1`, base],
      ["text_override", `"lineId" = $1`, BOSS],
    ];
    const before = await rowsOf(tables);
    const place = await (await remove("places", PLACE, "esMX")).json();
    const boss = await (await remove("bosses", BOSS)).json();
    expect(await rowsOf(tables)).toEqual([[], [], []]);
    expect((await undo(place.undoId)).status).toBe(200);
    expect((await undo(boss.undoId)).status).toBe(200);
    expect(await rowsOf(tables)).toEqual(before);
  });

  it("refuses anybody but an admin, and an id that is none", async () => {
    await seedQuest("enUS");
    const { undoId } = await (await remove("quests", QUEST)).json();
    expect((await undo("nonsense")).status).toBe(404);
    admin = false;
    expect((await undo(undoId)).status).toBe(403);
    expect(await count(`"quest_line" where "lineId" = $1`, [QUEST])).toBe(0);
  });
});
