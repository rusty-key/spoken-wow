/**
 * correction.ts, against a real Postgres.
 *
 * Needs DATABASE_URL and migrations applied. The quest lines are made by the test itself, under
 * a quest id far past any real one, and torn down after with everything accepting wrote.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { closeDb, db } from "@/lib/db";
import { playerGenderSides } from "@/lib/player-words";
import { asSystem } from "@/lib/teams/testing";
import { saveBookText } from "@/lib/readables/text";
import { restoreQuestText, saveQuestText } from "@/lib/quests/text";

import { contributionById, createContribution } from "./store";

import { resolveContribution } from "./accept";
import { correctionRowsFor } from "./correction-rows";
import { acceptCorrection, editCorrectionText } from "./correction";
import { correctionNote } from "./notes";
import { lineStates } from "./known";

const ACCEPTER = "test-contributions-correction";
const quest = 2_000_000_000 - Math.floor(Math.random() * 1_000_000);
const lineId = `q:${quest}:accept`;
const file = `quests/${quest}-accept.mp3`;
const ip = `test-${Math.random().toString(36).slice(2, 10)}`;
// A plain line the site wrote, a moment already split by player gender, and an extracted plain line.
const contributedQuest = quest - 1;
const splitQuest = quest - 2;
const extractedQuest = quest - 3;
// A plain line a correction splits by gender, edited after the corrections tab loaded it.
const genderedQuest = quest - 4;
// A deDE moment split by player gender whose sides differ: only :m names the reader.
const twoSidedQuest = quest - 5;
// A deDE line whose accepted correction somebody tries to take back.
const undoneQuest = quest - 6;
// A deDE moment split by player gender, corrected by players of each gender.
const readerQuest = quest - 7;
const editedQuest = quest - 8;
const editedSplitQuests = [quest - 9, quest - 10];
const quests = [
  quest, contributedQuest, splitQuest, extractedQuest, genderedQuest, twoSidedQuest, undoneQuest, readerQuest,
  editedQuest, ...editedSplitQuests,
];
const moments = quests.map((q) => `q:${q}:accept`);
const linesOf = (q: number) => [`q:${q}:accept`, `q:${q}:accept:m`, `q:${q}:accept:f`];

async function importSpanish(questId: number, text: string, narration = text) {
  await asSystem.query(
    `insert into "quest_line"
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName",
        "text", "originalText", "localeText")
     values ($1, 0, 'esES', 1, true, 'extracted', 'accept', $2, $3, $5, 'Hello.', $4)`,
    [`q:${questId}:accept`, questId, `${questId}-accept`, text, narration],
  );
}

/** `readerSex` is UnitSex("player"): 2 male, 3 female, absent from an older addon. */
async function contribution(locale: string, text: string, event = "accept", questId = quest, readerSex?: "2" | "3"): Promise<number> {
  const { rows } = await asSystem.query<{ id: number }>(
    `insert into "contribution" ("source", "key", "locale", "raw", "dedup", "text", "ip", "meta")
     values ('quests', $1, $2, 'raw', $3, $4, $5, $6::jsonb) returning "id"`,
    [
      `${questId}:${event}`,
      locale,
      `${ip}-${Math.random().toString(36).slice(2, 10)}`,
      text,
      ip,
      JSON.stringify({ quest: String(questId), event, title: "Test", ...(readerSex ? { readerSex } : {}) }),
    ],
  );
  return rows[0].id;
}

