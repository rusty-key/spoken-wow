/**
 * known.ts, against a real Postgres.
 *
 * Needs DATABASE_URL and migrations applied. The quest lines and speakers here are made by the
 * test itself, under a quest id and an NPC id far past any real one, and torn down after.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, db } from "@/lib/db";

import { lineStates, stateOfMoment, tabOf, type LineState } from "./known";

const quest = 2_000_000_000 - Math.floor(Math.random() * 1_000_000);
const npc = quest;
const gossipId = `g:test-known-${quest}`;
const followupId = `f:${quest}:human-male`;

async function line(lineId: string, lang: string, source: string, originalText: string, localeText: string | null) {
  await db().query(
    `insert into "quest_line"
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName",
        "text", "originalText", "localeText")
     values ($1, 0, $2, 1, true, 'extracted', $3,
             case when $1 like 'q:%' then split_part($1, ':', 2)::int end, $1, $4, $4, $5)`,
    [lineId, lang, source, originalText, localeText],
  );
}

beforeAll(async () => {
  await line(`q:${quest}:accept`, "enUS", "accept", "Hello, $n.$B$BTurn right at the tree.", null);
  await line(`q:${quest}:complete:m`, "enUS", "complete", "Thank you, sir.", null);
  await line(`q:${quest}:accept:w1`, "enUS", "accept", "Oh, you are back.", null);
  await line(`q:${quest}:accept`, "deDE", "accept", "Hello, $n.", "Hallo, $N. $B $B Biegt rechts ab.");
  await line(`q:${quest}:complete:m`, "deDE", "complete", "Thank you.", "Danke, Held.");
  await line(`q:${quest}:complete:f`, "deDE", "complete", "Thank you.", "Danke, Heldin.");
  await line(gossipId, "enUS", "gossip", "Well met, traveler.", null);
  await line(followupId, "enUS", "followup", "Off you go, $n.", null);
  for (const [at, lineId] of [gossipId, followupId].entries()) {
    await db().query(
      `insert into "quest_line_speaker"
         ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "voice")
       values ($1, 0, 'enUS', $2, 'creature', $3, 'Tester', 'human', 'male', 'human-male')`,
      [lineId, quest + at, npc],
    );
  }
});

afterAll(async () => {
  await db().query(`delete from "quest_line_speaker" where "lineId" = any($1::text[])`, [[gossipId, followupId]]);
  await db().query(`delete from "quest_line" where "lineId" = any($1::text[])`, [
    [`q:${quest}:accept`, `q:${quest}:complete:m`, `q:${quest}:complete:f`, `q:${quest}:accept:w1`, gossipId, followupId],
  ]);
  await closeDb();
});

function moment(event: string, text: string, locale = "enUS") {
  return { source: "quests" as const, locale, text, meta: { quest: String(quest), event, title: "Test" } };
}

function greeting(id: number, text: string) {
  return { source: "quests" as const, locale: "enUS", text, meta: { npc: `${id} Tester`, kind: "creature" } };
}

function followup(text: string) {
  return {
    source: "quests" as const, locale: "enUS", text,
    meta: { npc: `${npc} Tester`, kind: "creature", quest: String(quest), title: "Test", followup: "accept" },
  };
}

describe("lineStates", () => {
  it("knows a follow-up by its NPC's follow-ups, and a greeting by its greetings", async () => {
    expect(
      await lineStates("classic", [
        followup("Off you go, $N."),
        followup("Well met, traveler."),
        greeting(npc, "Off you go, $N."),
        greeting(npc, "Well met, traveler."),
      ]),
    ).toEqual([
      { kind: "known", lineId: followupId, variant: 0 },
      { kind: "missing" },
      { kind: "missing" },
      { kind: "known", lineId: gossipId, variant: 0 },
    ]);
  });

  it("compares a reader's text with their own side of a split moment", async () => {
    const read = (text: string, readerSex: string) => {
      const row = moment("complete", text, "deDE");
      return { ...row, meta: { ...row.meta, readerSex } };
    };
    const [own, others] = await lineStates("classic", [read("Danke, Held.", "2"), read("Danke, Heldin.", "2")]);
    expect(own).toEqual({ kind: "known", lineId: `q:${quest}:complete:m`, variant: 0 });
    expect(others).toEqual({
      kind: "changed",
      wordings: [{ lineId: `q:${quest}:complete:m`, variant: 0, text: "Danke, Held." }],
      closest: 0,
    });
  });

  it("lists both sides of a split moment when the reader is unknown, and one in English", async () => {
    const [german] = await lineStates("classic", [moment("complete", "Danke, Freund.", "deDE")]);
    expect(german.kind === "changed" && german.wordings.map((line) => line.lineId)).toEqual([
      `q:${quest}:complete:f`,
      `q:${quest}:complete:m`,
    ]);
    const sides = ["f", "m"].map((side) => ({ lineId: `q:${quest}:complete:${side}`, variant: 0, text: "Thanks." }));
    expect(stateOfMoment(sides, "Thank you.", "enUS", null)).toEqual({ kind: "changed", wordings: [sides[0]], closest: 0 });
  });

  it("compares a reader with the only side a moment has", async () => {
    const row = moment("complete", "Thank you, sir.");
    expect(await lineStates("classic", [{ ...row, meta: { ...row.meta, readerSex: "3" } }])).toEqual([
      { kind: "known", lineId: `q:${quest}:complete:m`, variant: 0 },
    ]);
  });

  it("knows a text either side has when its reader is unknown", async () => {
    expect(await lineStates("classic", [moment("complete", "Danke, Heldin.", "deDE")])).toEqual([
      { kind: "known", lineId: `q:${quest}:complete:f`, variant: 0 },
    ]);
  });

  it("knows a quest line the corpus has, written the client's way", async () => {
    expect(await lineStates("classic", [moment("accept", "Hello, $N.\n\nTurn right at the tree.")])).toEqual([{ kind: "known", lineId: `q:${quest}:accept`, variant: 0 }]);
  });

  it("finds a player-gender variant under its moment", async () => {
    expect(await lineStates("classic", [moment("complete", "Thank you, sir.")])).toEqual([{ kind: "known", lineId: `q:${quest}:complete:m`, variant: 0 }]);
  });

  it("gives the corpus text of a moment that reads differently", async () => {
    expect(await lineStates("classic", [moment("accept", "Hello, $N.\n\nTurn left at the tree.")])).toEqual([
      {
        kind: "changed",
        closest: 0,
        wordings: [
          { lineId: `q:${quest}:accept`, variant: 0, text: "Hello, $n.$B$BTurn right at the tree." },
          { lineId: `q:${quest}:accept:w1`, variant: 0, text: "Oh, you are back." },
        ],
      },
    ]);
  });

  it("sets a changed moment against the wording closest to the player's", async () => {
    const [state] = await lineStates("classic", [moment("accept", "Oh, so you are back.")]);
    expect(state.kind === "changed" && state.wordings[state.closest]).toEqual({
      lineId: `q:${quest}:accept:w1`,
      variant: 0,
      text: "Oh, you are back.",
    });
  });

  it("counts a text any wording of the moment says as known", async () => {
    expect(await lineStates("classic", [moment("accept", "Oh, you are back.")])).toEqual([{ kind: "known", lineId: `q:${quest}:accept:w1`, variant: 0 }]);
  });

  it("compares a translation against its own language's text", async () => {
    expect(await lineStates("classic", [moment("accept", "Hallo, $N.\n\nBiegt rechts ab.", "deDE")])).toEqual([{ kind: "known", lineId: `q:${quest}:accept`, variant: 0 }]);
    expect(await lineStates("classic", [moment("accept", "Hello, $N.\n\nTurn right at the tree.", "frFR")])).toEqual([
      { kind: "missing" },
    ]);
  });

  it("calls a moment with an event no quest has missing, whatever the event says", async () => {
    expect(await lineStates("classic", [moment("accept(", "Hello, $N.")])).toEqual([{ kind: "missing" }]);
  });

  it("calls a quest id past the integer ceiling missing", async () => {
    const huge = { source: "quests" as const, locale: "enUS", text: "Hi.", meta: { quest: "99999999999", event: "accept" } };
    expect(await lineStates("classic", [huge])).toEqual([{ kind: "missing" }]);
  });

  it("calls a moment the corpus lacks missing", async () => {
    expect(await lineStates("classic", [moment("progress", "Any luck?")])).toEqual([{ kind: "missing" }]);
  });

  it("knows a greeting only from the NPC that speaks it, and never calls one changed", async () => {
    expect(await lineStates("classic", [greeting(npc, "Well met, traveler."), greeting(npc, "Begone."), greeting(npc + 1, "Well met, traveler.")])).toEqual([
      { kind: "known", lineId: gossipId, variant: 0 },
      { kind: "missing" },
      { kind: "missing" },
    ]);
  });

  it("calls a greeting missing from an NPC drawn as the sex its voice is not, until it is split", async () => {
    const woman = { ...greeting(npc, "Well met, traveler."), meta: { ...greeting(npc, "").meta, sex: "3" } };
    const man = { ...woman, meta: { ...woman.meta, sex: "2" } };
    await db().query(
      `insert into "npc" ("npcKind", "npcId", "race", "gender", "flavor", "provenance")
       values ('creature', $1, 'human', 'male', 'official', 'corpus')`,
      [npc],
    );
    try {
      expect(await lineStates("classic", [woman, man])).toEqual([{ kind: "missing" }, { kind: "known", lineId: expect.any(String), variant: 0 }]);
      await db().query(
        `insert into "npc_body" ("npcKind", "npcId", "race", "sex", "flavor", "provenance")
         values ('creature', $1, 'human', 2, 'official', 'corpus'), ('creature', $1, 'human', 3, 'official', 'client')`,
        [npc],
      );
      expect(await lineStates("classic", [woman, man])).toEqual([{ kind: "known", lineId: expect.any(String), variant: 0 }, { kind: "known", lineId: expect.any(String), variant: 0 }]);
    } finally {
      await db().query(`delete from "npc_body" where "npcKind" = 'creature' and "npcId" = $1`, [npc]);
      await db().query(`delete from "npc" where "npcKind" = 'creature' and "npcId" = $1`, [npc]);
    }
  });

  it("calls a greeting missing from an NPC drawn as another race, until that body is split", async () => {
    // npc is answered as a human man; 119159 is a gnome man's model.
    const gnome = { ...greeting(npc, "Well met, traveler."), meta: { ...greeting(npc, "").meta, sex: "2", model: "119159" } };
    await db().query(
      `insert into "npc" ("npcKind", "npcId", "race", "gender", "flavor", "provenance")
       values ('creature', $1, 'human', 'male', 'official', 'corpus')`,
      [npc],
    );
    try {
      expect((await lineStates("classic", [gnome]))[0]).toEqual({ kind: "missing" });
      await db().query(
        `insert into "npc_body" ("npcKind", "npcId", "race", "sex", "flavor", "provenance")
         values ('creature', $1, 'human', 2, 'standard', 'corpus'), ('creature', $1, 'gnome', 2, null, 'client')`,
        [npc],
      );
      expect((await lineStates("classic", [gnome]))[0]).toEqual({ kind: "known", lineId: expect.any(String), variant: 0 });
    } finally {
      await db().query(`delete from "npc_body" where "npcKind" = 'creature' and "npcId" = $1`, [npc]);
      await db().query(`delete from "npc" where "npcKind" = 'creature' and "npcId" = $1`, [npc]);
    }
  });

  it("calls a greeting known where the site admin rejected its body", async () => {
    const woman = { ...greeting(npc, "Well met, traveler."), meta: { ...greeting(npc, "").meta, sex: "3" } };
    await db().query(
      `insert into "npc" ("npcKind", "npcId", "race", "gender", "flavor", "provenance")
       values ('creature', $1, 'human', 'male', 'official', 'corpus')`,
      [npc],
    );
    try {
      expect((await lineStates("classic", [woman]))[0]).toEqual({ kind: "missing" });
      await db().query(
        `insert into "npc_body_suggestion" ("npcKind", "npcId", "race", "sex", "status")
         values ('creature', $1, 'human', 3, 'rejected')`,
        [npc],
      );
      expect((await lineStates("classic", [woman]))[0]).toMatchObject({ kind: "known" });
    } finally {
      await db().query(`delete from "npc" where "npcKind" = 'creature' and "npcId" = $1`, [npc]);
    }
  });

  it("does not take one npc_body row alone for a split", async () => {
    const woman = { ...greeting(npc, "Well met, traveler."), meta: { ...greeting(npc, "").meta, sex: "3" } };
    await db().query(
      `insert into "npc" ("npcKind", "npcId", "race", "gender", "flavor", "provenance")
       values ('creature', $1, 'human', 'male', 'official', 'corpus')`,
      [npc],
    );
    try {
      await db().query(
        `insert into "npc_body" ("npcKind", "npcId", "race", "sex", "flavor", "provenance")
         values ('creature', $1, 'human', 3, 'official', 'moderator')`,
        [npc],
      );
      expect((await lineStates("classic", [woman]))[0]).toEqual({ kind: "missing" });
    } finally {
      await db().query(`delete from "npc_body" where "npcKind" = 'creature' and "npcId" = $1`, [npc]);
      await db().query(`delete from "npc" where "npcKind" = 'creature' and "npcId" = $1`, [npc]);
    }
  });

  it("reads an unknown model as the sex alone", async () => {
    const man = { ...greeting(npc, "Well met, traveler."), meta: { ...greeting(npc, "").meta, sex: "2", model: "1" } };
    await db().query(
      `insert into "npc" ("npcKind", "npcId", "race", "gender", "flavor", "provenance")
       values ('creature', $1, 'human', 'male', 'official', 'corpus')`,
      [npc],
    );
    try {
      expect((await lineStates("classic", [man]))[0]).toEqual({ kind: "known", lineId: expect.any(String), variant: 0 });
    } finally {
      await db().query(`delete from "npc" where "npcKind" = 'creature' and "npcId" = $1`, [npc]);
    }
  });

  describe("a hand-in's words sent under the quest its speaker offers next", () => {
    // `handedIn` ends at the crate, which then offers `offered`; `offered` ends at somebody else.
    const [handedIn, offered, crate] = [quest - 1, quest - 2, quest - 3];
    const lineIds = [`q:${handedIn}:complete`, `q:${offered}:accept`, `q:${offered}:complete`];

    const sent = (
      text: string,
      meta: Record<string, string> = {},
    ): Parameters<typeof lineStates>[1][number] => ({
      source: "quests",
      locale: "enUS",
      text,
      meta: { quest: String(offered), event: "complete", kind: "gameobject", npc: `${crate} Crate`, ...meta },
    });
    const stateOf = async (row: ReturnType<typeof sent>) => (await lineStates("classic", [row]))[0];

    async function speaks(lineId: string, npcId: number, ord: number) {
      await db().query(
        `insert into "quest_line_speaker"
           ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "voice")
         values ($1, 0, 'enUS', $2, 'gameobject', $3, 'Crate', 'human', 'male', 'human-male')`,
        [lineId, ord, npcId],
      );
    }

    beforeAll(async () => {
      await line(lineIds[0], "enUS", "complete", "You pry open the lid, $n.", null);
      await line(lineIds[1], "enUS", "accept", "Take these maps.", null);
      await line(lineIds[2], "enUS", "complete", "Maps, hm?", null);
      await speaks(lineIds[0], crate, quest - 1);
      await speaks(lineIds[1], crate, quest - 2);
      await speaks(lineIds[2], crate - 1, quest - 3);
    });

    afterAll(async () => {
      await db().query(`delete from "quest_line_speaker" where "lineId" = any($1::text[])`, [lineIds]);
      await db().query(`delete from "quest_line" where "lineId" = any($1::text[])`, [lineIds]);
    });

    it("is the line it was handed in with, not a correction", async () => {
      expect(await stateOf(sent("You pry open the lid, Index."))).toEqual({
        kind: "known",
        lineId: lineIds[0],
        variant: 0,
        misfiled: true,
      });
    });

    it("finds a translation split by gender, whose lines have no speaker of their own", async () => {
      await line(`${lineIds[0]}:m`, "deDE", "complete", "You pry open the lid, $n.", "Der Held hebt den Deckel.");
      await line(`${lineIds[0]}:f`, "deDE", "complete", "You pry open the lid, $n.", "Die Heldin hebt den Deckel.");
      await line(lineIds[2], "deDE", "complete", "Maps, hm?", "Karten, hm?");
      try {
        const row = { ...sent("Die Heldin hebt den Deckel."), locale: "deDE" };
        expect(await stateOf(row)).toMatchObject({ kind: "known", lineId: `${lineIds[0]}:f`, misfiled: true });
      } finally {
        await db().query(`delete from "quest_line" where "lineId" = any($1::text[]) and "lang" = 'deDE'`, [
          [`${lineIds[0]}:m`, `${lineIds[0]}:f`, lineIds[2]],
        ]);
      }
    });

    it("stays a correction once somebody has decided it", async () => {
      for (const status of ["accepted", "rejected"] as const) {
        expect((await stateOf({ ...sent("You pry open the lid, $N."), status })).kind).toBe("changed");
      }
      expect((await stateOf({ ...sent("You pry open the lid, $N."), status: "new" })).kind).toBe("known");
    });

    it("stays a correction in other words, or from a speaker the quest does not start at", async () => {
      expect((await stateOf(sent("Maps, hmm?"))).kind).toBe("changed");
      expect((await stateOf(sent("You pry open the lid, $N.", { npc: `${crate - 1} Crate` }))).kind).toBe("changed");
      expect((await stateOf(sent("You pry open the lid, $N.", { kind: "creature" }))).kind).toBe("changed");
    });

    it("stays a correction where the speaker ends the quest too", async () => {
      await speaks(lineIds[2], crate, quest - 4);
      try {
        expect((await stateOf(sent("You pry open the lid, $N."))).kind).toBe("changed");
      } finally {
        await db().query(`delete from "quest_line_speaker" where "lineId" = $1 and "npcId" = $2`, [lineIds[2], crate]);
      }
    });
  });

  it("leaves a readables row naming no page missing", async () => {
    expect(await lineStates("classic", [{ source: "readables", locale: "enUS", text: "Page", meta: {} }])).toEqual([{ kind: "missing" }]);
  });
});

describe("lineStates: readables", () => {
  const base = 900_000_000 + Math.floor(Math.random() * 90_000_000);
  const pages = [`b:${base}`, `b:${base + 1}`];

  beforeAll(async () => {
    const owner = base;
    const seed: [string, number, [string, string, string][]][] = [
      [pages[0], 1, [["enUS", `Tome ${base}`, `Words one ${base}.`], ["esES", `Libro ${base}`, `Texto uno ${base}.`]]],
      [pages[1], 2, [["enUS", `Tome ${base}`, `Words two ${base}.`], ["esES", `Libro ${base}`, `Texto dos ${base}.`]]],
    ];
    for (const [lineId, pageNumber, texts] of seed) {
      await db().query(
        `insert into "book_page" ("lineId", "pageTextId", "bookId", "pageNumber", "ownerKind", "ownerIds")
         values ($1, $2, $3, $4, 'object', $5)`,
        [lineId, Number(lineId.slice(2)), String(base), pageNumber, [owner]],
      );
      for (const [lang, title, text] of texts) {
        await db().query(
          `insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text")
           values ($1, $2, 1, true, 'extracted', $3, $4)`,
          [lineId, lang, title, text],
        );
      }
    }
  });

  afterAll(async () => {
    await db().query(`delete from "book_line" where "lineId" = any($1::text[])`, [pages]);
    await db().query(`delete from "book_page" where "lineId" = any($1::text[])`, [pages]);
    await db().query(`delete from "entity_name" where "kind" = 'gameobject' and "entityId" = $1`, [String(base)]);
  });

  it("calls a readables row with this language's words known, and other words changed", async () => {
    const [known, changed, missing] = await lineStates("classic", [
      { source: "readables", locale: "esES", text: `Texto uno ${base}.`, meta: { book: `Libro ${base}`, number: "1" } },
      { source: "readables", locale: "esES", text: `Words one ${base}.`, meta: { book: `Libro ${base}`, number: "1" } },
      { source: "readables", locale: "esES", text: "Nada.", meta: { book: `Nuevo ${base}`, number: "1" } },
    ]);
    expect(known).toEqual({ kind: "known", lineId: expect.any(String), variant: 0 });
    expect(changed).toEqual({ kind: "changed", wordings: [{ lineId: pages[0], variant: 0, text: `Texto uno ${base}.` }], closest: 0 });
    expect(missing).toEqual({ kind: "missing" });
  });

  it("honours the page a moderator named over the one the words find", async () => {
    const [named, ownText, newBook] = await lineStates("classic", [
      { source: "readables", locale: "esES", text: `Words two ${base}.`, meta: {}, matchLineId: pages[0] },
      { source: "readables", locale: "esES", text: `Texto uno ${base}.`, meta: {}, matchLineId: pages[0] },
      { source: "readables", locale: "esES", text: `Texto uno ${base}.`, meta: { book: `Libro ${base}`, number: "1" }, matchNewBook: true },
    ]);
    expect(named).toEqual({ kind: "changed", wordings: [{ lineId: pages[0], variant: 0, text: `Texto uno ${base}.` }], closest: 0 });
    expect(ownText).toEqual({ kind: "known", lineId: expect.any(String), variant: 0 });
    expect(newBook).toEqual({ kind: "missing" });
  });
});

describe("tabOf", () => {
  const changed: LineState = { kind: "changed", wordings: [{ lineId: "q:1:accept", variant: 0, text: "x" }], closest: 0 };

  it("puts a changed row on the corrections tab, accepted or not", () => {
    expect(tabOf("new", changed)).toBe("corrections");
    expect(tabOf("rejected", changed)).toBe("corrections");
    expect(tabOf("accepted", changed)).toBe("corrections");
  });

  it("lists a known row nowhere while it waits, and where it was resolved once it is", () => {
    expect(tabOf("new", { kind: "known", lineId: expect.any(String), variant: 0 })).toBeNull();
    expect(tabOf("accepted", { kind: "known", lineId: expect.any(String), variant: 0 })).toBe("contributions");
    expect(tabOf("rejected", { kind: "known", lineId: expect.any(String), variant: 0 })).toBe("contributions");
  });
});
