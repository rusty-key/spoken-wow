/**
 * Relinking gossip lines, against a real Postgres. Every line, speaker and BroadcastText row
 * here is this test's own, with ids far outside the game's, and relinking is limited to them.
 */
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { closeDb, db } from "@/lib/db";

import { relinkGossip } from "./relink";

const base = 960_000_000 + Math.floor(Math.random() * 30_000_000);
const bt = base;
const npc = base;
const HASH = `g:${"a".repeat(24)}${base.toString(16).padStart(8, "0")}`;
const BROADCAST = `g:b${bt}-tauren-male-warrior`;
const LOCALIZED = `g:ptBR-${"c".repeat(24)}${base.toString(16).padStart(8, "0")}`;
// The same three forms of a line said in chat.
const CHAT_HASH = HASH.replace("g:", "f:");
const CHAT = `f:${bt}:tauren-male-warrior`;
const CHAT_LOCALIZED = LOCALIZED.replace("g:", "f:");
const LINES = [HASH, BROADCAST, LOCALIZED, CHAT_HASH, CHAT, CHAT_LOCALIZED].flatMap((id) => [id, `${id}:m`, `${id}:f`]);

afterEach(async () => {
  await db().query(`delete from "gossip_merge" where "lineId" = any($1) or "mergedInto" = any($1)`, [LINES]);
  await db().query(`delete from "gossip_broadcast" where "lineId" = any($1)`, [LINES]);
  await db().query(`delete from "line_client" where "subject" = any($1)`, [LINES]);
  await db().query(`delete from "broadcast_text" where "broadcastTextId" between $1 and $1 + 1`, [bt]);
  await db().query(`delete from "quest_line_speaker" where "lineId" = any($1)`, [LINES]);
  await db().query(`delete from "quest_line" where "lineId" = any($1)`, [LINES]);
  await db().query(`delete from "entity_name" where "kind" = 'creature' and "entityId" = any($1::text[])`, [
    [String(npc), String(npc + 1)],
  ]);
});

afterAll(closeDb);

/** A current gossip row, and its speaker in the same language. */
async function line(lineId: string, lang: string, text: string, opts: { speaker?: number; createdAt?: string; source?: string; quest?: number } = {}) {
  const english = lang === "enUS";
  await db().query(
    `insert into "quest_line"
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "fileName",
        "text", "originalText", "localeText", "createdAt", "playerGender", "questId")
     values ($1, 0, $2, 1, true, 'contributed', $7, $3, $4, $4, $5, $6, $8, $9)`,
    [
      lineId, lang, lineId.slice(2), text, english ? null : text, opts.createdAt ?? new Date().toISOString(),
      opts.source ?? "gossip", /:([mf])$/.exec(lineId)?.[1] ?? null, opts.quest ?? null,
    ],
  );
  await db().query(
    `insert into "quest_line_speaker"
       ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "flavor", "voice")
     select $1, 0, $2, coalesce(max("ord"), 0) + 1, 'creature', $3, 'Test Speaker', 'tauren', 'male', 'warrior',
            'tauren-male-warrior'
       from "quest_line_speaker" where "lang" = $2`,
    [lineId, lang, opts.speaker ?? npc],
  );
}

async function speaks(lineId: string, id: number) {
  await db().query(`insert into "gossip_broadcast" ("lineId", "broadcastTextId", "matchedBy") values ($1, $2, 'text')`, [
    lineId,
    id,
  ]);
}

async function current(lineId: string) {
  const { rows } = await db().query<{ lang: string; text: string; fileName: string }>(
    `select "lang", "text", "fileName" from "quest_line" where "lineId" = $1 and "isCurrent" order by "lang"`,
    [lineId],
  );
  return rows;
}

