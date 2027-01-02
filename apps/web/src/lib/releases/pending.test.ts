/** Needs DATABASE_URL and migrations applied. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { recordActivity } from "@/lib/activity/store";
import { closeDb } from "@/lib/db";
import { asTeam } from "@/lib/teams/acting";
import { asSystem, dropLang, dropTeam, newTeamIn, ownTeam, systemRows, uniqueLang } from "@/lib/teams/testing";

import { pendingChanges, stagedChanges } from "./pending";
import { RELEASE_SECTIONS } from "./sections";

const CUTOFF = new Date("2026-11-01T12:00:00Z");
const before = "2026-11-01T11:00:00Z";
const after = "2026-11-02T09:00:00Z";

async function take(file: string, version: number, at: string, { current = true, lang = "deDE", team = "" } = {}) {
  await asSystem.query(
    `insert into "take" ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "createdAt", "teamId")
     values ('places', $1, $2, $3, $4, $5, 'generated', 1, $6, $7)`,
    [lang, file, `z:${file}`, version, current, at, team],
  );
}

describe("pendingChanges", () => {
  let de: Awaited<ReturnType<typeof ownTeam>>;

  beforeAll(async () => {
    de = await ownTeam("deDE");
  });

  afterEach(async () => {
    await asSystem.query(`delete from "take" where "file" like 'pending-test-%'`);
    await asSystem.query(`delete from "activity" where "subject" like 'pending-test-%' or "subject" like '%:pending-test-%'`);
    await asSystem.query(`delete from "lore_line" where "lineId" like 'z:pending-test-%'`);
  });

  afterAll(async () => {
    await de.restore();
    await closeDb();
  });

  it("counts the takes that went live after the last release, and nothing older or not live", async () => {
    await take("pending-test-old", 1, before, { team: de.team });
    await take("pending-test-new", 1, after, { team: de.team });
    await take("pending-test-replaced", 1, after, { team: de.team, current: false });
    await take("pending-test-replaced", 2, after, { team: de.team });

    const pending = await pendingChanges("places", "deDE", CUTOFF);
    expect(pending.count).toBe(2);
    expect(pending.changes.map((c) => [c.file, c.version, c.kind]).sort()).toEqual([
      ["pending-test-new", 1, "new"],
      ["pending-test-replaced", 2, "new"],
    ]);
    expect(pending.since).toBe(CUTOFF.toISOString());
  });

  it("counts each team's own takes for it, and none for somebody in neither team", async () => {
    const second = await newTeamIn("deDE", false, "pending-second");
    try {
      await take("pending-test-ours", 1, after, { team: second });
      await take("pending-test-theirs", 1, after, { team: de.team });
      const asSecond = await asTeam("deDE", second, () => pendingChanges("places", "deDE", CUTOFF));
      expect(asSecond.changes.map((c) => c.file)).toEqual(["pending-test-ours"]);
      const asPlain = await asTeam("deDE", de.team, () => pendingChanges("places", "deDE", CUTOFF));
      expect(asPlain.changes.map((c) => c.file)).toEqual(["pending-test-theirs"]);
      expect((await pendingChanges("places", "deDE", CUTOFF)).changes).toEqual([]);
    } finally {
      await asSystem.query(`delete from "take" where "teamId" = $1`, [second]);
      await dropTeam(second);
    }
  });

  async function restored(file: string, at: string) {
    await asSystem.query(
      `insert into "activity" ("at", "lang", "kind", "source", "subject", "detail", "teamId")
       values ($1, 'deDE', 'take.restored', 'places', $2, '{"version":1}', $3)`,
      [at, file, de.team],
    );
  }

  it("counts an older version put back since, once", async () => {
    // v2 was live at the release; going back to v1 is a change players have not had.
    await take("pending-test-restored", 1, "2026-11-01T10:00:00Z", { team: de.team });
    await take("pending-test-restored", 2, before, { team: de.team, current: false });
    await restored("pending-test-restored", "2026-11-02T08:00:00Z");
    await restored("pending-test-restored", after);
    const pending = await pendingChanges("places", "deDE", CUTOFF);
    expect(pending.changes).toEqual([expect.objectContaining({ file: "pending-test-restored", kind: "restored", version: 1 })]);
    expect(pending.restored).toBe(1);
  });

  it("counts going back from an imported take that was live at the release", async () => {
    await take("pending-test-imported", 1, "2026-11-01T09:00:00Z", { team: de.team });
    await take("pending-test-imported", 2, before, { team: de.team, current: false });
    for (const [kind, version, at] of [["take.generated", 1, "2026-11-01T09:00:00Z"], ["take.imported", 2, before]] as const) {
      await asSystem.query(
        `insert into "activity" ("at", "lang", "kind", "source", "subject", "detail", "teamId")
         values ($1, 'deDE', $2, 'places', 'pending-test-imported', $3, $4)`,
        [at, kind, JSON.stringify({ version }), de.team],
      );
    }
    await restored("pending-test-imported", after);
    expect((await pendingChanges("places", "deDE", CUTOFF)).restored).toBe(1);
  });

  it("does not count going back to what was live at the release", async () => {
    // v2 released, v3 cut and disliked, v2 put back: players already have it.
    await take("pending-test-undo", 2, before, { team: de.team });
    await take("pending-test-undo", 3, after, { team: de.team, current: false });
    await restored("pending-test-undo", after);
    expect((await pendingChanges("places", "deDE", CUTOFF)).count).toBe(0);
  });

  it("counts lines whose text or ignore changed with no new audio, once each", async () => {
    for (const kind of ["text.edited", "text.edited", "ignore.set"]) {
      await asSystem.query(
        `insert into "activity" ("at", "lang", "kind", "source", "subject", "lineId", "detail", "teamId")
         values ($1, 'deDE', $2, 'places', 'pending-test-text', $3, '{}', $4)`,
        [after, kind, kind === "ignore.set" ? "z:pending-test-b" : "z:pending-test-a", de.team],
      );
    }
    const pending = await pendingChanges("places", "deDE", CUTOFF);
    expect(pending.textChanges).toBe(2);
    expect(pending.count).toBe(0);
  });

  it("gives the counts alone without a list", async () => {
    await take("pending-test-new", 1, after, { team: de.team });
    const pending = await pendingChanges("places", "deDE", CUTOFF, { list: false });
    expect(pending).toMatchObject({ count: 1, changes: [], people: [] });
  });

  it("counts everything live when nothing was released yet", async () => {
    const start = (await pendingChanges("places", "deDE", null, { list: false })).count;
    await take("pending-test-old", 1, before, { team: de.team });
    expect((await pendingChanges("places", "deDE", null, { list: false })).count).toBe(start + 1);
  });

  /**
   * A difference, not a total: migration 0050 logs the seeded ignores at the moment it runs, so
   * on a freshly migrated database they all fall after CUTOFF.
   */
  async function textChangesAddedBy(act: () => Promise<unknown>) {
    const counts = () =>
      Promise.all(
        RELEASE_SECTIONS.map(async (section) => (await pendingChanges(section, "deDE", CUTOFF, { list: false })).textChanges),
      );
    const start = await counts();
    await act();
    const end = await counts();
    return Object.fromEntries(RELEASE_SECTIONS.map((section, i) => [section, end[i] - start[i]]));
  }

  it("counts a rename only in the sections whose build reads that kind of name", async () => {
    const added = await textChangesAddedBy(async () => {
      for (const subject of ["zone:pending-test-zone", "creature:pending-test-npc", "item:pending-test-owner", "quest:pending-test-quest"]) {
        await recordActivity({ kind: "name.edited", lang: "deDE", actorId: null, subject, detail: { version: 2 } });
      }
    });
    expect(added).toEqual({ places: 1, quests: 2, readables: 0, bosses: 0, stories: 0 });
  });

  it("counts an ignore set in every language, in the section it belongs to", async () => {
    const line = "pending-test-everywhere";
    const added = await textChangesAddedBy(() =>
      recordActivity({ kind: "ignore.set", lang: null, actorId: null, source: "quests", subject: line, lineId: line, detail: {} }),
    );
    expect(added).toEqual({ places: 0, quests: 1, readables: 0, bosses: 0, stories: 0 });
  });

  it("counts a line edited and then cut again once, as its new audio", async () => {
    await take("pending-test-both", 2, after, { team: de.team });
    await asSystem.query(
      `insert into "activity" ("at", "lang", "kind", "source", "subject", "lineId", "detail", "teamId")
       values ($1, 'deDE', 'text.edited', 'places', 'z:pending-test-both', 'z:pending-test-both', '{}', $2)`,
      ["2026-11-02T08:00:00Z", de.team],
    );
    const pending = await pendingChanges("places", "deDE", CUTOFF, { list: false });
    expect([pending.count, pending.textChanges]).toEqual([1, 0]);
  });

  it("up to a moment, leaves out the text of a line whose audio then counts, though it was recut after", async () => {
    // Edited and recut inside the window; v3 came after it, so the window's audio is v2.
    const until = new Date("2026-11-03T00:00:00Z");
    await take("pending-test-late", 1, before, { team: de.team, current: false });
    await take("pending-test-late", 2, after, { team: de.team, current: false });
    await take("pending-test-late", 3, "2026-11-04T00:00:00Z", { team: de.team });
    await asSystem.query(
      `insert into "activity" ("at", "lang", "kind", "source", "subject", "lineId", "detail", "teamId")
       values ($1, 'deDE', 'text.edited', 'places', 'z:pending-test-late', 'z:pending-test-late', '{}', $2)`,
      ["2026-11-02T08:00:00Z", de.team],
    );
    const pending = await pendingChanges("places", "deDE", CUTOFF, { list: false, until });
    expect([pending.count, pending.textChanges]).toEqual([1, 0]);
  });

  it("reads what was live at the release from a restore made before it", async () => {
    // v1 put back before the release, so players have v1; putting v2 back since is a change.
    await take("pending-test-twice", 1, "2026-11-01T09:00:00Z", { team: de.team, current: false });
    await take("pending-test-twice", 2, "2026-11-01T10:00:00Z", { team: de.team });
    await asSystem.query(
      `insert into "activity" ("at", "lang", "kind", "source", "subject", "detail", "teamId")
       values ('2026-11-01T11:00:00Z', 'deDE', 'take.restored', 'places', 'pending-test-twice', '{"version":1}', $1)`,
      [de.team],
    );
    await restored("pending-test-twice", after);
    expect((await pendingChanges("places", "deDE", CUTOFF, { list: false })).count).toBe(1);
  });

  it("leaves out another team's takes in the same language", async () => {
    const fr = await ownTeam("frFR");
    try {
      await take("pending-test-theirs", 1, after, { team: fr.team });
      expect((await pendingChanges("places", "deDE", CUTOFF, { list: false })).count).toBe(0);
    } finally {
      await fr.restore();
    }
  });

  it("names each line and says what it says, and counts who cut them", async () => {
    await take("pending-test-zone", 1, after, { team: de.team });
    await asSystem.query(
      `insert into "lore_line" ("lineId", "lang", "version", "isCurrent", "origin", "mapID", "kind", "name", "full", "short")
       values ('z:pending-test-zone', 'deDE', 1, true, 'translated', 1, 'zone', 'Wald von Elwynn', 'Ein friedlicher Wald.', '')`,
    );
    const pending = await pendingChanges("places", "deDE", CUTOFF);
    expect(pending.changes[0]).toMatchObject({ title: "Wald von Elwynn", text: "Ein friedlicher Wald." });
    expect(pending.restored).toBe(0);
    expect(pending.people).toEqual([{ id: null, name: null, count: 1 }]);
  });

  describe("of quests", () => {
    const LINE = "q:99000001:accept";

    async function questTake(file: string, lineId: string) {
      await asSystem.query(
        `insert into "take" ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "createdAt", "teamId")
         values ('quests', 'deDE', $1, $2, 1, true, 'generated', 1, $3, $4)`,
        [file, lineId, after, de.team],
      );
    }

    async function name(lang: string, text: string) {
      await asSystem.query(
        `insert into "entity_name" ("kind", "entityId", "lang", "version", "isCurrent", "origin", "name")
         values ('quest', '99000001', $1, 1, true, 'extracted', $2)`,
        [lang, text],
      );
    }

    beforeEach(async () => {
      // An accepted contribution in another language keeps no title on its own row.
      await asSystem.query(
        `insert into "quest_line" ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId",
                                   "fileName", "text", "originalText", "generatable")
         values ($1, 0, 'deDE', 1, true, 'contributed', 'accept', 99000001, 'pending-test-quest', 'Hallo.', 'Hello.', true)`,
        [LINE],
      );
    });

    afterEach(async () => {
      await asSystem.query(`delete from "quest_line" where "questId" = 99000001`);
      await asSystem.query(`delete from "entity_name" where "kind" = 'quest' and "entityId" = '99000001'`);
    });

    it("titles a line by its quest's name in the language, else in English", async () => {
      await questTake("pending-test-quest", LINE);
      await name("enUS", "The Wolf");
      expect((await pendingChanges("quests", "deDE", CUTOFF)).changes[0]).toMatchObject({ title: "The Wolf", text: "Hallo." });
      await name("deDE", "Der Wolf");
      expect((await pendingChanges("quests", "deDE", CUTOFF)).changes[0]).toMatchObject({ title: "Der Wolf", text: "Hallo." });
    });

    it("reads the text of a line's take in one more voice", async () => {
      await name("deDE", "Der Wolf");
      await questTake("pending-test-quest-human-female-kid", `${LINE}~human-female-kid`);
      expect((await pendingChanges("quests", "deDE", CUTOFF)).changes[0]).toMatchObject({ title: "Der Wolf", text: "Hallo." });
    });

    it("does not count a line's text change again when only one more voice of it was cut", async () => {
      await questTake("pending-test-quest-human-female-kid", `${LINE}~human-female-kid`);
      // The migrations log ignores of their own, which count too.
      const { textChanges } = await pendingChanges("quests", "deDE", CUTOFF, { list: false });
      await asSystem.query(
        `insert into "activity" ("at", "lang", "kind", "source", "subject", "lineId", "detail", "teamId")
         values ($1, 'deDE', 'text.edited', 'quests', 'pending-test-quest', $2, '{}', $3)`,
        [after, LINE, de.team],
      );
      expect(await pendingChanges("quests", "deDE", CUTOFF, { list: false })).toMatchObject({ count: 1, textChanges });
    });
  });

  describe("titles in the language", () => {
    const ID = 99000002;
    const PAGES = [`b:${ID}`, `b:${ID + 1}`];

    async function sectionTake(section: string, lineId: string) {
      await asSystem.query(
        `insert into "take" ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "createdAt", "teamId")
         values ($1, 'deDE', $2, $3, 1, true, 'generated', 1, $4, $5)`,
        [section, `pending-test-${lineId}`, lineId, after, de.team],
      );
    }

    async function name(kind: string, entityId: string, text: string) {
      await asSystem.query(
        `insert into "entity_name" ("kind", "entityId", "lang", "version", "isCurrent", "origin", "name")
         values ($1, $2, 'deDE', 1, true, 'extracted', $3)`,
        [kind, entityId, text],
      );
    }

    const titles = async (section: "places" | "readables" | "bosses") =>
      (await pendingChanges(section, "deDE", CUTOFF)).changes.map((c) => c.title);

    afterEach(async () => {
      await asSystem.query(`delete from "entity_name" where "entityId" like '%99000002%' or "entityId" = 'z:pending-test-named'`);
      await asSystem.query(`delete from "book_line" where "lineId" = any($1)`, [PAGES]);
      await asSystem.query(`delete from "book_page" where "lineId" = any($1)`, [PAGES]);
      await asSystem.query(`delete from "boss_line" where "bossId" = $1`, [ID]);
      await asSystem.query(`delete from "boss" where "id" = $1`, [ID]);
      await asSystem.query(`delete from "boss_instance" where "map" = $1`, [ID]);
    });

    it("names a place as the language does, else as its line does", async () => {
      await sectionTake("places", "z:pending-test-named");
      await asSystem.query(
        `insert into "lore_line" ("lineId", "lang", "version", "isCurrent", "origin", "mapID", "kind", "name", "full", "short")
         values ('z:pending-test-named', 'deDE', 1, true, 'translated', 1, 'zone', 'Elwynn Forest', 'Ein Wald.', '')`,
      );
      expect(await titles("places")).toEqual(["Elwynn Forest"]);
      await name("zone", "z:pending-test-named", "Wald von Elwynn");
      expect(await titles("places")).toEqual(["Wald von Elwynn"]);
    });

    it("names a boss and its instance, else shows the boss's key", async () => {
      await asSystem.query(`insert into "boss_instance" ("map", "kind", "zone", "position") values ($1, 'dungeon', 1, 1)`, [ID]);
      await asSystem.query(
        `insert into "boss" ("id", "map", "key", "position", "encounterIds") values ($1, $1, 'edwin vancleef', 1, '{}')`,
        [ID],
      );
      await asSystem.query(
        `insert into "boss_line" ("bossId", "lang", "version", "isCurrent", "origin", "text") values ($1, 'deDE', 1, true, 'edited', 'Ein Dieb.')`,
        [ID],
      );
      await sectionTake("bosses", `boss:${ID}:edwin vancleef`);
      expect(await titles("bosses")).toEqual(["edwin vancleef"]);
      await name("boss", String(ID), "Edwin van Cleef");
      await name("instance", String(ID), "Die Todesminen");
      expect(await titles("bosses")).toEqual(["Die Todesminen · Edwin van Cleef"]);
    });

    it("titles every page of a book by its owner's name, else by the page's title", async () => {
      for (const [index, page] of PAGES.entries()) {
        // Only the first page knows who owns the book.
        await asSystem.query(
          `insert into "book_page" ("lineId", "pageTextId", "bookId", "pageNumber", "ownerKind", "ownerIds")
           values ($1, $2, $3, $4, $5, $6)`,
          [page, ID + index, String(ID), index + 1, index ? null : "object", index ? null : [ID]],
        );
        await asSystem.query(
          `insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text")
           values ($1, 'deDE', 1, true, 'edited', 'A Dusty Tome', 'Seite.')`,
          [page],
        );
        await sectionTake("readables", page);
      }
      expect(await titles("readables")).toEqual(["A Dusty Tome", "A Dusty Tome"]);
      await name("gameobject", String(ID), "Ein staubiger Foliant");
      expect(await titles("readables")).toEqual(["Ein staubiger Foliant", "Ein staubiger Foliant"]);
    });
  });

  it.each(["quests", "places", "readables", "bosses"] as const)("runs %s's text lookup", async (section) => {
    await asSystem.query(
      `insert into "take" ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "createdAt", "teamId")
       values ($1, 'deDE', 'pending-test-each', 'boss:1:pending-test', 1, true, 'generated', 1, $2, $3)`,
      [section, after, de.team],
    );
    const pending = await pendingChanges(section, "deDE", CUTOFF);
    expect(pending.changes).toEqual([expect.objectContaining({ file: "pending-test-each", title: null, text: null })]);
  });
});

