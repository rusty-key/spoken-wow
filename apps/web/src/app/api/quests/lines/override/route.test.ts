/**
 * The override route against a real Postgres, with only the session and its grants mocked, so the
 * language check is the real requireIn, and the corpus mocked because it changes only through an
 * import.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import type { CorpusLine } from "@/lib/corpus";
import type { Grant } from "@/lib/permissions";
import { asActor } from "@/lib/teams/acting";
import { forgetTeams } from "@/lib/teams/store";
import { asSystem, dropTeam, systemRows } from "@/lib/teams/testing";

const viewer = vi.hoisted(() => ({ grants: [] as Grant[] }));
const USER = vi.hoisted(() => `test-override-${Math.random().toString(36).slice(2, 10)}`);
const lines = vi.hoisted(() => new Map<string, Map<string, unknown>>());

vi.mock("@/lib/session", () => ({ currentSession: async () => ({ user: { id: USER, role: null } }) }));
vi.mock("@/lib/grants/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/grants/store")>()),
  viewerOf: async () => ({ role: null, grants: viewer.grants }),
}));
const rewritten = vi.hoisted(() => [] as { lang: string; text: string }[]);
vi.mock("@/lib/quests/moment-rewrite", () => ({
  momentLines: async (_lang: string, lineId: string) => [{ lineId, playerGender: null }],
  rewriteMoment: async (_game: string, lang: string, _rows: unknown, _variant: number, rewrite: { text: string }) => {
    rewritten.push({ lang, text: rewrite.text });
    return ["quests/m-test-route-override.mp3", "quests/f-test-route-override.mp3"];
  },
}));
vi.mock("@/lib/audio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audio")>()),
  fileIndex: async (lang: string) => (lines.get(lang) ?? new Map()) as unknown as Map<string, CorpusLine>,
}));

import { overrideOf } from "@/lib/quests/override";
import { forgetOverrides, readOverrides } from "@/lib/quests/overrides";

import { DELETE, PUT } from "./route";

const LINE = "q:1999999999:accept";
const FILE = "quests/test-route-override.mp3";
const UNWRITTEN = "quests/test-route-unwritten.mp3";
// A line whose speakers all took a new voice: no corpus line names its plain file any more.
const MOVED = "quests/test-route-moved.mp3";
const CROW = "quests/test-route-moved-crow.mp3";
const RAVEN = "quests/test-route-moved-raven.mp3";
// A line whose plain file is still spoken, beside a voice's.
const VOICED = "quests/test-route-override-crow.mp3";
const ALL = [FILE, MOVED, CROW, RAVEN, VOICED];

function put(lang: string, text: string, file = FILE) {
  return PUT(
    new Request(`http://test/api/quests/lines/override?lang=${lang}`, {
      method: "PUT",
      body: JSON.stringify({ file, lineId: LINE, text }),
    }),
  );
}

function remove(lang: string, file = FILE) {
  return DELETE(new Request(`http://test/api/quests/lines/override?lang=${lang}&file=${file}`, { method: "DELETE" }));
}

/** An override as it was saved while the file was still a line's. */
async function store(file: string, text: string) {
  await asSystem.query(
    `insert into "line_override" ("teamId", "lang", "file", "lineId", "text")
     select "teamId", "lang", $1, $2, $3 from "team_language" where "lang" = 'deDE'`,
    [file, LINE, text],
  );
  forgetOverrides("deDE");
}

const textOf = async (file: string) => overrideOf(await readOverrides("deDE"), file)?.text ?? null;

beforeAll(async () => {
  await asSystem.query(
    `insert into "user" ("id", "name", "email", "emailVerified") values ($1, 'Test Override', $2, false)`,
    [USER, `${USER}@example.invalid`],
  );
  const line = (text: string, skipReason: string | null = null) => ({
    lineId: LINE,
    text,
    skipReason,
    voice: "human-male",
    playerGender: null,
  });
  lines.set("enUS", new Map([[FILE, line("Well met.")]]));
  lines.set(
    "deDE",
    new Map([
      [FILE, line("Gut gemacht, $C.")],
      [VOICED, line("Gut gemacht, $C.")],
      [CROW, line("Kräh.")],
      [RAVEN, line("Kräh.")],
      [UNWRITTEN, line("Well met.", "untranslated")],
    ]),
  );
});

beforeEach(() => {
  viewer.grants = [{ lang: "deDE", capability: "regenerate" }];
  rewritten.length = 0;
});

afterEach(async () => {
  await asSystem.query(`delete from "activity" where "subject" = any($1)`, [ALL]);
  await asSystem.query(`delete from "line_override" where "file" = any($1)`, [ALL]);
});

afterAll(async () => {
  await asSystem.query(`delete from "user" where "id" = $1`, [USER]);
  await closeDb();
});