beforeAll(async () => {
  await asSystem.query(
    `insert into "user" ("id", "name", "email", "emailVerified")
     values ($1, 'Test Accepter', $2, false)
     on conflict ("id") do nothing`,
    [ACCEPTER, `${ACCEPTER}@example.invalid`],
  );
  await asSystem.query(
    `insert into "quest_line"
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "fileName",
        "text", "originalText", "localeText")
     values ($1, 0, 'enUS', 1, true, 'extracted', 'accept', $2, 'Hello, adventurer.', 'Hello, $n.', null),
            ($1, 0, 'deDE', 1, true, 'extracted', 'accept', $2, 'Hallo, $N.', 'Hello, $n.', 'Hallo, $N.')`,
    [lineId, `${quest}-accept`],
  );
  await asSystem.query(
    `insert into "quest_line"
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "fileName",
        "text", "originalText", "localeText")
     values ($1, 0, 'enUS', 1, true, 'contributed', 'accept', $2, 'Well met, lass.', 'Well met, lass.', null),
            ($3, 0, 'enUS', 1, true, 'extracted', 'accept', $4, 'Well met, lass.', 'Well met, lass.', null),
            ($5, 0, 'enUS', 1, true, 'extracted', 'accept', $6, 'Hail, brother.$B$BGo now.', 'Hail, brother.$B$BGo now.', null)`,
    [moments[1], `${contributedQuest}-accept`, moments[3], `${extractedQuest}-accept`, moments[4], `${genderedQuest}-accept`],
  );
  await asSystem.query(
    `insert into "quest_line"
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "playerGender", "fileName",
        "text", "originalText", "localeText")
     values ($1 || ':m', 0, 'enUS', 1, true, 'extracted', 'accept', 'm', 'm-' || $2, 'Hail, lad.', 'Hail, $glad:lass;.', null),
            ($1 || ':f', 0, 'enUS', 1, true, 'extracted', 'accept', 'f', 'f-' || $2, 'Hail, lass.', 'Hail, $glad:lass;.', null)`,
    [moments[2], `${splitQuest}-accept`],
  );
  await asSystem.query(
    `insert into "quest_line"
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "playerGender", "fileName",
        "text", "originalText", "localeText")
     values ($1 || ':m', 0, 'enUS', 1, true, 'extracted', 'accept', 'm', 'm-' || $2, 'Welcome, hero.', 'Welcome, $ghero:heroine;.', null),
            ($1 || ':f', 0, 'enUS', 1, true, 'extracted', 'accept', 'f', 'f-' || $2, 'Welcome, heroine.', 'Welcome, $ghero:heroine;.', null),
            ($1 || ':m', 0, 'deDE', 1, true, 'extracted', 'accept', 'm', 'm-' || $2, 'Seid willkommen, $gHeld:Heldin;, $N.', 'Welcome, $ghero:heroine;.', null),
            ($1 || ':f', 0, 'deDE', 1, true, 'extracted', 'accept', 'f', 'f-' || $2, 'Seid willkommen, $gHeld:Heldin;.', 'Welcome, $ghero:heroine;.', null)`,
    [`q:${twoSidedQuest}:accept`, `${twoSidedQuest}-accept`],
  );
  await asSystem.query(
    `insert into "quest_line"
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "fileName",
        "text", "originalText", "localeText")
     values ($1, 0, 'enUS', 1, true, 'extracted', 'accept', $2, 'Farewell.', 'Farewell.', null),
            ($1, 0, 'deDE', 1, true, 'extracted', 'accept', $2, 'Lebt wohl.', 'Farewell.', 'Lebt wohl.')`,
    [`q:${undoneQuest}:accept`, `${undoneQuest}-accept`],
  );
  await asSystem.query(
    `insert into "quest_line"
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "playerGender", "fileName",
        "text", "originalText", "localeText")
     select $1 || ':' || g, 0, 'deDE', 1, true, 'extracted', 'accept', g, g || '-' || $2,
            'Seid gegrüßt, $gHeld:Heldin;.', 'Hail, $ghero:heroine;.', 'Seid gegrüßt, $gHeld:Heldin;.'
       from unnest(array['m', 'f']) as g`,
    [`q:${readerQuest}:accept`, `${readerQuest}-accept`],
  );
  // Every quest row carries its quest id, which is what known.ts finds a moment's lines by.
  await asSystem.query(
    `update "quest_line" set "questId" = split_part("lineId", ':', 2)::int where "lineId" = any($1::text[])`,
    [quests.flatMap(linesOf)],
  );
  await asSystem.query(
    `insert into "quest_line_speaker"
       ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "flavor", "voice")
     select $1, 0, 'enUS', greatest(coalesce(max("ord") + 1, 0), 1000000), 'creature', 2104, 'Test Speaker',
            'dwarf', 'male', null, 'dwarf-male'
       from "quest_line_speaker" where "lang" = 'enUS'`,
    [moments[1]],
  );
});

afterAll(async () => {
  await asSystem.query(
    `delete from "activity" where "lineId" = $1
        or ("kind" in ('contribution.resolved', 'contribution.edited')
            and "subject" in (select "id"::text from "contribution" where "ip" = $2))`,
    [lineId, ip],
  );
  const lines = quests.flatMap(linesOf);
  await asSystem.query(`delete from "activity" where "lineId" = any($1::text[])`, [lines]);
  await asSystem.query(`delete from "activity" where "kind" = 'override.set' and "subject" like any($1::text[])`, [
    quests.map((q) => `%${q}-accept.mp3`),
  ]);
  await asSystem.query(`delete from "quest_line_speaker" where "lineId" = any($1::text[])`, [lines]);
  await asSystem.query(`delete from "contribution" where "ip" = $1`, [ip]);
  await asSystem.query(`delete from "line_override" where "lineId" = any($1::text[])`, [lines]);
  await asSystem.query(`delete from "quest_line" where "lineId" = any($1::text[])`, [lines]);
  await asSystem.query(`delete from "user" where "id" = $1`, [ACCEPTER]);
  await closeDb();
});