describe("pendingChanges for a voice actor team", () => {
  let lang: Awaited<ReturnType<typeof uniqueLang>>;
  let va = "";

  async function recording(file: string, version: number, at: string, deletedAt: string | null = null) {
    await asSystem.query(
      `insert into "recording" ("teamId", "source", "lang", "file", "lineId", "version", "format", "archiveFile", "bytes",
                                "durationSec", "credit", "createdAt", "deletedAt")
       values ($1, 'quests', $2, $3, $4, $5, 'ogg', $6, 1, 1, 'Ada', $7, $8)`,
      [va, lang, file, `q:${file}:accept`, version, `${version}.ogg`, at, deletedAt],
    );
  }

  const pending = (since: Date | null, options: Parameters<typeof pendingChanges>[3] = {}) =>
    asTeam(lang, va, () => pendingChanges("quests", lang, since, options));

  beforeEach(async () => {
    lang = await uniqueLang();
    va = await newTeamIn(lang, false, "pending-va", "va");
  });

  afterEach(async () => {
    try {
      await asSystem.query(`delete from "release_run" where "teamId" = $1`, [va]);
      await asSystem.query(`delete from "recording" where "teamId" = $1`, [va]);
      await dropTeam(va);
    } finally {
      await dropLang(lang);
    }
  });

  it("counts every live recording when nothing was released yet", async () => {
    await recording("one", 1, before);
    await recording("two", 1, after);
    const view = await pending(null);
    expect(view.count).toBe(2);
    expect(view.changes.map((c) => [c.file, c.lineId, c.version, c.kind]).sort()).toEqual([
      ["one", "q:one:accept", 1, "new"],
      ["two", "q:two:accept", 1, "new"],
    ]);
  });

  it("counts recordings made since the release, and an older one live again since its newer one was deleted", async () => {
    await recording("old", 1, before);
    await recording("new", 1, after);
    await recording("back", 1, "2026-11-01T09:00:00Z");
    await recording("back", 2, before, after);
    await recording("gone-before", 1, "2026-11-01T09:00:00Z");
    await recording("gone-before", 2, "2026-11-01T10:00:00Z", before);
    await recording("dropped", 1, after, "2026-11-02T10:00:00Z");
    const view = await pending(CUTOFF);
    expect(view.changes.map((c) => [c.file, c.version, c.kind, c.current]).sort()).toEqual([
      ["back", 1, "restored", null],
      ["new", 1, "new", null],
    ]);
    expect(view.restored).toBe(1);
  });

  it("counts a file whose only recording was deleted since the release", async () => {
    await recording("only", 1, before, after);
    const view = await pending(CUTOFF);
    expect(view.changes).toEqual([expect.objectContaining({ file: "only", lineId: "q:only:accept", version: 1, kind: "restored" })]);
    expect(view.changes[0].at).toBe(new Date(after).toISOString());
    expect([view.count, view.restored]).toEqual([1, 1]);
  });

  it("up to a moment, counts the recording live then", async () => {
    await recording("late", 1, after);
    await recording("late", 2, "2026-11-04T00:00:00Z");
    const view = await pending(CUTOFF, { until: new Date("2026-11-03T00:00:00Z") });
    expect(view.changes).toEqual([expect.objectContaining({ file: "late", version: 1, current: 2 })]);
  });

  it("leaves out takes the team holds, which its packs never ship", async () => {
    await asSystem.query(
      `insert into "take" ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "createdAt", "teamId")
       values ('quests', $1, 'stray', 'q:stray:accept', 1, true, 'generated', 1, $2, $3)`,
      [lang, after, va],
    );
    try {
      expect((await pending(CUTOFF, { list: false })).count).toBe(0);
    } finally {
      await asSystem.query(`delete from "take" where "teamId" = $1`, [va]);
    }
  });

  it("leaves out the text of a line whose new recording already counts", async () => {
    await recording("both", 1, after);
    const edit = (line: string) =>
      asSystem.query(
        `insert into "activity" ("at", "lang", "kind", "source", "subject", "lineId", "detail", "teamId")
         values ($1, $2, 'text.edited', 'quests', $3, $3, '{}', $4)`,
        ["2026-11-02T08:00:00Z", lang, line, va],
      );
    // A difference: the ignores migration 0050 seeded in every language fall after CUTOFF.
    const start = (await pending(CUTOFF, { list: false })).textChanges;
    await edit("q:both:accept");
    await edit("q:silent:accept");
    const view = await pending(CUTOFF, { list: false });
    expect([view.count, view.textChanges - start]).toEqual([1, 1]);
  });

  it("lists a staged version's recordings that players do not have", async () => {
    await recording("kept", 1, before);
    await recording("changed", 1, before);
    await recording("changed", 2, after, "2026-11-03T00:00:00Z");
    const run = async (takes: Record<string, { version: number; sha256: null }>, startedAt: string) =>
      (
        await systemRows<{ id: string }>(
          `insert into "release_run" ("teamId", "section", "lang", "state", "stage", "staged", "takes", "version", "startedAt")
           values ($1, 'quests', $2, 'awaiting_review', true, '{"packs":{},"languages":{}}', $3, '1.0.0', $4) returning "id"`,
          [va, lang, JSON.stringify(takes), startedAt],
        )
      )[0].id;
    const had = await run({ kept: { version: 1, sha256: null }, changed: { version: 1, sha256: null } }, before);
    // Built after v2 of "changed" was deleted, so it ships v1 again: put back, not new.
    const staged = await run({ kept: { version: 1, sha256: null }, changed: { version: 2, sha256: null } }, "2026-11-02T12:00:00Z");
    const restoredRun = await run({ kept: { version: 1, sha256: null }, changed: { version: 1, sha256: null } }, "2026-11-04T00:00:00Z");
    const view = (id: string) =>
      asTeam(lang, va, () => stagedChanges("quests", lang, id, had, { since: CUTOFF, until: new Date("2026-11-05T00:00:00Z") }));
    expect((await view(staged)).changes).toEqual([
      expect.objectContaining({ file: "changed", lineId: "q:changed:accept", version: 2, kind: "new" }),
    ]);
    expect((await view(restoredRun)).changes).toEqual([]);
  });

  it("lists a file players have that a staged version leaves out, its only recording deleted", async () => {
    await recording("only", 1, before, after);
    const run = async (takes: Record<string, { version: number; sha256: null }>, startedAt: string) =>
      (
        await systemRows<{ id: string }>(
          `insert into "release_run" ("teamId", "section", "lang", "state", "stage", "staged", "takes", "version", "startedAt")
           values ($1, 'quests', $2, 'awaiting_review', true, '{"packs":{},"languages":{}}', $3, '1.0.0', $4) returning "id"`,
          [va, lang, JSON.stringify(takes), startedAt],
        )
      )[0].id;
    const had = await run({ only: { version: 1, sha256: null } }, before);
    const staged = await run({}, "2026-11-03T00:00:00Z");
    const view = await asTeam(lang, va, () =>
      stagedChanges("quests", lang, staged, had, { since: CUTOFF, until: new Date("2026-11-05T00:00:00Z") }),
    );
    expect(view.changes).toEqual([
      expect.objectContaining({ file: "only", lineId: "q:only:accept", version: 1, kind: "restored", at: new Date(after).toISOString() }),
    ]);
    expect(view.count).toBe(1);
  });
});

