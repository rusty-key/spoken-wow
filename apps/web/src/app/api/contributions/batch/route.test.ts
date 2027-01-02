/**
 * The batch path, against a real Postgres, for the reasons ../route.test.ts gives.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { readFileSync } from "node:fs";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb, db } from "@/lib/db";
import { MAX_ENVELOPES } from "@/lib/contributions/saved-variables";
import { recordUpload } from "@/lib/broadcast/store";

const afterResponse = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("next/server", () => ({ after: (task: () => unknown) => afterResponse.push(task) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));
vi.mock("@/lib/npc/resolve", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/npc/resolve")>();
  return { ...actual, resolveNpc: vi.fn(async () => undefined) };
});

import { checksum } from "@/lib/contributions/envelope";
import { resolveNpc } from "@/lib/npc/resolve";

import { POST } from "./route";

const ip = `203.0.113.${Math.floor(Math.random() * 200) + 20}`;
const fixture = (name: string) =>
  readFileSync(new URL(`../../../../../../../tests/fixtures/contributions/${name}`, import.meta.url), "utf8");
const quests = fixture("quests-accept.txt");
const readables = fixture("readables-page.txt");
const places = fixture("places-subzone.txt");

function post(body: unknown): Request {
  return new Request("https://example.com/api/contributions/batch", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": ip },
    body: JSON.stringify(body),
  });
}

/** A gossip line from npc 9123, checksummed the way the addon's writer does. */
function gossip(words: string): string {
  const body = `!SPOKEN1 quests\naddon=SpokenQuests/2.1.0\nbuild=1.60.1/69913\nlocale=enUS\nnpc=9123 Tester\nkind=creature\ntext<<\n${words}\n>>\n`;
  return `${body}sum=${checksum(body)}\n`;
}

const installId = crypto.randomUUID();