describe("relinkGossip", () => {
  it("gives a line with no id the one its own language's text reads as", async () => {
    await line(LOCALIZED, "ptBR", "Olá, $gviajante:viajanta;.");
    await db().query(
      `insert into "broadcast_text" ("lang", "broadcastTextId", "text", "text1", "build") values ('ptBR', $1, $2, '', 1)`,
      [bt, "  olá,   $Gviajante:viajanta;."],
    );
    await db().query(`update "quest_line" set "localeText" = 'Olá, viajante.' where "lineId" = $1`, [LOCALIZED]);

    expect(await relinkGossip("classic", { lineIds: LINES })).toMatchObject({ linked: 1 });
    const { rows } = await db().query(`select "broadcastTextId" from "gossip_broadcast" where "lineId" = $1`, [LOCALIZED]);
    expect(rows).toEqual([{ broadcastTextId: bt }]);
  });

  it("links a line that kept its $u branch unresolved, as the client sent it", async () => {
    await line(LOCALIZED, "ptBR", "Olá, $uviajante:viajanta;.");
    await db().query(
      `insert into "broadcast_text" ("lang", "broadcastTextId", "text", "text1", "build") values ('ptBR', $1, $2, '', 1)`,
      [bt, "Olá, $uviajante:viajanta;."],
    );

    expect(await relinkGossip("classic", { lineIds: LINES })).toMatchObject({ linked: 1 });
  });

  it("merges a moment minted twice into the line named by its id, renaming nothing", async () => {
    await line(BROADCAST, "ptBR", "Bem-vindo.", { createdAt: "2026-10-02T00:00:00Z" });
    await line(HASH, "enUS", "Welcome.", { createdAt: "2026-10-01T00:00:00Z" });
    await line(HASH, "ptBR", "Bem-vindo.");
    await db().query(`delete from "quest_line_speaker" where "lineId" = $1 and "lang" = 'ptBR'`, [HASH]);
    await speaks(BROADCAST, bt);
    await speaks(HASH, bt);

    expect(await relinkGossip("classic", { lineIds: LINES })).toEqual({ linked: 0, merges: [[HASH, BROADCAST]] });
    expect(await current(BROADCAST)).toEqual([
      { lang: "enUS", text: "Welcome.", fileName: BROADCAST.slice(2) },
      { lang: "ptBR", text: "Bem-vindo.", fileName: BROADCAST.slice(2) },
    ]);
    expect(await current(HASH)).toEqual([]);
    const { rows: speakers } = await db().query(
      `select "lang" from "quest_line_speaker" where "lineId" = $1 order by 1`,
      [BROADCAST],
    );
    expect(speakers.map((row) => row.lang)).toEqual(["enUS", "ptBR"]);
    const { rows: merged } = await db().query(`select "mergedInto" from "gossip_merge" where "lineId" = $1`, [HASH]);
    expect(merged).toEqual([{ mergedInto: BROADCAST }]);

    expect(await relinkGossip("classic", { lineIds: LINES })).toEqual({ linked: 0, merges: [] });
  });

  it("keeps who added a speaker by hand, or a merged one would read as the extract's", async () => {
    await line(BROADCAST, "enUS", "Welcome.");
    await line(HASH, "enUS", "Welcome.");
    await line(HASH, "ptBR", "Olá.");
    await db().query(`update "quest_line_speaker" set "addedBy" = 'tester' where "lineId" = $1`, [HASH]);
    await speaks(BROADCAST, bt);
    await speaks(HASH, bt);

    await relinkGossip("classic", { lineIds: LINES });
    const { rows } = await db().query(
      `select "addedBy" from "quest_line_speaker" where "lineId" = $1 and "lang" = 'ptBR'`,
      [BROADCAST],
    );
    expect(rows).toEqual([{ addedBy: "tester" }]);
  });

  it("keeps every client either of two merged lines was sent from", async () => {
    await line(BROADCAST, "enUS", "Welcome.");
    await line(HASH, "enUS", "Welcome.");
    await speaks(BROADCAST, bt);
    await speaks(HASH, bt);
    await db().query(
      `insert into "line_client" ("subject", "version", "seeded")
       values ($1, '2.5.6', false), ($1, '1.15.9', true), ($2, '1.60.1', false), ($2, '1.15.9', false)`,
      [BROADCAST, HASH],
    );

    expect(await relinkGossip("classic", { lineIds: LINES })).toMatchObject({ merges: [[HASH, BROADCAST]] });
    const { rows } = await db().query(
      `select "version", "seeded" from "line_client" where "subject" = $1 order by "version"`,
      [BROADCAST],
    );
    expect(rows).toEqual([
      { version: "1.15.9", seeded: false },
      { version: "1.60.1", seeded: false },
      { version: "2.5.6", seeded: false },
    ]);
  });

  it("leaves lines of one moment that read differently", async () => {
    await line(BROADCAST, "ptBR", "Bem-vindo.");
    await line(HASH, "ptBR", "Bem-vindo de novo.");
    await speaks(BROADCAST, bt);
    await speaks(HASH, bt);
    expect((await relinkGossip("classic", { lineIds: LINES })).merges).toEqual([]);
  });

  it("leaves lines of one moment that other NPCs speak", async () => {
    await line(BROADCAST, "ptBR", "Bem-vindo.");
    await line(HASH, "ptBR", "Bem-vindo.", { speaker: npc + 1 });
    await speaks(BROADCAST, bt);
    await speaks(HASH, bt);
    expect((await relinkGossip("classic", { lineIds: LINES })).merges).toEqual([]);
  });

  it("leaves a greeting and a chat line of the same words apart", async () => {
    await line(HASH, "enUS", "Welcome.");
    await line(CHAT, "enUS", "Welcome.", { source: "followup" });
    await speaks(HASH, bt);
    expect((await relinkGossip("classic", { lineIds: LINES })).merges).toEqual([]);
  });

  it("merges a line whose language splits it by player gender, each form under its own id", async () => {
    await line(BROADCAST, "enUS", "Welcome.");
    await line(LOCALIZED, "enUS", "Welcome.");
    await line(`${LOCALIZED}:m`, "ptBR", "Olá, $gviajante:viajanta;.");
    await line(`${LOCALIZED}:f`, "ptBR", "Olá, $gviajante:viajanta;.");
    for (const id of [BROADCAST, LOCALIZED, `${LOCALIZED}:m`, `${LOCALIZED}:f`]) await speaks(id, bt);

    expect((await relinkGossip("classic", { lineIds: LINES })).merges).toEqual([[LOCALIZED, BROADCAST]]);
    for (const g of ["m", "f"]) {
      expect(await current(`${BROADCAST}:${g}`)).toEqual([
        { lang: "ptBR", text: "Olá, $gviajante:viajanta;.", fileName: `${g}-${BROADCAST.slice(2)}` },
      ]);
    }
    const { rows } = await db().query(`select "lineId", "mergedInto" from "gossip_merge" where "lineId" = any($1) order by 1`, [LINES]);
    expect(rows).toEqual(["", ":f", ":m"].map((g) => ({ lineId: `${LOCALIZED}${g}`, mergedInto: `${BROADCAST}${g}` })));
  });
});