describe("/api/quests/lines/override", () => {
  it("lets regenerate in a language override a line there, tokens and all", async () => {
    expect((await put("deDE", "Gut gemacht, $C. *seufzt*")).status).toBe(200);
    expect((await readOverrides("deDE")).get(FILE)?.text).toBe("Gut gemacht, $C. *seufzt*");
    expect((await readOverrides("enUS")).has(FILE)).toBe(false);
  });

  it("refuses text without regenerate, in the language it asked about", async () => {
    viewer.grants = [{ lang: "deDE", capability: "text" }];
    expect((await put("deDE", "Nein.")).status).toBe(403);
    expect((await remove("deDE")).status).toBe(403);

    viewer.grants = [{ lang: "deDE", capability: "regenerate" }];
    expect((await put("enUS", "No.")).status).toBe(403);
    expect((await readOverrides("deDE")).has(FILE)).toBe(false);
  });

  it("refuses a line with no text in the language", async () => {
    expect((await put("deDE", "Hallo.", UNWRITTEN)).status).toBe(409);
  });

  it("removes only that language's", async () => {
    viewer.grants = [
      { lang: "deDE", capability: "regenerate" },
      { lang: "enUS", capability: "regenerate" },
    ];
    await put("deDE", "Auf Deutsch.");
    await put("enUS", "In English.");
    expect((await remove("deDE")).status).toBe(200);
    expect((await readOverrides("deDE")).has(FILE)).toBe(false);
    expect((await readOverrides("enUS")).get(FILE)?.text).toBe("In English.");
  });

  describe("reverting a voice's line", () => {
    it("removes the override it takes from a file no line speaks any more", async () => {
      await store(MOVED, "Alt.");
      const response = await remove("deDE", CROW);
      expect(await response.json()).toEqual({ removed: true });
      expect(await textOf(CROW)).toBeNull();
      expect((await readOverrides("deDE")).has(MOVED)).toBe(false);
    });

    it("leaves the other voices saying what they said", async () => {
      await store(MOVED, "Alt.");
      await remove("deDE", CROW);
      expect(await textOf(CROW)).toBeNull();
      expect(await textOf(RAVEN)).toBe("Alt.");
    });

    it("removes its own override and the old one under it together", async () => {
      await store(MOVED, "Alt.");
      await store(CROW, "Neu.");
      expect((await remove("deDE", CROW)).status).toBe(200);
      expect(await textOf(CROW)).toBeNull();
    });

    it("refuses to remove an override the plain file's line still says", async () => {
      await store(FILE, "Alt.");
      const response = await remove("deDE", VOICED);
      expect(response.status).toBe(409);
      expect(await textOf(FILE)).toBe("Alt.");
    });

    it("drops its own override over one the plain file's line still says", async () => {
      await store(FILE, "Alt.");
      await store(VOICED, "Neu.");
      expect((await remove("deDE", VOICED)).status).toBe(200);
      expect(await textOf(VOICED)).toBe("Alt.");
    });
  });

  it("refuses a gender split without text, and leaves the line alone", async () => {
    const response = await put("deDE", "Gut gemacht, $GBursche:Mädel;.");
    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe(
      "Splitting a line by the reader's gender changes its original text, which takes the text grant.",
    );
    expect(rewritten).toEqual([]);
    expect((await readOverrides("deDE")).has(FILE)).toBe(false);
  });

  it("splits a line by the reader's gender with text", async () => {
    viewer.grants = [
      { lang: "deDE", capability: "regenerate" },
      { lang: "deDE", capability: "text" },
    ];
    const response = await put("deDE", "Gut gemacht, $GBursche:Mädel;.");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      files: ["quests/m-test-route-override.mp3", "quests/f-test-route-override.mp3"],
    });
    expect(rewritten).toEqual([{ lang: "deDE", text: "Gut gemacht, $GBursche:Mädel;." }]);
  });

  describe("for a member of a team without plain packs", () => {
    let team: string;

    beforeEach(async () => {
      const [row] = await systemRows<{ id: string }>(`select new_team('override-second', 'override-second') as "id"`);
      team = row.id;
      await asSystem.query(`insert into "team_language" ("teamId", "lang", "packName") values ($1, 'deDE', 'slug')`, [team]);
      await asSystem.query(
        `insert into "team_member" ("teamId", "userId", "lang", "capability") values ($1, $2, 'deDE', 'regenerate')`,
        [team, USER],
      );
      forgetTeams();
    });

    afterEach(async () => {
      await asSystem.query(`delete from "activity" where "teamId" = $1`, [team]);
      await asSystem.query(`delete from "line_override" where "teamId" = $1`, [team]);
      await dropTeam(team);
      forgetTeams();
    });

    it("splits a line by the reader's gender with text, as any team's member does", async () => {
      viewer.grants = [
        { lang: "deDE", capability: "regenerate" },
        { lang: "deDE", capability: "text" },
      ];
      const response = await asActor(USER, () => put("deDE", "Well met, $Glad:lass;."));
      expect(response.status).toBe(200);
      expect(rewritten).toEqual([{ lang: "deDE", text: "Well met, $Glad:lass;." }]);
    });

    it("refuses a gender split without text, and leaves the line alone", async () => {
      const response = await asActor(USER, () => put("deDE", "Well met, $Glad:lass;."));
      expect(response.status).toBe(403);
      const { rows } = await asSystem.query(`select 1 from "line_override" where "file" = $1`, [FILE]);
      expect(rows).toEqual([]);
      expect(rewritten).toEqual([]);
    });

    it("writes a plain override into its own team's layer", async () => {
      expect((await asActor(USER, () => put("deDE", "Gut gemacht."))).status).toBe(200);
      const { rows } = await asSystem.query(`select "teamId", "text" from "line_override" where "file" = $1`, [FILE]);
      expect(rows).toEqual([{ teamId: team, text: "Gut gemacht." }]);
    });
  });
});