describe("game text caches in a sharing batch", () => {
  const id = 1_750_000_000 + Math.floor(Math.random() * 10_000_000);
  const userId = `broadcast-test-${id}`;
  const lineId = `g:esMX-${id.toString(16).padStart(32, "0")}`;
  const words = `Hola, aventurero ${id}.`;
  const row = { game: "classic", lang: "esMX", build: 70001, id, text: words, text1: "" };

  afterEach(async () => {
    await db().query('delete from "gossip_broadcast" where "lineId" = $1', [lineId]);
    await db().query('delete from "quest_line" where "lineId" = $1', [lineId]);
    for (const table of ['"broadcast_text"', '"retail"."broadcast_text"', '"broadcast_text_share"', '"retail"."broadcast_text_share"']) {
      await db().query(`delete from ${table} where "broadcastTextId" between $1 and $1 + 2`, [id]);
    }
    await db().query('delete from "broadcast_text_upload" where "userId" = $1', [userId]);
    await db().query('delete from "user" where "id" = $1', [userId]);
  });

  it("accepts an anonymous cache together with envelopes and links matching existing gossip", async () => {
    await db().query(
      `insert into "quest_line"
        ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "fileName", "text", "originalText", "localeText")
       values ($1, 0, 'esMX', 1, true, 'contributed', 'gossip', $2, $3, $3, $3)`,
      [lineId, lineId.slice(2), words],
    );
    const response = await POST(post({
      installId,
      envelopes: [readables],
      broadcast: [
        row,
        { ...row, build: 70000, text: "Viejo." },
        { ...row, game: "retail", text: "Hola en Retail." },
        { ...row, game: "unknown" },
        { ...row, lang: "xxYY" },
        { ...row, build: 70002, text: "Invalid\0" },
      ],
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ accepted: 1, broadcast: 2 });
    for (const task of afterResponse) await task();
    expect((await db().query('select "broadcastTextId" from "gossip_broadcast" where "lineId" = $1', [lineId])).rows)
      .toEqual([{ broadcastTextId: id }]);
    expect((await db().query('select "text" from "retail"."broadcast_text" where "broadcastTextId" = $1', [id])).rows)
      .toEqual([{ text: "Hola en Retail." }]);
  });

  it("keeps which install shared a row, and the build it read it from", async () => {
    await POST(post({ installId, broadcast: [row, { ...row, game: "retail", build: 70002 }] }));
    const other = crypto.randomUUID();
    await POST(post({ installId: other, broadcast: [{ ...row, build: 70003, text: "Tarde." }] }));
    const shared = (table: string) =>
      db().query(`select "lang", "installId", "build" from ${table} where "broadcastTextId" = $1`, [id]);
    expect((await shared('"broadcast_text_share"')).rows).toEqual([{ lang: "esMX", installId, build: 70001 }]);
    expect((await shared('"retail"."broadcast_text_share"')).rows).toEqual([{ lang: "esMX", installId, build: 70002 }]);
    await db().query('delete from "contribution_hit" where "installId" = $1', [other]);
  });

  it("takes a share whose rows mostly read as English: a few new rows are no sample of a cache", async () => {
    const english = [0, 1, 2].map((n) => ({ ...row, lang: "enUS", id: id + n, text: `Greetings ${id + n}.` }));
    expect(await (await POST(post({ installId, broadcast: english }))).json()).toMatchObject({ broadcast: 3 });
    const response = await POST(post({
      installId,
      broadcast: [english[0], english[1], { ...english[2], text: "Seid gegrüßt." }].map((each) => ({ ...each, lang: "deDE" })),
    }));
    expect(await response.json()).toMatchObject({ broadcast: 3 });
    expect((await db().query(`select "text" from "broadcast_text" where "lang" = 'deDE' and "broadcastTextId" = $1`, [id + 2])).rows)
      .toEqual([{ text: "Seid gegrüßt." }]);
  });

  it("lets a signed-in cache correct a shared row and protects it from later anonymous uploads", async () => {
    const shared = await POST(post({ installId, broadcast: [row] }));
    expect(shared.status).toBe(200);
    expect(await shared.json()).toMatchObject({ broadcast: 1 });
    await db().query('insert into "user" ("id", "name", "email", "emailVerified") values ($1, $1, $2, false)',
      [userId, `${userId}@example.invalid`]);
    await recordUpload("classic", userId, row.lang, 69000, [{ ...row, text: "Correcto." }]);
    const later = await POST(post({ installId, broadcast: [{ ...row, build: 99999, text: "Incorrecto." }] }));
    expect(later.status).toBe(200);
    expect((await db().query('select "text", "build" from "broadcast_text" where "broadcastTextId" = $1', [id])).rows)
      .toEqual([{ text: "Correcto.", build: 69000 }]);
  });

  it("uses the same install allowance as contributions", async () => {
    expect((await POST(post({ broadcast: [row] }))).status).toBe(400);
    for (let upload = 0; upload < 4; upload++) {
      expect((await POST(post({ installId, broadcast: [row] }))).status).toBe(200);
    }
    expect((await POST(post({ installId, envelopes: [readables] }))).status).toBe(429);
  });
});

afterEach(async () => {
  vi.mocked(resolveNpc).mockClear();
  afterResponse.length = 0;
  await db().query(`delete from "missing_audio_hit" where "installId" = $1`, [installId]);
  await db().query(`delete from "contribution_hit" where "installId" = $1`, [installId]);
  await db().query(`delete from "contribution" where "ip" = $1`, [ip]);
  await db().query(`delete from "contribution_hit" where "ip" = $1`, [ip]);
});

afterAll(async () => {
  await closeDb();
});

describe("POST /api/contributions/batch", () => {
  it("stores every good envelope and counts the rest by reason", async () => {
    const response = await POST(
      post({ envelopes: [quests, readables, places, quests.replace("9123", "9124"), 7], name: "Tester" }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      accepted: 2,
      known: 0,
      counted: 0,
      seen: 0,
      refused: { describe: 1, checksum: 1, malformed: 1 },
    });

    const { rows } = await db().query<{ source: string; name: string }>(
      `select "source", "name" from "contribution" where "ip" = $1 order by "source"`,
      [ip],
    );
    expect(rows).toEqual([
      { source: "quests", name: "Tester" },
      { source: "readables", name: "Tester" },
    ]);
  });

  it("stores a split translation's text once for each player gender that sent it", async () => {
    const questId = 2_000_000_000 - Math.floor(Math.random() * 1_000_000);
    const lineIds = ["m", "f"].map((side) => `q:${questId}:accept:${side}`);
    await db().query(
      `insert into "quest_line"
         ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "playerGender", "fileName", "text", "originalText", "localeText")
       select id, 0, 'deDE', 1, true, 'extracted', 'accept', $2, right(id, 1), id, $3, 'Hail.', $3 from unnest($1::text[]) as id`,
      [lineIds, questId, "Seid gegrüßt, $gHeld:Heldin;."],
    );
    try {
      const envelope = (readerSex: number) => {
        const body = `!SPOKEN1 quests\naddon=SpokenQuests/2.1.0\nbuild=1.60.1/69913\nlocale=deDE\nreaderSex=${readerSex}\nquest=${questId}\nevent=accept\ntitle=Test\ntext<<\nWillkommen.\n>>\n`;
        return `${body}sum=${checksum(body)}\n`;
      };
      await POST(post({ envelopes: [envelope(2), envelope(3), envelope(2)] }));

      const { rows } = await db().query(
        `select "meta"->>'readerSex' as "sex", "count" from "contribution" where "ip" = $1 order by 1`,
        [ip],
      );
      expect(rows).toEqual([{ sex: "2", count: 2 }, { sex: "3", count: 1 }]);
    } finally {
      await db().query(`delete from "quest_line" where "lineId" = any($1::text[])`, [lineIds]);
    }
  });

  it("thanks for a line the corpus already has and stores nothing for it", async () => {
    const questId = 2_000_000_000 - Math.floor(Math.random() * 1_000_000);
    const lineId = `q:${questId}:accept`;
    await db().query(
      `insert into "quest_line"
         ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText")
       values ($1, 0, 'enUS', 1, true, 'extracted', 'accept', split_part($1, ':', 2)::int, $1, $2, $2)`,
      [lineId, "Kill six.$B$BThen come back, $n."],
    );
    try {
      const envelope = (text: string) => {
        const body = `!SPOKEN1 quests\naddon=SpokenQuests/2.1.0\nbuild=1.60.1/69913\nlocale=enUS\nquest=${questId}\nevent=accept\nnpc=9123 Tester\nkind=creature\ntitle=Test\ntext<<\n${text}\n>>\n`;
        return `${body}sum=${checksum(body)}\n`;
      };
      const response = await POST(
        post({ envelopes: [envelope("Kill six.\n\nThen come back, $N."), envelope("Kill seven.\n\nThen come back, $N.")] }),
      );
      expect(await response.json()).toEqual({ ok: true, accepted: 2, known: 1, counted: 0, seen: 0, refused: {} });

      const { rows } = await db().query<{ text: string }>(`select "text" from "contribution" where "ip" = $1`, [ip]);
      expect(rows.map((row) => row.text)).toEqual(["Kill seven.\n\nThen come back, $N."]);
    } finally {
      await db().query(`delete from "quest_line" where "lineId" = $1`, [lineId]);
    }
  });

  it("refuses a line Postgres cannot store and keeps the rest of the file", async () => {
    const response = await POST(post({ envelopes: [gossip("Hail."), gossip("Fare\u0000well.")] }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ accepted: 1, refused: { malformed: 1 } });
  });

  it("resolves each speaker once, however many of their lines arrive", async () => {
    await POST(post({ envelopes: [gossip("Hail."), gossip("Farewell."), gossip("Well met.")] }));
    expect(resolveNpc).not.toHaveBeenCalled();
    for (const task of afterResponse.splice(0)) await task();
    expect(resolveNpc).toHaveBeenCalledTimes(1);
  });

  it("counts two copies of one line in a file as two sends", async () => {
    const noted = (extra: string) => {
      const body = `!SPOKEN1 quests\naddon=SpokenQuests/2.1.0\nbuild=1.60.1/69913\nlocale=enUS\nquest=9123\nevent=accept\n${extra}title=Dup\ntext<<\nThe same words twice.\n>>\n`;
      return `${body}sum=${checksum(body)}\n`;
    };
    const response = await POST(post({ envelopes: [noted(""), noted("npc=9123 Tester\nkind=creature\n")], name: "Tester" }));
    expect(await response.json()).toMatchObject({ accepted: 2, known: 0 });

    const { rows } = await db().query<{ id: number; count: number; npc: string | null }>(
      `select "id", "count", "meta"->>'npc' as "npc" from "contribution" where "ip" = $1`,
      [ip],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ count: 2, npc: "9123 Tester" });
    const senders = await db().query(`select 1 from "contribution_sender" where "contributionId" = $1`, [rows[0]?.id]);
    expect(senders.rows).toHaveLength(2);
  });

  it("counts one upload as one hit against the shared limit", async () => {
    await POST(post({ envelopes: [quests, readables] }));
    const hits = await db().query(`select 1 from "contribution_hit" where "ip" = $1`, [ip]);
    expect(hits.rows).toHaveLength(1);
  });

  it("refuses once the hour's allowance is spent", async () => {
    for (let i = 0; i < 10; i++) await POST(post({ envelopes: [readables] }));
    expect((await POST(post({ envelopes: [readables] }))).status).toBe(429);
  });

  it("refuses an empty upload and an oversized one", async () => {
    expect((await POST(post({ envelopes: [] }))).status).toBe(400);
    expect((await POST(post({}))).status).toBe(400);
    expect((await POST(post({ envelopes: Array(MAX_ENVELOPES + 1).fill(readables) }))).status).toBe(413);
  });

  it("answers a filled honeypot with 200 and writes nothing", async () => {
    expect((await POST(post({ envelopes: [quests], website: "x" }))).status).toBe(200);
    const { rows } = await db().query(`select 1 from "contribution" where "ip" = $1`, [ip]);
    expect(rows).toHaveLength(0);
  });
});