describe("corrections after an Explorer edit", () => {
  it("exposes the game text and the Explorer rewrite separately", async () => {
    const printed = "$No dice nada más.";
    const current = "Ya no tiene nada que decir.";
    const sent = "Thorieno dice nada más.";
    const extracted = "$No dice nada más. <sigh>";
    await importSpanish(editedQuest, printed, extracted);
    const moment = `q:${editedQuest}:accept`;
    const id = await contribution("esES", sent, "accept", editedQuest);
    const row = (await contributionById("classic", id))!;
    const review = {
      listed: [row],
      source: "quests",
      client: "all",
      stage: [],
      minSent: undefined,
      q: "",
      searchIn: "text",
      pageHref: () => "",
    } satisfies Omit<Parameters<typeof correctionRowsFor>[1], "states">;
    const [beforeEdit] = await correctionRowsFor("classic", { ...review, states: await lineStates("classic", [row]) });
    expect(beforeEdit.wordings[0]).toMatchObject({ before: printed, narration: extracted });
    expect(beforeEdit.wordings[0].rewritten).toBeFalsy();

    await saveQuestText({ lineId: moment, variant: 0, lang: "esES", text: current, editedBy: ACCEPTER });
    const states = await lineStates("classic", [row]);
    for (const q of ["", printed, current]) {
      const rows = await correctionRowsFor("classic", { ...review, states, q });
      expect(rows).toMatchObject([{
        id,
        wordings: [{ lineId: moment, variant: 0, before: printed, narration: current, rewritten: true }],
        after: sent,
      }]);
    }
    expect(await lineStates("classic", [{ ...row, text: printed }])).toEqual([{ kind: "known", lineId: moment, variant: 0 }]);
  });

  it.each([
    ["Saludos, hermano. Ve al puerto.", editedSplitQuests[0]],
    ["Saludos, hermano. Ve ahora al bosque.", editedSplitQuests[1]],
  ])("keeps the Explorer edit and the game wording when splitting %s", async (printed, questId) => {
    const moment = `q:${questId}:accept`;
    const current = "Saludos, hermano. Ve al bosque.";
    const sent = "Saludos, hermana. Ve al bosque.";
    await importSpanish(questId, printed);
    const id = await contribution("esES", sent, "accept", questId, "3");
    await saveQuestText({ lineId: moment, variant: 0, lang: "esES", text: current, editedBy: ACCEPTER });

    expect(await acceptCorrection("classic", id, ACCEPTER, undefined, undefined, "f")).toMatchObject({ ok: true });
    const { rows } = await asSystem.query<{ playerGender: "m" | "f"; text: string }>(
      `select "playerGender", "text" from "quest_line"
        where "lineId" = any($1::text[]) and "lang" = 'esES' and "isCurrent"`,
      [linesOf(questId)],
    );
    expect(Object.fromEntries(rows.map(({ playerGender, text }) => [
      playerGender, playerGenderSides(text)[playerGender === "f" ? 1 : 0],
    ]))).toEqual({ m: current, f: sent });
    const meta = { quest: String(questId), event: "accept" };
    expect(await lineStates("classic", [
      { source: "quests", locale: "esES", text: printed, meta: { ...meta, readerSex: "2" } },
      { source: "quests", locale: "esES", text: sent, meta: { ...meta, readerSex: "3" } },
    ])).toEqual([
      { kind: "known", lineId: `${moment}:m`, variant: 0 },
      { kind: "known", lineId: `${moment}:f`, variant: 0 },
    ]);
  });
});

