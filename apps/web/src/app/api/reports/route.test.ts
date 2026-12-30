/**
 * The public write path, against a real Postgres.
 *
 * The defences here are the reason this route exists in the shape it does, and every one of
 * them is only observable end to end: a honeypot that returned 400 would still "work" in a
 * unit test of the validator, and a rate limit held in memory would pass one too.
 *
 * Needs DATABASE_URL and migrations applied:
 *   docker compose up -d postgres && deploy/bin/migrate.sh "$PWD/web"
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { audioRelPath } from "@/lib/audio";
import { closeDb, db } from "@/lib/db";
import { checksum } from "@/lib/contributions/envelope";
import { asSystem } from "@/lib/teams/testing";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
/** Anonymous unless a test signs in. */
const signedIn = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: async () => (signedIn.userId ? { user: { id: signedIn.userId } } : null) } },
}));

/** Real unless a test fills it: a line whose file the override test controls without a corpus. */
const corpusLines = vi.hoisted(() => [] as { lineId: string; fileName: string }[]);
vi.mock("@/lib/reports/target", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/reports/target")>();
  return {
    ...real,
    resolveTarget: async (...args: Parameters<typeof real.resolveTarget>) =>
      corpusLines.length ? corpusLines : real.resolveTarget(...args),
  };
});

import { POST } from "./route";

const ip = "203.0.113.99";

/** Written by tests/lua/contribute_envelope_test.lua, as the addon writes a report's context. */
const observed = readFileSync(
  new URL("../../../../../../tests/fixtures/contributions/quests-observed.txt", import.meta.url),
  "utf8",
);

function post(body: unknown): Request {
  return new Request("https://example.com/api/reports", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": ip },
    body: JSON.stringify(body),
  });
}

function valid(overrides: Record<string, unknown> = {}) {
  return { target: "quest/1/accept", category: "pronunciation", body: "Wrong.", ...overrides };
}

afterEach(async () => {
  await asSystem.query(`delete from "report" where "ip" = $1`, [ip]);
  await asSystem.query(`delete from "contribution" where "ip" = $1`, [ip]);
  await asSystem.query(`delete from "contribution_hit" where "ip" = $1`, [ip]);
});

afterAll(async () => {
  await closeDb();
});