describe("POST /api/contributions/batch from the manager", () => {
  const questId = 2_000_000_000 - Math.floor(Math.random() * 1_000_000);
  const lineId = `q:${questId}:accept`;

  /** A gathered accept panel the corpus has, heard with the given pack. */
  function heard(pack: string, packVersion?: string, text = "Kill six.\n\nThen come back, $N."): string {
    const version = packVersion ? `packVersion=${packVersion}\n` : "";
    const body = `!SPOKEN1 quests\naddon=SpokenQuests/2.1.0\nbuild=1.60.1/69913\nlocale=enUS\npack=${pack}\n${version}quest=${questId}\nevent=accept\nnpc=9123 Tester\nkind=creature\ntitle=Test\ntext<<\n${text}\n>>\n`;
    return `${body}sum=${checksum(body)}\n`;
  }

  async function hits() {
    const { rows } = await db().query<{ lineId: string; packLang: string; packVersion: string | null }>(
      `select "lineId", "packLang", "packVersion" from "missing_audio_hit" where "installId" = $1 order by "packLang"`,
      [installId],
    );
    return rows;
  }

  beforeAll(async () => {
    await db().query(
      `insert into "quest_line"
         ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText")
       values ($1, 0, 'enUS', 1, true, 'extracted', 'accept', split_part($1, ':', 2)::int, $1, $2, $2)`,
      [lineId, "Kill six.$B$BThen come back, $n."],
    );
  });

  afterAll(async () => {
    await db().query(`delete from "quest_line" where "lineId" = $1`, [lineId]);
  });

  it("counts a known line once per line, pack language and install", async () => {
    const response = await POST(post({ envelopes: [heard("enUS", "2.3.0"), heard("deDE", "none")], installId }));
    expect(await response.json()).toEqual({ ok: true, accepted: 2, known: 2, counted: 2, seen: 0, refused: {} });
    expect(await hits()).toEqual([
      { lineId, packLang: "deDE", packVersion: "none" },
      { lineId, packLang: "enUS", packVersion: "2.3.0" },
    ]);

    await POST(post({ envelopes: [heard("enUS", "2.4.0")], installId }));
    expect(await hits()).toEqual([
      { lineId, packLang: "deDE", packVersion: "none" },
      { lineId, packLang: "enUS", packVersion: "2.4.0" },
    ]);
  });

  it("counts no silence for a hand-in's words sent under the next quest", async () => {
    const [handedIn, offered] = [`q:${questId - 1}:complete`, `q:${questId - 2}:complete`];
    const start = `q:${questId - 2}:accept`;
    for (const [id, text] of [[handedIn, "The lid opens."], [offered, "Maps, hm?"]]) {
      await db().query(
        `insert into "quest_line"
           ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText")
         values ($1, 0, 'enUS', 1, true, 'extracted', 'complete', split_part($1, ':', 2)::int, $1, $2, $2)`,
        [id, text],
      );
    }
    for (const [ord, id] of [handedIn, start].entries()) {
      await db().query(
        `insert into "quest_line_speaker"
           ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "voice")
         values ($1, 0, 'enUS', $2, 'creature', 9123, 'Tester', 'human', 'male', 'human-male')`,
        [id, questId - ord],
      );
    }
    try {
      const earlier = (await hits()).length;
      const body = heard("enUS", "2.3.0", "The lid opens.")
        .replace(/sum=\d+\n$/, "")
        .replace(`quest=${questId}\nevent=accept`, `quest=${questId - 2}\nevent=complete`);
      const response = await POST(post({ envelopes: [`${body}sum=${checksum(body)}\n`], installId }));
      expect(await response.json()).toMatchObject({ accepted: 1, known: 1, counted: 0 });
      expect(await hits()).toHaveLength(earlier);
    } finally {
      await db().query(`delete from "quest_line_speaker" where "lineId" = any($1::text[])`, [[handedIn, start]]);
      await db().query(`delete from "quest_line" where "lineId" = any($1::text[])`, [[handedIn, offered]]);
    }
  });

  it("stores an unknown line as a contribution, as without an install id", async () => {
    const response = await POST(post({ envelopes: [heard("enUS", "2.3.0", "Kill seven.")], installId }));
    expect(await response.json()).toMatchObject({ known: 0, counted: 0 });
    const { rows } = await db().query(`select 1 from "contribution" where "ip" = $1`, [ip]);
    expect(rows).toHaveLength(1);
    expect(await hits()).toEqual([]);
  });

  it("keeps a line from an addon that predates packVersion, without one", async () => {
    await POST(post({ envelopes: [heard("enUS")], installId }));
    expect(await hits()).toEqual([{ lineId, packLang: "enUS", packVersion: null }]);
  });

  it("counts nothing without an install id, and ignores one that is not a UUID", async () => {
    await POST(post({ envelopes: [heard("enUS", "2.3.0")] }));
    const response = await POST(post({ envelopes: [heard("enUS", "2.3.0")], installId: "not-an-id" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ known: 1, counted: 0 });
    const { rows } = await db().query(`select 1 from "missing_audio_hit" where "lineId" = $1`, [lineId]);
    expect(rows).toEqual([]);
  });

  it("refuses an install past its own allowance while the IP still has room", async () => {
    for (let i = 0; i < 4; i++) await POST(post({ envelopes: [readables], installId }));
    expect((await POST(post({ envelopes: [readables], installId }))).status).toBe(429);
    expect((await POST(post({ envelopes: [readables] }))).status).toBe(200);
  });
});

describe("where the player met each NPC", () => {
  const npcId = 990_000_101;
  const seen = (zones: string, id = npcId) => {
    const body = `!SPOKEN1 seen\naddon=SpokenQuests/9.9.9\nbuild=1.15.8/63829\nnpc=creature:${id}\nzones=${zones}\n`;
    return `${body}sum=${checksum(body)}\n`;
  };
  const sightings = async () =>
    (await db().query(`select "uiMapID", "uploader" from "npc_sighting" where "npcId" = $1 order by 1`, [npcId])).rows;

  afterEach(async () => {
    await db().query(`delete from "npc_sighting" where "npcId" = $1`, [npcId]);
  });

  it("keeps a sighting beside the lines, under the uploader and never as a contribution", async () => {
    const response = await POST(post({ envelopes: [seen("1413,1411"), readables] }));
    expect(await response.json()).toMatchObject({ accepted: 1, seen: 1, refused: {} });
    const rows = await sightings();
    expect(rows.map((row) => row.uiMapID)).toEqual([1411, 1413]);
    // No account and no install: this upload is its own voucher, and no address is kept.
    expect(rows.every((row) => /^upload:[0-9a-f-]{36}$/.test(row.uploader))).toBe(true);
    const { rows: contributions } = await db().query(`select "source" from "contribution" where "ip" = $1`, [ip]);
    expect(contributions.map((row) => row.source)).toEqual(["readables"]);
  });

  it("offers the name a newer addon's sighting carries to that language's translators", async () => {
    await db().query(
      `insert into "entity_name" ("kind", "entityId", "lang", "version", "isCurrent", "origin", "name")
       values ('creature', $1, 'enUS', 1, true, 'extracted', 'Alba Fairmoon')`,
      [String(npcId)],
    );
    try {
      const body = `!SPOKEN1 seen\naddon=SpokenQuests/9.9.9\nbuild=1.15.8/63829\nlocale=esMX\nnpc=creature:${npcId}\nzones=1411\nname=Alba Lunaclara\n`;
      await POST(post({ envelopes: [`${body}sum=${checksum(body)}\n`] }));
      const { rows } = await db().query(
        `select "lang", "name", "status" from "name_contribution" where "kind" = 'creature' and "entityId" = $1`,
        [String(npcId)],
      );
      expect(rows).toEqual([{ lang: "esMX", name: "Alba Lunaclara", status: "new" }]);
    } finally {
      await db().query(`delete from "name_contribution" where "entityId" = $1`, [String(npcId)]);
      await db().query(`delete from "entity_name" where "kind" = 'creature' and "entityId" = $1`, [String(npcId)]);
    }
  });

  it("refuses a sighting no game wrote, and keeps the rest of the file", async () => {
    const response = await POST(post({ envelopes: [seen("1411,Durotar"), seen("1411").replace("1411\n", "1412\n")] }));
    expect(await response.json()).toMatchObject({ accepted: 0, refused: { incomplete: 1, checksum: 1 } });
    expect(await sightings()).toEqual([]);
  });
});