describe("acceptCorrection", () => {
  it("writes an English correction as a new version of the original and accepts it", async () => {
    const id = await contribution("enUS", "Greetings, $N.");
    const outcome = await acceptCorrection("classic", id, ACCEPTER);
    expect(outcome.ok && outcome.contribution.status).toBe("accepted");

    const { rows } = await asSystem.query(
      `select "text", "origin", "note", "originalText" from "quest_line"
        where "lineId" = $1 and "lang" = 'enUS' and "isCurrent"`,
      [lineId],
    );
    expect(rows[0]).toMatchObject({ text: "Greetings, $N.", origin: "edited", note: correctionNote(id) });

    const { rows: overrides } = await asSystem.query(`select 1 from "line_override" where "file" = $1`, [file]);
    expect(overrides).toEqual([]);

    const { rows: logged } = await asSystem.query(
      `select "detail" from "activity" where "kind" = 'text.edited' and "lineId" = $1`,
      [lineId],
    );
    expect(logged[0].detail.contribution).toBe(id);

    // The printed text is untouched, so the row is still a correction.
    const [state] = await lineStates("classic", [{ source: "quests", locale: "enUS", text: "Greetings, $N.", meta: { quest: String(quest), event: "accept" } }]);
    expect(state.kind).toBe("changed");
  });

  it("writes a translation's correction as a new version, noted as one", async () => {
    const id = await contribution("deDE", "Guten Tag, $N.");
    const outcome = await acceptCorrection("classic", id, ACCEPTER);
    expect(outcome.ok && outcome.contribution.status).toBe("accepted");

    const { rows } = await asSystem.query(
      `select "version", "text", "localeText", "note" from "quest_line"
        where "lineId" = $1 and "lang" = 'deDE' and "isCurrent"`,
      [lineId],
    );
    expect(rows).toEqual([{ version: 2, text: "Guten Tag, $N.", localeText: "Guten Tag, $N.", note: correctionNote(id) }]);

    const [state] = await lineStates("classic", [{ source: "quests", locale: "deDE", text: "Guten Tag, $N.", meta: { quest: String(quest), event: "accept" } }]);
    expect(state).toEqual({ kind: "known", lineId, variant: 0 });
  });

  it("takes the client's text for a line an editor had already given the same words", async () => {
    const stale = `"lineId" = $1 and "lang" = 'deDE' and "isCurrent"`;
    await asSystem.query(`update "quest_line" set "localeText" = 'Hallo, $N.' where ${stale}`, [lineId]);
    const id = await contribution("deDE", "Guten Tag, $N.");
    expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({ ok: true });

    const { rows } = await asSystem.query(`select "text", "localeText" from "quest_line" where ${stale}`, [lineId]);
    expect(rows).toEqual([{ text: "Guten Tag, $N.", localeText: "Guten Tag, $N." }]);
  });

  it("accepts a translation's correction whose text was written before its status was", async () => {
    const id = await contribution("deDE", "Guten Tag, $N.");
    const other = await contribution("deDE", "Guten Tag, $N.");
    const { rows: before } = await asSystem.query<{ note: string }>(
      `update "quest_line" l set "note" = $2 from "quest_line" o
        where l."id" = o."id" and l."lineId" = $1 and l."lang" = 'deDE' and l."isCurrent" returning o."note"`,
      [lineId, correctionNote(id)],
    );
    try {
      expect(await acceptCorrection("classic", other, ACCEPTER)).toMatchObject({ ok: false, reason: "not-a-correction" });
      expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({ ok: true, contribution: { status: "accepted" } });
    } finally {
      await asSystem.query(`update "quest_line" set "note" = $2 where "lineId" = $1 and "lang" = 'deDE' and "isCurrent"`, [lineId, before[0].note]);
    }
  });

  it("refuses a translation's correction that lost a token, the client's one reader's word", async () => {
    const id = await contribution("deDE", "Seid gegrüßt, Krieger.");
    const outcome = await acceptCorrection("classic", id, ACCEPTER);
    expect(outcome).toMatchObject({ ok: false, reason: "malformed", message: expect.stringContaining("$N") });

    const { rows } = await asSystem.query(
      `select "text" from "quest_line" where "lineId" = $1 and "lang" = 'deDE' and "isCurrent"`,
      [lineId],
    );
    expect(rows).toEqual([{ text: "Guten Tag, $N." }]);
  });

  it("refuses a correction that keeps the game's tokens but drops one the stored line has", async () => {
    const current = `"lineId" = $1 and "lang" = 'deDE' and "isCurrent"`;
    await asSystem.query(`update "quest_line" set "text" = 'Guten Tag, $N, $C.' where ${current}`, [lineId]);
    try {
      // As many tokens as the game's print ("Hallo, $N."), one fewer than the text it would replace.
      const id = await contribution("deDE", "Hallo du, $N.");
      expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({
        ok: false,
        reason: "malformed",
        message: expect.stringContaining("$C"),
      });
    } finally {
      await asSystem.query(`update "quest_line" set "text" = 'Guten Tag, $N.' where ${current}`, [lineId]);
    }
  });

  it("takes a correction without a token the moderator says the stored line has wrongly, and no other", async () => {
    const current = `"lineId" = $1 and "lang" = 'deDE' and "isCurrent"`;
    // As esMX q:197:progress, whose $n stands where the game prints the raptor's name.
    await asSystem.query(`update "quest_line" set "text" = 'Wie läuft die Jagd auf $n?' where ${current}`, [lineId]);
    try {
      const id = await contribution("deDE", "Wie läuft die Jagd auf Tethis?");
      const refused = await acceptCorrection("classic", id, ACCEPTER);
      expect(refused).toMatchObject({ ok: false, reason: "malformed", dropped: ["$N"] });
      expect(await acceptCorrection("classic", id, ACCEPTER, undefined, undefined, undefined, ["$C"])).toMatchObject({
        ok: false,
        dropped: ["$N"],
      });

      // Confirming one token does not cover another the line gained since.
      await asSystem.query(`update "quest_line" set "text" = 'Wie läuft die Jagd auf $n, $C?' where ${current}`, [lineId]);
      expect(await acceptCorrection("classic", id, ACCEPTER, undefined, undefined, undefined, ["$N"])).toMatchObject({
        ok: false,
        dropped: ["$N", "$C"],
      });
      await asSystem.query(`update "quest_line" set "text" = 'Wie läuft die Jagd auf $n?' where ${current}`, [lineId]);

      expect(await acceptCorrection("classic", id, ACCEPTER, undefined, undefined, undefined, ["$N"])).toMatchObject({ ok: true });
      const { rows } = await asSystem.query(`select "text" from "quest_line" where ${current}`, [lineId]);
      expect(rows).toEqual([{ text: "Wie läuft die Jagd auf Tethis?" }]);

      const { rows: logged } = await asSystem.query(
        `select "detail" from "activity" where "kind" = 'contribution.resolved' and "subject" = $1`,
        [String(id)],
      );
      expect(logged[0].detail.dropped).toEqual(["$N"]);
    } finally {
      await asSystem.query(`update "quest_line" set "text" = 'Guten Tag, $N.' where ${current}`, [lineId]);
    }
  });

  it("refuses a $g correction that would drop a token from the side it was not compared with", async () => {
    // Closest to the :f wording, which has no $N; the save would also rewrite :m, which has one.
    const id = await contribution("deDE", "Willkommen, $gHeld:Heldin;.", "accept", twoSidedQuest);
    expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({
      ok: false,
      reason: "malformed",
      message: expect.stringContaining("$N"),
    });

    const { rows } = await asSystem.query(
      `select "lineId", "version" from "quest_line"
        where "lineId" like $1 and "lang" = 'deDE' and "isCurrent" order by "lineId"`,
      [`q:${twoSidedQuest}:accept:%`],
    );
    expect(rows).toEqual([
      { lineId: `q:${twoSidedQuest}:accept:f`, version: 1 },
      { lineId: `q:${twoSidedQuest}:accept:m`, version: 1 },
    ]);
  });

  it("accepts a correction without $g to one side, whose own branch no reader takes the other way", async () => {
    const id = await contribution("deDE", "Sei willkommen, Heldin.", "accept", twoSidedQuest, "3");
    expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({ ok: true });

    const { rows } = await asSystem.query(
      `select "lineId", "text" from "quest_line"
        where "lineId" like $1 and "lang" = 'deDE' and "isCurrent" order by "lineId"`,
      [`q:${twoSidedQuest}:accept:%`],
    );
    expect(rows).toEqual([
      { lineId: `q:${twoSidedQuest}:accept:f`, text: "Sei willkommen, Heldin." },
      { lineId: `q:${twoSidedQuest}:accept:m`, text: "Seid willkommen, $gHeld:Heldin;, $N." },
    ]);
  });

  it("accepts a $g correction that keeps each side's tokens for the readers of that side", async () => {
    // :m's female side has a $N no female reader hears, since they read :f.
    const id = await contribution("deDE", "Willkommen, $gHeld, $N:Heldin;.", "accept", twoSidedQuest);
    expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({ ok: true });
  });

  describe("to a translation's split moment", () => {
    const before = "Seid gegrüßt, $gHeld:Heldin;.";

    async function sides(): Promise<Record<string, string>> {
      const { rows } = await asSystem.query<{ playerGender: string; text: string }>(
        `select "playerGender", "text" from "quest_line"
          where "lineId" = any($1::text[]) and "lang" = 'deDE' and "isCurrent"`,
        [linesOf(readerQuest)],
      );
      return Object.fromEntries(rows.map((row) => [row.playerGender, row.text]));
    }

    beforeEach(async () => {
      await asSystem.query(`delete from "quest_line" where "lineId" = any($1::text[]) and "version" > 1`, [linesOf(readerQuest)]);
      await asSystem.query(`update "quest_line" set "isCurrent" = true where "lineId" = any($1::text[])`, [linesOf(readerQuest)]);
    });

    it("writes a male reader's text to the male side", async () => {
      const id = await contribution("deDE", "Willkommen, Held.", "accept", readerQuest, "2");
      expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({ ok: true });
      expect(await sides()).toEqual({ m: "Willkommen, Held.", f: before });
    });

    it("writes a female reader's text to the female side", async () => {
      const id = await contribution("deDE", "Willkommen, Heldin.", "accept", readerQuest, "3");
      expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({ ok: true });
      expect(await sides()).toEqual({ m: before, f: "Willkommen, Heldin." });
    });

    it("refuses a text whose reader is unknown until a side is picked", async () => {
      const id = await contribution("deDE", "Willkommen, Held.", "accept", readerQuest);
      expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({ ok: false, reason: "malformed" });
      expect(await sides()).toEqual({ m: before, f: before });

      const pick = { lineId: `q:${readerQuest}:accept:m`, variant: 0 };
      expect(await acceptCorrection("classic", id, ACCEPTER, pick)).toMatchObject({ ok: true });
      expect(await sides()).toEqual({ m: "Willkommen, Held.", f: before });
    });

    it("writes a $g text to both sides, whoever read it", async () => {
      const text = "Willkommen, $gHeld:Heldin;.";
      const id = await contribution("deDE", text, "accept", readerQuest);
      expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({ ok: true });
      expect(await sides()).toEqual({ m: text, f: text });
    });
  });

  it("splits a plain line the site wrote when the correction branches on $g", async () => {
    const id = await contribution("enUS", "Well met, $glad:lass;.", "accept", contributedQuest);
    const outcome = await acceptCorrection("classic", id, ACCEPTER);
    expect(outcome.ok && outcome.contribution.status).toBe("accepted");

    const { rows } = await asSystem.query(
      `select "lineId", "playerGender", "fileName", "text", "originalText", "origin", "generatable"
         from "quest_line" where "lineId" = any($1::text[]) and "lang" = 'enUS' and "isCurrent" order by "lineId"`,
      [linesOf(contributedQuest)],
    );
    const shared = { originalText: "Well met, $glad:lass;.", origin: "contributed", generatable: true };
    expect(rows).toEqual([
      { lineId: `${moments[1]}:f`, playerGender: "f", fileName: `f-${contributedQuest}-accept`, text: "Well met, lass.", ...shared },
      { lineId: `${moments[1]}:m`, playerGender: "m", fileName: `m-${contributedQuest}-accept`, text: "Well met, lad.", ...shared },
    ]);

    // The export joins speakers by line id, so each side carries its own.
    const { rows: speakers } = await asSystem.query(
      `select "lineId", "npcId", "contributionId" from "quest_line_speaker" where "lineId" = any($1::text[]) order by "lineId"`,
      [linesOf(contributedQuest)],
    );
    expect(speakers).toEqual([
      { lineId: moments[1], npcId: 2104, contributionId: null },
      { lineId: `${moments[1]}:f`, npcId: 2104, contributionId: null },
      { lineId: `${moments[1]}:m`, npcId: 2104, contributionId: null },
    ]);

    const [state] = await lineStates("classic", [
      { source: "quests", locale: "enUS", text: "Well met, $glad:lass;.", meta: { quest: String(contributedQuest), event: "accept" } },
    ]);
    expect(state.kind).toBe("known");
  });

  it("writes each side of a split moment in its reader's words", async () => {
    const id = await contribution("enUS", "Hail and well met, $glad:lass;.", "accept", splitQuest);
    const outcome = await acceptCorrection("classic", id, ACCEPTER);
    expect(outcome.ok && outcome.contribution.status).toBe("accepted");

    const { rows } = await asSystem.query(
      `select "lineId", "text" from "quest_line"
        where "lineId" = any($1::text[]) and "lang" = 'enUS' and "isCurrent" order by "lineId"`,
      [linesOf(splitQuest)],
    );
    expect(rows).toEqual([
      { lineId: `${moments[2]}:f`, text: "Hail and well met, lass." },
      { lineId: `${moments[2]}:m`, text: "Hail and well met, lad." },
    ]);
  });

  it("refuses a correction without $g for a split moment, which is one reader's words", async () => {
    const id = await contribution("enUS", "Hail and well met, lad.", "accept", splitQuest);
    const outcome = await acceptCorrection("classic", id, ACCEPTER);
    expect(!outcome.ok && outcome.reason).toBe("malformed");
  });

  it("splits an extracted line too, the site being the corpus", async () => {
    const id = await contribution("enUS", "Well met, $glad:lass;.", "accept", extractedQuest);
    const outcome = await acceptCorrection("classic", id, ACCEPTER);
    expect(outcome.ok && outcome.contribution.status).toBe("accepted");
    const { rows } = await asSystem.query(
      `select "lineId" from "quest_line" where "lineId" = any($1::text[]) and "isCurrent" order by "lineId"`,
      [linesOf(extractedQuest)],
    );
    expect(rows).toEqual([{ lineId: `${moments[3]}:f` }, { lineId: `${moments[3]}:m` }]);
  });

  it("splits a plain line by gender from the line as it now stands, the player's text on their side", async () => {
    const id = await contribution("enUS", "Hail, sister.\n\nGo now.", "accept", genderedQuest);
    const outcome = await acceptCorrection("classic", id, ACCEPTER, undefined, undefined, "f");
    expect(outcome.ok && outcome.contribution.status).toBe("accepted");
    // The row keeps what the player's client showed.
    expect(outcome.ok && outcome.contribution.text).toBe("Hail, sister.\n\nGo now.");

    const { rows } = await asSystem.query(
      `select "lineId", "text" from "quest_line"
        where "lineId" = any($1::text[]) and "lang" = 'enUS' and "isCurrent" order by "lineId"`,
      [linesOf(genderedQuest)],
    );
    expect(rows).toEqual([
      { lineId: `${moments[4]}:f`, text: "Hail, sister.\n\nGo now." },
      { lineId: `${moments[4]}:m`, text: "Hail, brother.\n\nGo now." },
    ]);
  });

  it("refuses a split by gender where the line is split already", async () => {
    const id = await contribution("enUS", "Hail, friend.", "accept", splitQuest);
    const outcome = await acceptCorrection("classic", id, ACCEPTER, undefined, undefined, "f");
    expect(!outcome.ok && outcome.reason).toBe("not-a-correction");
  });

  it("refuses a contribution the corpus does not differ from", async () => {
    const id = await contribution("enUS", "Hello, $N.");
    const outcome = await acceptCorrection("classic", id, ACCEPTER);
    expect(outcome.ok).toBe(false);
    expect(!outcome.ok && outcome.reason).toBe("not-a-correction");
    const { rows } = await asSystem.query(`select "status" from "contribution" where "id" = $1`, [id]);
    expect(rows[0].status).toBe("new");
  });

  it("answers not-found for an id that is not there", async () => {
    expect(await acceptCorrection("classic", 999_999_999, ACCEPTER)).toEqual({ ok: false, reason: "not-found" });
  });
});

