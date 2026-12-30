/**
 * The bosses search across a language's teams: a request sees the team it acts in, and any
 * other team, the core one included, is a 404, as it is for somebody in none of them. No session. The
 * language is given a story for one boss, since a boss with none reads stale whatever plays.
 *
 * Needs DATABASE_URL and migrations through 0118 applied.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_GAME } from "@/lib/game";
import type { Lang } from "@/lib/lang";

vi.mock("@/lib/session", () => ({ currentSession: async () => null }));
// Past Backstage's door, as a maintainer of some other language: still not one who works in these.
vi.mock("@/lib/backstage", () => ({ backstageDenied: async () => null }));

const { closeDb } = await import("@/lib/db");
const { baseCatalogue } = await import("@/lib/bosses/catalogue");
const { asTeam } = await import("@/lib/teams/acting");
const { forgetTeams } = await import("@/lib/teams/store");
const { asSystem, dropLang, dropTeam, newTeamIn, systemRows, uniqueLang } = await import("@/lib/teams/testing");
const { forgetLanguages, loadLanguages } = await import("@/lib/languages/catalogue");
const { createFixtures } = await import("@/lib/text-api/testing");
const { GET } = await import("./route");

let lang: Lang;
let a: string;
let b: string;
let slug: string;
let boss: { id: string; file: string };
let fx: Awaited<ReturnType<typeof createFixtures>>;

beforeEach(async () => {
  fx = await createFixtures(DEFAULT_GAME);
  lang = await uniqueLang();
  await asSystem.query(`update "language" set "enabled" = true where "code" = $1`, [lang]);
  forgetLanguages();
  await loadLanguages();
  a = await newTeamIn(lang, true, "test-pickb-a");
  b = await newTeamIn(lang, false, "test-pickb-b");
  [{ slug }] = await systemRows<{ slug: string }>(`select "slug" from "team" where "id" = $1`, [b]);
  const first = (await baseCatalogue(lang)).find((entry) => entry.id === fx.boss.lineId)!;
  boss = { id: first.id, file: first.file };
  await asSystem.query(
    `insert into "boss_line" ("bossId", "lang", "version", "isCurrent", "origin", "text") values ($1, $2, 1, true, 'rewritten', 'A story.')`,
    [first.bossId, lang],
  );
  await asSystem.query(
    `insert into "take" ("teamId", "source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes",
                         "credits", "voice", "modelId", "spokenHash", "archiveFile", "sha256")
     values ($1, 'bosses', $2, $3, $4, 1, true, 'generated', 100, 42, 'secret-voice', 'secret-model',
             'secret-hash', 'secret-archive.mp3', 'secret-sha')`,
    [b, lang, boss.file, boss.id],
  );
});

afterEach(async () => {
  await asSystem.query(`delete from "take" where "teamId" = any($1)`, [[a, b]]);
  await asSystem.query(`delete from "boss_line" where "lang" = $1`, [lang]);
  for (const team of [b, a]) await dropTeam(team);
  await dropLang(lang);
  await fx.remove();
  forgetTeams();
});

afterAll(closeDb);

describe("GET /api/bosses/search across teams", () => {
  const ask = (team?: string) =>
    GET(
      new Request(
        `https://example.com/api/bosses/search?lang=${lang}&line=${encodeURIComponent(boss.id)}${team ? `&team=${team}` : ""}`,
      ),
    );

  it("answers the team the request acts in with its own take", async () => {
    const response = await asTeam(lang, b, () => ask(slug));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { lines: { state: string; take: unknown }[] };
    expect(body.lines).toEqual([expect.objectContaining({ take: expect.objectContaining({ version: 1 }) })]);
  });

  it("is a 404 for another team, the core one included, and for somebody in none", async () => {
    expect((await asTeam(lang, b, () => ask())).status).toBe(404);
    expect((await asTeam(lang, a, () => ask(slug))).status).toBe(404);
    expect((await ask(slug)).status).toBe(404);
    expect((await ask()).status).toBe(404);
  });
});
