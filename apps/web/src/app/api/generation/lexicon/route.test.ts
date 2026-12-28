/**
 * Saving one lexicon entry from the page, against a real Postgres with only the session, the
 * grants and the ElevenLabs key mocked. Needs DATABASE_URL and migrations applied.
 */
import { afterAll, beforeEach, expect, it, vi } from "vitest";

const user = vi.hoisted(() => ({ id: "" }));
vi.mock("@/lib/generation/authz", () => ({
  requireIn: async (request: Request) => ({
    session: { user },
    lang: new URL(request.url).searchParams.get("lang"),
    denied: null,
  }),
  requireApiKey: async () => ({ key: "key", denied: null }),
}));

import { closeDb } from "@/lib/db";
import { editLexicon, readLexicon } from "@/lib/generation/dictionary";
import type { LexiconEntry } from "@/lib/generation/lexicon";
import { asSystem, testUser } from "@/lib/teams/testing";

import { PATCH } from "./route";

const LANG = "koKR";
const A: LexiconEntry = { grapheme: "Gnomeregan", ipa: "ˈnoʊmɹəɡæn", confidence: "high" };
const B: LexiconEntry = { grapheme: "Thrall", alias: "thrawl", confidence: "check" };

const patch = (before: unknown, after: unknown) =>
  PATCH(
    new Request(`https://example.com/api/generation/lexicon?lang=${LANG}`, {
      method: "PATCH",
      body: JSON.stringify({ before, after }),
    }),
  );
const stored = async () => (await readLexicon(LANG)).entries;

beforeEach(async () => {
  const { rows } = await asSystem.query(`select "teamId", "entries" from "pronunciation_lexicon_locale" where "lang" = $1`, [LANG]);
  const { id, cleanup } = await testUser("test-lexicon-save");
  user.id = id;
  await asSystem.query(`delete from "pronunciation_lexicon_locale" where "lang" = $1`, [LANG]);
  await editLexicon(LANG, () => ({ entries: [A, B], result: null }), id);
  return async () => {
    await asSystem.query(`delete from "pronunciation_lexicon_locale" where "lang" = $1`, [LANG]);
    await asSystem.query(`delete from "lexicon_change" where "changedBy" = $1`, [id]);
    for (const row of rows) {
      await asSystem.query(
        `insert into "pronunciation_lexicon_locale" ("teamId", "lang", "entries") values ($1, $2, $3)`,
        [row.teamId, LANG, JSON.stringify(row.entries)],
      );
    }
    await cleanup();
  };
});
afterAll(closeDb);

it("keeps both when two people save different entries from the same page load", async () => {
  expect((await patch(A, { ...A, note: "first" })).status).toBe(200);
  expect((await patch(B, { ...B, confidence: "high" })).status).toBe(200);
  expect(await stored()).toEqual([{ ...A, note: "first" }, { ...B, confidence: "high" }]);
});

it("refuses a save over someone else's change to the same entry, and says what it is now", async () => {
  const theirs = { ...B, alias: "throll" };
  await patch(B, theirs);
  const response = await patch(B, { ...B, alias: "thrall" });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ stored: theirs });
  expect(await stored()).toEqual([A, theirs]);
});

it("adds, removes, and answers 400 to a duplicate or an empty edit", async () => {
  const added: LexiconEntry = { grapheme: "Mulgore", alias: "MULL-gore", confidence: "check" };
  expect((await patch(null, added)).status).toBe(200);
  expect((await patch(A, null)).status).toBe(200);
  expect(await stored()).toEqual([B, added]);
  expect((await patch(null, { ...B, grapheme: "THRALL" })).status).toBe(400);
  expect((await patch(null, null)).status).toBe(400);
});