describe("acceptCorrection: a readables page", () => {
  const base = 900_000_000 + Math.floor(Math.random() * 90_000_000);
  const page = `b:${base}`;
  const english = `Words one ${base}.`;
  const dedups: string[] = [];

  beforeAll(async () => {
    await asSystem.query(
      `insert into "book_page" ("lineId", "pageTextId", "bookId", "pageNumber", "ownerKind", "ownerIds")
       values ($1, $2, $3, 1, 'object', $4)`,
      [page, base, String(base), [base]],
    );
    await asSystem.query(
      `insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text")
       values ($1, 'enUS', 1, true, 'extracted', $2, $3), ($1, 'esES', 1, true, 'extracted', $4, 'Viejo texto.')`,
      [page, `Tome ${base}`, english, `Libro ${base}`],
    );
  });

  afterAll(async () => {
    await asSystem.query(
      `delete from "activity" where "kind" = 'contribution.resolved'
          and "subject" in (select "id"::text from "contribution" where "dedup" = any($1::text[]))`,
      [dedups],
    );
    await asSystem.query(`delete from "contribution" where "dedup" = any($1::text[])`, [dedups]);
    await asSystem.query(`delete from "book_line" where "lineId" = $1`, [page]);
    await asSystem.query(`delete from "book_page" where "lineId" = $1`, [page]);
    await asSystem.query(`delete from "entity_name" where "kind" = 'gameobject' and "entityId" = $1`, [String(base)]);
  });

  async function readablesRow(text: string): Promise<number> {
    const dedup = `correction-test-${Math.random().toString(36).slice(2)}`;
    dedups.push(dedup);
    await createContribution("classic", {
      source: "readables", key: dedup, locale: "esES", build: "1.15.7/61582", text,
      meta: { page: dedup, book: `Libro ${base}`, number: "1" },
      raw: `raw:${dedup}`, dedup, body: null, name: null, email: null, userId: null, ip: null,
    });
    const { rows } = await asSystem.query<{ id: number }>(`select "id" from "contribution" where "dedup" = $1`, [dedup]);
    return rows[0].id;
  }

  async function versions() {
    const { rows } = await asSystem.query(
      `select "version", "text", "origin", "note" from "book_line"
        where "lineId" = $1 and "lang" = 'esES' order by "version"`,
      [page],
    );
    return rows;
  }

  it("accepts a readables correction as the page's new words, and the same words are then known", async () => {
    const id = await readablesRow(english);
    expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({ ok: true });
    expect(await versions()).toEqual([
      { version: 1, text: "Viejo texto.", origin: "extracted", note: null },
      { version: 2, text: english, origin: "edited", note: correctionNote(id) },
    ]);
    const [state] = await lineStates("classic", [{ source: "readables", locale: "esES", text: english, meta: {} }]);
    expect(state).toEqual({ kind: "known", lineId: page, variant: 0 });
  });

  it("changes nothing when accepted a second time with the same text", async () => {
    const id = await readablesRow(english);
    const before = await versions();
    // The corpus already says it, so the second accept is refused and writes no version.
    expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({ ok: false, reason: "not-a-correction" });
    expect(await versions()).toEqual(before);
  });

  it("flips the status alone when the words were written and the flip was not", async () => {
    const text = `Nuevo texto ${base}.`;
    const id = await readablesRow(text);
    await saveBookText({ lineId: page, text, note: correctionNote(id), editedBy: ACCEPTER, lang: "esES" });
    const before = await versions();
    expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({ ok: true, contribution: { status: "accepted" } });
    expect(await versions()).toEqual(before);
  });

  it("refuses a page's correction that lost a token, as a quest translation's is", async () => {
    await saveBookText({ lineId: page, text: `Hola, $N, ${base}.`, note: null, editedBy: ACCEPTER, lang: "esES" });
    const id = await readablesRow(`Hola, Pedro, ${base}.`);
    const before = await versions();
    expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({
      ok: false,
      reason: "malformed",
      message: expect.stringContaining("$N"),
    });
    expect(await versions()).toEqual(before);
  });
});

