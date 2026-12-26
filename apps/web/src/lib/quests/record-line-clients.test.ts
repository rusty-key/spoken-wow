/**
 * Which clients a line was sent from, against a real Postgres.
 *
 * Needs DATABASE_URL and migrations applied:
 *   deploy/web/bin/migrate.sh "$PWD/apps/web"
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Submission } from "@/lib/contributions/contributions";
import { intakeStates } from "@/lib/contributions/intake";
import { closeDb, db } from "@/lib/db";
import { corpusAround } from "@/lib/quests/catalogue";
import { matchingLines } from "@/lib/search";

let questId: number;
let lineId: string;
let npcId: number;

beforeEach(() => {
  questId = 1_900_000_000 + Math.floor(Math.random() * 90_000_000);
  npcId = questId;
  lineId = `g:test-${questId}`;
});

afterEach(async () => {
  await db().query(`delete from "line_client" where "subject" = any($1)`, [[`q:${questId}`, lineId]]);
  await db().query(`delete from "quest_line_speaker" where "lineId" = any($1)`, [[`q:${questId}:accept`, `${lineId}:f`]]);
  await db().query(`delete from "quest_line" where "lineId" = any($1)`, [[`q:${questId}:accept`, `${lineId}:f`]]);
});

afterAll(async () => {
  await closeDb();
});

function sent(build: string, meta: Record<string, string>, text = "Hail."): Submission {
  return { source: "quests", key: "test", locale: "enUS", build, text, meta, raw: "raw", dedup: "test" };
}

const quest = (build: string, text?: string) => sent(build, { quest: String(questId), event: "accept" }, text);

async function line(id: string, source: string, quest: number | null) {
  await db().query(
    `insert into "quest_line"
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText")
     values ($1, 0, 'enUS', 1, true, 'contributed', $2, $3, $1, 'Hail.', 'Hail.')`,
    [id, source, quest],
  );
}

async function clientsOf(subject: string) {
  const { rows } = await db().query<{ version: string; seeded: boolean }>(
    `select "version", "seeded" from "line_client" where "subject" = $1 order by "version"`,
    [subject],
  );
  return rows;
}

describe("the clients a line was sent from", () => {
  it("keeps every client that sent a quest the corpus already has", async () => {
    await line(`q:${questId}:accept`, "accept", questId);
    const [state] = await intakeStates("classic", [quest("2.5.6/70577")]);
    expect(state.kind).toBe("known");
    await intakeStates("classic", [quest("1.60.1/70938"), quest("1.60.1/71037", "Other words.")]);
    expect(await clientsOf(`q:${questId}`)).toEqual([
      { version: "1.60.1", seeded: false },
      { version: "2.5.6", seeded: false },
    ]);
  });

  it("keeps the client of a quest the corpus lacks", async () => {
    await intakeStates("classic", [quest("1.60.1/70938")]);
    expect(await clientsOf(`q:${questId}`)).toEqual([{ version: "1.60.1", seeded: false }]);
  });

  it("files a greeting under the line the corpus knows it as, whichever player gender heard it", async () => {
    await line(`${lineId}:f`, "gossip", null);
    await db().query(
      `insert into "quest_line_speaker" ("lineId", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "voice")
       select $1, 'enUS', coalesce(max("ord"), 0) + 1, 'creature', $2, 'Tester', 'human', 'male', 'human-male-standard'
         from "quest_line_speaker" where "lang" = 'enUS'`,
      [`${lineId}:f`, npcId],
    );
    await intakeStates("classic", [sent("1.60.1/70938", { npc: `${npcId} Tester`, kind: "creature" })]);
    expect(await clientsOf(lineId)).toEqual([{ version: "1.60.1", seeded: false }]);
  });

  it("takes a player's word over the Wowhead import's", async () => {
    await db().query(
      `insert into "line_client" ("subject", "version", "seeded") values ($1, '1.15.9', true), ($1, '1.60.1', true)`,
      [`q:${questId}`],
    );
    await intakeStates("classic", [quest("1.60.1/70938")]);
    expect(await clientsOf(`q:${questId}`)).toEqual([
      { version: "1.15.9", seeded: true },
      { version: "1.60.1", seeded: false },
    ]);
  });

  it("does not take a TBC quest as Forever's because the Wowhead import has it", async () => {
    await intakeStates("classic", [
      quest("2.5.6/70577"),
      sent("1.60.1/70235", { quest: String(questId), event: "accept", from: "wowhead" }),
    ]);
    expect(await clientsOf(`q:${questId}`)).toEqual([{ version: "2.5.6", seeded: false }]);
  });

  it("records nothing for a build no client reports, or for Retail", async () => {
    await intakeStates("classic", [quest("?/?"), quest(""), quest("9.x-made-up/1")]);
    await intakeStates("retail", [quest("12.0.7/65432")]);
    expect(await clientsOf(`q:${questId}`)).toEqual([]);
  });

  it("brings a quest TBC sent first into view once a Forever player sends the same words", async () => {
    await line(`q:${questId}:accept`, "accept", questId);
    await db().query(
      `insert into "quest_line_speaker" ("lineId", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "voice")
       select $1, 'enUS', coalesce(max("ord"), 0) + 1, 'creature', $2, 'Tester', 'human', 'male', 'human-male-standard'
         from "quest_line_speaker" where "lang" = 'enUS'`,
      [`q:${questId}:accept`, npcId],
    );
    const shown = async () => matchingLines(await corpusAround("enUS", { questId }, "classic"), new Set()).length;
    await intakeStates("classic", [quest("2.5.6/70577")]);
    expect(await shown()).toBe(0);
    await intakeStates("classic", [quest("1.60.1/70938")]);
    expect(await shown()).toBe(1);
  });
});