describe("relinkGossip: lines said in chat", () => {
  async function broadcast(lang: string, id: number, text: string) {
    await db().query(
      `insert into "broadcast_text" ("lang", "broadcastTextId", "text", "text1", "build") values ($1, $2, $3, '', 1)`,
      [lang, id, text],
    );
  }

  it("merges one minted in another language into the line named by its id, once the id is known", async () => {
    await line(CHAT_LOCALIZED, "ptBR", "Adeus.", { source: "followup", quest: 5 });
    await line(CHAT, "enUS", "Farewell.", { source: "followup", quest: 5 });
    await broadcast("ptBR", bt, "Adeus.");

    expect(await relinkGossip("classic", { lineIds: LINES })).toEqual({ linked: 1, merges: [[CHAT_LOCALIZED, CHAT]] });
    const file = CHAT.slice(2).replace(":", "-");
    expect(await current(CHAT)).toEqual([
      { lang: "enUS", text: "Farewell.", fileName: CHAT.slice(2) },
      { lang: "ptBR", text: "Adeus.", fileName: file },
    ]);
    expect(await current(CHAT_LOCALIZED)).toEqual([]);
    const { rows } = await db().query(`select 1 from "gossip_broadcast" where "lineId" = $1`, [CHAT]);
    expect(rows).toEqual([]);
  });

  it("finds its duplicate under any id of its words, not the lowest alone", async () => {
    const other = `f:${bt + 1}:tauren-male-warrior`;
    LINES.push(other);
    await line(CHAT_HASH, "enUS", "Farewell.", { source: "followup" });
    await line(other, "enUS", "Farewell.", { source: "followup" });
    await broadcast("enUS", bt, "Farewell.");
    await broadcast("enUS", bt + 1, "Farewell.");

    expect(await relinkGossip("classic", { lineIds: LINES })).toEqual({ linked: 1, merges: [[CHAT_HASH, other]] });
  });

  it("keeps the quest of a follow-up merged into a line no quest was known for", async () => {
    await line(CHAT, "enUS", "Farewell.", { source: "chatter" });
    await line(CHAT_LOCALIZED, "ptBR", "Adeus.", { source: "followup", quest: 5 });
    await speaks(CHAT_LOCALIZED, bt);

    await relinkGossip("classic", { lineIds: LINES });
    const { rows } = await db().query(
      `select "lang", "source", "questId" from "quest_line" where "lineId" = $1 and "isCurrent" order by 1`,
      [CHAT],
    );
    expect(rows).toEqual([
      { lang: "enUS", source: "chatter", questId: null },
      { lang: "ptBR", source: "followup", questId: 5 },
    ]);
  });

  it("files each side's translations under the English the other brought", async () => {
    await line(CHAT_HASH, "enUS", "Farewell.", { source: "followup" });
    await line(CHAT_LOCALIZED, "ptBR", "Adeus.", { source: "followup" });
    await speaks(CHAT_HASH, bt);
    await speaks(CHAT_LOCALIZED, bt);
    await relinkGossip("classic", { lineIds: LINES });
    await line(CHAT, "deDE", "Leb wohl.", { source: "followup" });
    await relinkGossip("classic", { lineIds: LINES });

    const { rows } = await db().query(
      `select "lang", "originalText" from "quest_line" where "lineId" = $1 and "isCurrent" order by 1`, [CHAT]);
    expect(rows).toEqual(["deDE", "enUS", "ptBR"].map((lang) => ({ lang, originalText: "Farewell." })));
  });

  it("leaves a line apart whose words are those of two named lines", async () => {
    const other = `f:${bt + 1}:tauren-male-warrior`;
    if (!LINES.includes(other)) LINES.push(other);
    await line(CHAT, "enUS", "Farewell.", { source: "followup" });
    await line(other, "enUS", "Goodbye.", { source: "followup" });
    await line(CHAT_LOCALIZED, "ptBR", "Adeus.", { source: "followup" });
    await broadcast("ptBR", bt, "Adeus.");
    await broadcast("ptBR", bt + 1, "Adeus.");
    expect(await relinkGossip("classic", { lineIds: LINES })).toEqual({ linked: 1, merges: [] });
  });

  it("leaves two voices of one line apart", async () => {
    const gruff = `f:${bt}:tauren-male-gruff`;
    LINES.push(gruff);
    await line(CHAT, "enUS", "Farewell.", { source: "followup" });
    await line(gruff, "enUS", "Farewell.", { source: "followup" });
    expect((await relinkGossip("classic", { lineIds: LINES })).merges).toEqual([]);
  });
});