describe("POST /api/reports", () => {
  it("writes a report", async () => {
    expect((await POST(post(valid()))).status).toBe(200);

    const { rows } = await asSystem.query<{ target: string }>(
      `select "target" from "report" where "ip" = $1`,
      [ip],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].target).toBe("quest/1/accept");
  });

  it("answers a filled honeypot with 200 and writes nothing", async () => {
    expect((await POST(post(valid({ website: "http://spam.example" })))).status).toBe(200);

    const { rows } = await asSystem.query(`select 1 from "report" where "ip" = $1`, [ip]);
    expect(rows).toHaveLength(0);
  });

  it("rejects an event a quest address cannot carry", async () => {
    expect((await POST(post(valid({ target: "quest/1/gossip" })))).status).toBe(400);
  });

  it("rejects an unknown category", async () => {
    expect((await POST(post(valid({ category: "lore" })))).status).toBe(400);
  });

  it("refuses a report on a story instead of filing it as a quest's", async () => {
    expect((await POST(post(valid({ source: "stories" })))).status).toBe(400);
  });

  it("refuses the eleventh report in ten minutes", async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect((await POST(post(valid()))).status).toBe(200);
    }

    expect((await POST(post(valid()))).status).toBe(429);
  });

  it("forgets reports older than ten minutes", async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect((await POST(post(valid()))).status).toBe(200);
    }
    await asSystem.query(
      `update "report" set "createdAt" = now() - interval '11 minutes' where "ip" = $1`,
      [ip],
    );

    expect((await POST(post(valid()))).status).toBe(200);
  });

  it("counts a signed-in reporter by account, not by address", async () => {
    const userId = `test-reporter-${randomUUID()}`;
    await asSystem.query(
      `insert into "user" ("id", "name", "email", "emailVerified") values ($1, 'Reporter', $2, false)`,
      [userId, `${userId}@example.invalid`],
    );
    try {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        expect((await POST(post(valid()))).status).toBe(200);
      }

      signedIn.userId = userId;
      expect((await POST(post(valid()))).status).toBe(200);
      for (let attempt = 0; attempt < 9; attempt += 1) {
        expect((await POST(post(valid()))).status).toBe(200);
      }
      expect((await POST(post(valid()))).status).toBe(429);
    } finally {
      signedIn.userId = null;
      await asSystem.query(`delete from "report" where "userId" = $1`, [userId]);
      await asSystem.query(`delete from "user" where "id" = $1`, [userId]);
    }
  });

  it("files a readables report against a minted page's key", async () => {
    const key = `n${randomUUID()}`;
    const lineId = `b:${key}`;
    await asSystem.query(
      `insert into "book_page" ("lineId", "bookId", "pageNumber") values ($1, $2, 1)`,
      [lineId, key],
    );
    try {
      await asSystem.query(
        `insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text")
         values ($1, 'enUS', 1, true, 'contributed', 'Minted', 'Words.')`,
        [lineId],
      );

      expect((await POST(post(valid({ source: "readables", target: key })))).status).toBe(200);

      const { rows } = await asSystem.query<{ lineId: string | null }>(
        `select "lineId" from "report" where "ip" = $1`,
        [ip],
      );
      expect(rows).toEqual([{ lineId }]);
    } finally {
      await asSystem.query(`delete from "book_line" where "lineId" = $1`, [lineId]);
      await asSystem.query(`delete from "book_page" where "lineId" = $1`, [lineId]);
    }
  });

  it("files a report with a folded minted page's key under the real page", async () => {
    const key = `n${randomUUID()}`;
    const mintedId = `b:${key}`;
    const realId = `b:${700_000_000 + Math.floor(Math.random() * 90_000_000)}`;
    const num = Number(realId.slice(2));
    await asSystem.query(
      `insert into "book_page" ("lineId", "pageTextId", "bookId", "pageNumber") values ($1, $2::int, $2::int::text, 1)`,
      [realId, num],
    );
    await asSystem.query(
      `insert into "book_page" ("lineId", "bookId", "pageNumber", "aliasOf") values ($1, $2, 1, $3)`,
      [mintedId, key, realId],
    );
    try {
      await asSystem.query(
        `insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text")
         values ($1, 'enUS', 1, true, 'extracted', 'Real', 'Words.')`,
        [realId],
      );
      expect((await POST(post(valid({ source: "readables", target: key })))).status).toBe(200);
      const { rows } = await asSystem.query(`select "lineId" from "report" where "ip" = $1`, [ip]);
      expect(rows).toEqual([{ lineId: realId }]);
    } finally {
      await asSystem.query(`delete from "book_line" where "lineId" = $1`, [realId]);
      await asSystem.query(`delete from "book_page" where "lineId" = $1`, [mintedId]);
      await asSystem.query(`delete from "book_page" where "lineId" = $1`, [realId]);
    }
  });

  it("files a bosses report against the boss's audio path, and refuses a path no boss owns", async () => {
    const map = -2;
    const id = -Math.floor(1e6 + Math.random() * 1e9);
    const key = `report-${randomUUID().slice(0, 8)}`;
    await asSystem.query(
      `insert into "boss_instance" ("map", "kind", "zone", "position") values ($1, 'dungeon', 0, -2)`,
      [map],
    );
    try {
      await asSystem.query(
        `insert into "boss" ("id", "map", "key", "position", "encounterIds") values ($1, $2, $3, 0, $4)`,
        [id, map, key, [id]],
      );

      expect((await POST(post(valid({ source: "bosses", target: `${map}/nobody-${key}` })))).status).toBe(400);
      // Exactly '<map>/<slug>': a trailing segment is not the same boss under another address.
      expect((await POST(post(valid({ source: "bosses", target: `${map}/${key}/extra` })))).status).toBe(400);
      expect((await POST(post(valid({ source: "bosses", target: `${map}/${key}` })))).status).toBe(200);

      const { rows } = await asSystem.query(`select "lineId", "target" from "report" where "ip" = $1`, [ip]);
      expect(rows).toEqual([{ lineId: `boss:${map}:${key}`, target: `${map}/${key}` }]);
    } finally {
      await asSystem.query(`delete from "boss" where "map" = $1`, [map]);
      await asSystem.query(`delete from "boss_instance" where "map" = $1`, [map]);
    }
  });

  it("stores no lineId when the claimed line does not belong to the target", async () => {
    await POST(post(valid({ lineId: "g:not-a-real-line" })));

    const { rows } = await asSystem.query<{ lineId: string | null }>(
      `select "lineId" from "report" where "ip" = $1`,
      [ip],
    );
    expect(rows[0].lineId).toBeNull();
  });

  it("stores the queue its category goes to", async () => {
    expect((await POST(post(valid({ category: "other" })))).status).toBe(200);
    expect((await POST(post(valid({ category: "wrong_voice" })))).status).toBe(200);
    const { rows } = await asSystem.query(
      `select "category", "queue" from "report" where "ip" = $1 order by "id"`,
      [ip],
    );
    expect(rows).toEqual([
      { category: "other", queue: "text" },
      { category: "wrong_voice", queue: "audio" },
    ]);
  });

  it("sends wrong_text on a line the team overrode to the team", async () => {
    const line = { lineId: "q:1:accept", fileName: `test-override-${randomUUID()}` };
    const file = audioRelPath(line);
    corpusLines.push(line);
    await asSystem.query(
      `insert into "line_override" ("teamId", "file", "lineId", "text") values (team_of_lang('enUS'), $1, $2, 'Mine.')`,
      [file, line.lineId],
    );
    try {
      expect((await POST(post(valid({ category: "wrong_text", lineId: line.lineId })))).status).toBe(200);
      const { rows } = await asSystem.query(`select "queue", "lineId" from "report" where "ip" = $1`, [ip]);
      expect(rows).toEqual([{ queue: "audio", lineId: line.lineId }]);
    } finally {
      corpusLines.length = 0;
      await asSystem.query(`delete from "line_override" where "file" = $1`, [file]);
    }
  });

  it("keeps the context the addon sent", async () => {
    expect((await POST(post(valid({ context: observed })))).status).toBe(200);

    const { rows } = await asSystem.query<{ context: { fields: Record<string, string>; text: string } }>(
      `select "context" from "report" where "ip" = $1`,
      [ip],
    );
    expect(rows[0].context.fields.addon).toBe("SpokenQuests/2.0.4");
    expect(rows[0].context.fields.npc).toBe("9123 Boarton Shadetotem");
    expect(rows[0].context.text).toBe("We'll need to work on your stealth skills, druid.");
  });

  it("files the report without a context that fails its checks", async () => {
    const tampered = observed.replace("druid", "rogue");
    expect((await POST(post(valid({ context: tampered })))).status).toBe(200);

    const { rows } = await asSystem.query<{ context: unknown }>(
      `select "context" from "report" where "ip" = $1`,
      [ip],
    );
    expect(rows.map((row) => row.context)).toEqual([null]);
  });

  it("says who the variants heard in the line were said for, and drops ids of any other line", async () => {
    const line = { lineId: "q:1:accept", fileName: `test-heard-${randomUUID()}` };
    const file = audioRelPath(line);
    const variant = async (of: string, race: string) => {
      const plan = await asSystem.query<{ id: string }>(
        `insert into "infill_plan" ("teamId", "lang", "file", "takeVersion", "sha256", "shown")
         values (team_of_lang('enUS'), 'enUS', $1, 1, 'x', 'Hail.')
         on conflict ("teamId", "lang", "file", "sha256") do update set "shown" = excluded."shown" returning "id"`,
        [of],
      );
      const { rows } = await asSystem.query<{ id: string }>(
        `insert into "infill_variant" ("teamId", "planId", "phrase", "race", "class")
         values (team_of_lang('enUS'), $1, 0, $2, 'warrior') returning "id"::text as "id"`,
        [plan.rows[0].id, race],
      );
      return rows[0].id;
    };
    corpusLines.push(line);
    try {
      const [mine, others] = [await variant(file, "orc"), await variant(`${file}-other`, "troll")];
      const report = { lineId: line.lineId, context: observed };
      for (const variants of [`${mine},${others}`, others, "1; drop table report", undefined]) {
        expect((await POST(post(valid({ ...report, variants })))).status).toBe(200);
      }
      // An addon's context can be missing, and the variants are still worth keeping.
      expect((await POST(post(valid({ lineId: line.lineId, variants: mine })))).status).toBe(200);

      const { rows } = await asSystem.query<{ variants: string | null; saidFor: string | null; addon: string | null }>(
        `select "context"->'heard'->>'variants' as "variants", "context"->'heard'->>'saidFor' as "saidFor",
                "context"->'fields'->>'addon' as "addon" from "report" where "ip" = $1 order by "id"`,
        [ip],
      );
      const none = { variants: null, saidFor: null, addon: "SpokenQuests/2.0.4" };
      expect(rows).toEqual([
        { variants: mine, saidFor: "orc warrior", addon: "SpokenQuests/2.0.4" },
        none,
        none,
        none,
        { variants: mine, saidFor: "orc warrior", addon: null },
      ]);
    } finally {
      corpusLines.length = 0;
      await asSystem.query(`delete from "infill_plan" where "file" like $1`, [`${file}%`]);
    }
  });

  it("contributes the text of a missing line", async () => {
    await POST(post(valid({ category: "missing", body: "Nothing played.", context: observed })));

    const { rows } = await asSystem.query<{ key: string; text: string; body: string }>(
      `select "key", "text", "body" from "contribution" where "ip" = $1`,
      [ip],
    );
    expect(rows).toEqual([
      { key: "76156:progress", text: "We'll need to work on your stealth skills, druid.", body: "Nothing played." },
    ]);
  });

  it("contributes a split translation's text once for each player gender that reported it", async () => {
    const questId = 2_000_000_000 - Math.floor(Math.random() * 1_000_000);
    const lineIds = ["m", "f"].map((side) => `q:${questId}:accept:${side}`);
    await asSystem.query(
      `insert into "quest_line"
         ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "playerGender", "fileName", "text", "originalText", "localeText")
       select id, 0, 'deDE', 1, true, 'extracted', 'accept', $2, right(id, 1), id, $3, 'Hail.', $3 from unnest($1::text[]) as id`,
      [lineIds, questId, "Seid gegrüßt, $gHeld:Heldin;."],
    );
    try {
      for (const readerSex of [2, 3]) {
        const body = `!SPOKEN1 quests\naddon=SpokenQuests/2.1.0\nbuild=1.60.1/69913\nlocale=deDE\nreaderSex=${readerSex}\nquest=${questId}\nevent=accept\ntitle=Test\ntext<<\nWillkommen.\n>>\n`;
        await POST(post(valid({ category: "missing", body: "Nothing played.", context: `${body}sum=${checksum(body)}\n` })));
      }
      const { rows } = await asSystem.query(
        `select "meta"->>'readerSex' as "sex", "count" from "contribution" where "ip" = $1 order by 1`,
        [ip],
      );
      expect(rows).toEqual([{ sex: "2", count: 1 }, { sex: "3", count: 1 }]);
    } finally {
      await asSystem.query(`delete from "quest_line" where "lineId" = any($1::text[])`, [lineIds]);
    }
  });

  it("contributes nothing for any other complaint", async () => {
    await POST(post(valid({ category: "pronunciation", context: observed })));

    const { rows } = await asSystem.query(`select 1 from "contribution" where "ip" = $1`, [ip]);
    expect(rows).toHaveLength(0);
  });
});
