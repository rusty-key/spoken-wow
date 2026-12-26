/**
 * A places take across a language's teams: a request hears the team it acts in, and naming any
 * other team is a 404. An address naming no team plays to anyone, as the public report pages need.
 * No session.
 *
 * Needs DATABASE_URL and migrations through 0118 applied.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_GAME } from "@/lib/game";
import type { Lang } from "@/lib/lang";

vi.mock("@/lib/session", () => ({ currentSession: async () => null }));

const { closeDb } = await import("@/lib/db");
const { memoryBlobs, useArchiveForTests } = await import("@/lib/blobs/store");
const { baseCatalogue } = await import("@/lib/places/catalogue");
const { asTeam } = await import("@/lib/teams/acting");
const { forgetTeams } = await import("@/lib/teams/store");
const { asSystem, dropLang, dropTeam, newTeamIn, systemRows, uniqueLang } = await import("@/lib/teams/testing");
const { forgetLanguages, loadLanguages } = await import("@/lib/languages/catalogue");
const { createFixtures } = await import("@/lib/text-api/testing");
const { GET } = await import("./[...path]/route");

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

let lang: Lang;
let otherLang: Lang;
let a: string;
let b: string;
let c: string;
let slugs: Map<string, string>;
let shared: { id: string; file: string };
let onlyA: { id: string; file: string };
let restore: () => void;
let fx: Awaited<ReturnType<typeof createFixtures>>;

async function take(team: string, line: { id: string; file: string }, sha: string) {
  await asSystem.query(
    `insert into "take" ("teamId", "source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes",
                         "createdAt", "sha256", "archiveFile")
     values ($1, 'places', $2, $3, $4, 1, true, 'generated', 100, now(), $5, 'v1.mp3')`,
    [team, lang, line.file, line.id, sha],
  );
}

beforeEach(async () => {
  restore = useArchiveForTests(memoryBlobs(), "r2");
  fx = await createFixtures(DEFAULT_GAME);
  lang = await uniqueLang();
  otherLang = await uniqueLang();
  await asSystem.query(`update "language" set "enabled" = true where "code" = $1`, [lang]);
  forgetLanguages();
  await loadLanguages();
  a = await newTeamIn(lang, true, "test-hear-a");
  b = await newTeamIn(lang, false, "test-hear-b");
  c = await newTeamIn(otherLang, true, "test-hear-c");
  const rows = await systemRows<{ id: string; slug: string }>(`select "id", "slug" from "team" where "id" = any($1)`, [
    [a, b, c],
  ]);
  slugs = new Map(rows.map((row) => [row.id, row.slug]));
  const entries = await baseCatalogue(lang);
  [shared, onlyA] = [fx.zone, fx.subzone].map((id) => {
    const entry = entries.find((e) => e.id === id)!;
    return { id: entry.id, file: entry.file };
  });
  await take(a, shared, SHA_A);
  await take(b, shared, SHA_B);
  await take(a, onlyA, SHA_A);
});

afterEach(async () => {
  restore();
  await asSystem.query(`delete from "take" where "teamId" = any($1)`, [[a, b, c]]);
  for (const team of [b, a, c]) await dropTeam(team);
  await dropLang(lang);
  await dropLang(otherLang);
  await fx.remove();
  forgetTeams();
});

afterAll(closeDb);

function get(line: { file: string }, team?: string): Promise<Response> {
  const path = `${line.file}.mp3`;
  return GET(new Request(`https://example.com/api/places/audio/${path}?lang=${lang}${team ? `&team=${team}` : ""}`), {
    params: Promise.resolve({ path: path.split("/") }),
  });
}

describe("GET /api/places/audio across teams", () => {
  it("plays the take of the team the request acts in, kept out of shared caches", async () => {
    const theirs = await asTeam(lang, b, () => get(shared, slugs.get(b)));
    expect(theirs.status).toBe(302);
    expect(theirs.headers.get("location")).toBe(`https://archive.test/takes/${SHA_B}`);
    expect(theirs.headers.get("cache-control")).toBe("private, no-cache");

    const core = await asTeam(lang, a, () => get(shared));
    expect(core.headers.get("location")).toBe(`https://archive.test/takes/${SHA_A}`);
  });

  it("is a 404 for another team the address names, the core one included", async () => {
    expect((await asTeam(lang, a, () => get(shared, slugs.get(b)))).status).toBe(404);
    expect((await get(shared, slugs.get(b))).status).toBe(404);
  });

  it("plays an address naming no team to anyone: a member their own take, an outsider the core one's", async () => {
    const member = await asTeam(lang, b, () => get(shared));
    expect(member.headers.get("location")).toBe(`https://archive.test/takes/${SHA_B}`);
    const outsider = await get(shared);
    expect(outsider.status).toBe(302);
    expect(outsider.headers.get("location")).toBe(`https://archive.test/takes/${SHA_A}`);
  });

  it("answers an unknown slug, or a team of another language, with 404", async () => {
    for (const slug of ["nope", slugs.get(c)!]) {
      const response = await asTeam(lang, a, () => get(shared, slug));
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: `no team ${slug} voices ${lang}` });
    }
  });
});