describe("the stories' pending changes", () => {
  const STORY = "pending-story-test";
  let en: Awaited<ReturnType<typeof ownTeam>>;

  beforeAll(async () => {
    en = await ownTeam("enUS");
    const doc = {
      title: "The Wolf",
      teller: "horde",
      parts: [{ title: "Dusk", lines: [{ id: "aaaaaaaa", say: "A wolf." }, { id: "bbbbbbbb", emote: "nods." }] }],
    };
    await asSystem.query(`insert into "story" ("id") values ($1)`, [STORY]);
    await asSystem.query(
      `insert into "story_version" ("storyId", "lang", "version", "isCurrent", "doc", "origin") values ($1, 'enUS', 1, true, $2, 'uploaded')`,
      [STORY, JSON.stringify(doc)],
    );
    for (const clip of ["aaaaaaaa:orc-male", "aaaaaaaa:human-male", "bbbbbbbb:orc-male", "cccccccc:orc-male"]) {
      await asSystem.query(
        `insert into "take" ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "createdAt", "teamId")
         values ('stories', 'enUS', $1, $2, 1, true, 'generated', 1, $3, $4)`,
        [`${STORY}/${clip.replace(":", "-")}`, `st:${STORY}:${clip}`, after, en.team],
      );
    }
  });

  afterAll(async () => {
    await asSystem.query(`delete from "take" where "file" like $1`, [`${STORY}/%`]);
    await asSystem.query(`delete from "activity" where "subject" like $1`, [`${STORY}%`]);
    await asSystem.query(`delete from "story_version" where "storyId" = $1`, [STORY]);
    await asSystem.query(`delete from "story" where "id" = $1`, [STORY]);
    await en.restore();
    await closeDb();
  });

  const ours = async () =>
    (await pendingChanges("stories", "enUS", CUTOFF)).changes.filter((change) => change.file.startsWith(STORY));

  it("are the clips the pack would hold, titled by their story", async () => {
    expect((await ours()).map(({ file, title, text }) => ({ file, title, text }))).toEqual([
      { file: `${STORY}/aaaaaaaa-orc-male`, title: "The Wolf", text: "A wolf." },
    ]);
  });

  it("drop an archived story's clips, and count what may change the clips with no new take", async () => {
    const changes = async () => (await pendingChanges("stories", "enUS", CUTOFF, { list: false })).textChanges;
    const log = (kind: string, subject = STORY) =>
      asSystem.query(
        `insert into "activity" ("at", "lang", "kind", "source", "subject", "detail", "teamId") values ($1, 'enUS', $2, 'stories', $3, '{}', $4)`,
        [after, kind, subject, en.team],
      );
    const start = await changes();
    await log("text.edited");
    await log("story.archived");
    expect(await changes()).toBe(start + 1);
    await log("story.tellers", `${STORY}-tellers`);
    expect(await changes()).toBe(start + 2);
    await asSystem.query(`update "story" set "archivedAt" = now() where "id" = $1`, [STORY]);
    expect(await ours()).toEqual([]);
  });
});
