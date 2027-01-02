/**
 * The override route against a real Postgres, with only the session and its grants mocked, so the
 * language check is the real requireIn, and the corpus mocked because it changes only through an
 * import.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import { OriginalTextError } from "@/lib/original-text";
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
const refusal = vi.hoisted(() => ({ error: null as Error | null }));
vi.mock("@/lib/quests/moment-rewrite", () => ({
  momentLines: async (_lang: string, lineId: string) => [{ lineId, playerGender: null }],
  rewriteMoment: async (_game: string, lang: string, _rows: unknown, _variant: number, rewrite: { text: string }) => {
    if (refusal.error) throw refusal.error;
    rewritten.push({ lang, text: rewrite.text });
    return ["quests/m-test-route-override.mp3", "quests/f-test-route-override.mp3"];
  },
}));
vi.mock("@/lib/audio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audio")>()),
  fileIndex: async (lang: string) => (lines.get(lang) ?? new Map()) as unknown as Map<string, CorpusLine>,
}));

import { readOverrides } from "@/lib/quests/overrides";

import { DELETE, PUT } from "./route";

const LINE = "q:1999999999:accept";
const FILE = "quests/test-route-override.mp3";
const UNWRITTEN = "quests/test-route-unwritten.mp3";

function put(lang: string, text: string, file = FILE) {
  return PUT(
    new Request(`http://test/api/quests/lines/override?lang=${lang}`, {
      method: "PUT",
      body: JSON.stringify({ file, lineId: LINE, text }),
    }),
  );
}

function remove(lang: string) {
  return DELETE(new Request(`http://test/api/quests/lines/override?lang=${lang}&file=${FILE}`, { method: "DELETE" }));
}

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
      [UNWRITTEN, line("Well met.", "untranslated")],
    ]),
  );
});

beforeEach(() => {
  viewer.grants = [{ lang: "deDE", capability: "regenerate" }];
  rewritten.length = 0;
  refusal.error = null;
});

afterEach(async () => {
  await asSystem.query(`delete from "activity" where "subject" = $1`, [FILE]);
  await asSystem.query(`delete from "line_override" where "file" = $1`, [FILE]);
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

  it("says why a split is refused for what its original would hold", async () => {
    viewer.grants = [
      { lang: "deDE", capability: "regenerate" },
      { lang: "deDE", capability: "text" },
    ];
    refusal.error = new OriginalTextError("[ruhig] tells the voice how to speak.");
    const response = await put("deDE", "[ruhig] Gut gemacht, $GBursche:Mädel;.");
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/splits.*\[ruhig\] tells the voice how to speak\./);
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