// Last: it writes the English line the tests above read.
describe("editCorrectionText", () => {
  it("accepts the moderator's edit of the player's text, keeping the paste as sent", async () => {
    const id = await contribution("enUS", "Greetings, $c.");
    expect(await editCorrectionText("classic", id, "Greetings, priest.", ACCEPTER)).toEqual({ ok: true, previous: "Greetings, $c." });
    const outcome = await acceptCorrection("classic", id, ACCEPTER);
    expect(outcome.ok && outcome.contribution.text).toBe("Greetings, priest.");
    expect(outcome.ok && outcome.contribution.raw).toBe("raw");
    const { rows } = await asSystem.query<{ text: string }>(
      `select "text" from "quest_line" where "lineId" = $1 and "lang" = 'enUS' and "isCurrent"`,
      [lineId],
    );
    expect(rows[0].text).toBe("Greetings, priest.");
    expect(await editCorrectionText("classic", id, "Too late.", ACCEPTER)).toEqual({ ok: true, previous: null });
    const after = await asSystem.query<{ text: string }>(`select "text" from "contribution" where "id" = $1`, [id]);
    expect(after.rows[0].text).toBe("Greetings, priest.");
  });

  it("refuses an empty edit and one past a paste's cap", async () => {
    const id = await contribution("enUS", "Greetings, $c.");
    expect(await editCorrectionText("classic", id, "   ", ACCEPTER)).toMatchObject({ ok: false, reason: "malformed" });
    expect(await editCorrectionText("classic", id, "a".repeat(70_000), ACCEPTER)).toMatchObject({ ok: false, reason: "malformed" });
  });
});

describe("taking back an accepted translation correction", () => {
  const undone = `q:${undoneQuest}:accept`;
  const line = { lineId: undone, variant: 0, lang: "deDE" as const };

  async function statusOf(id: number): Promise<string> {
    const { rows } = await asSystem.query<{ status: string }>(`select "status" from "contribution" where "id" = $1`, [id]);
    return rows[0].status;
  }

  /** A correction accepted over the line's first version, which each test starts from. */
  async function accepted(text: string): Promise<number> {
    await restoreQuestText(undone, 0, "deDE", 1, ACCEPTER);
    const id = await contribution("deDE", text, "accept", undoneQuest);
    expect(await acceptCorrection("classic", id, ACCEPTER)).toMatchObject({ ok: true });
    return id;
  }

  it("refuses to reopen it while its text is live", async () => {
    const id = await accepted("Gehabt Euch wohl.");
    expect(await resolveContribution("classic", id, "new", ACCEPTER)).toMatchObject({
      ok: false, reason: "one-way", message: expect.stringContaining("earlier version"),
    });
    expect(await statusOf(id)).toBe("accepted");
  });

  it("refuses to drop it while its text is live, and ignores nothing", async () => {
    const id = await accepted("Auf Wiedersehen.");
    expect(await resolveContribution("classic", id, "rejected", ACCEPTER, undefined, true)).toMatchObject({
      ok: false, reason: "one-way", message: expect.stringContaining("earlier version"),
    });
    expect(await statusOf(id)).toBe("accepted");
  });

  it("refuses still once an edit is on top, which keeps the correction as the client's text", async () => {
    const id = await accepted("Bis bald.");
    await saveQuestText({ ...line, text: "Bis bald, Freund.", editedBy: ACCEPTER });
    expect(await resolveContribution("classic", id, "new", ACCEPTER)).toMatchObject({ ok: false, reason: "one-way" });
  });

  it("refuses still once an edit splits the line by player gender", async () => {
    const id = await accepted("Lebt wohl, Held.");
    await saveQuestText({ ...line, text: "Lebt wohl, $gHeld:Heldin;!", editedBy: ACCEPTER });
    expect(await resolveContribution("classic", id, "new", ACCEPTER)).toMatchObject({ ok: false, reason: "one-way" });
  });

  it("reopens it as a correction once the earlier version is back", async () => {
    const id = await accepted("Macht es gut.");
    await restoreQuestText(undone, 0, "deDE", 1, ACCEPTER);
    expect(await resolveContribution("classic", id, "new", ACCEPTER)).toMatchObject({ ok: true, contribution: { status: "new" } });
    const [state] = await lineStates("classic", [
      { source: "quests", locale: "deDE", text: "Macht es gut.", meta: { quest: String(undoneQuest), event: "accept" } },
    ]);
    expect(state.kind).toBe("changed");
  });
});
