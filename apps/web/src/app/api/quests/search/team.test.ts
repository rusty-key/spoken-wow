/**
 * The quests search as another team: `?team=<slug>` marks that team's voiced files, from a
 * corpus built as that team, and shows the overrides its live takes speak. No session.
 *
 * Needs DATABASE_URL and migrations through 0118 applied.
 */
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CorpusLine } from "@/lib/corpus";
import type { Lang } from "@/lib/lang";

const viewer = vi.hoisted(() => ({ session: null as { user: { id: string; role: string } } | null }));
vi.mock("@/lib/session", () => ({ currentSession: async () => viewer.session }));
// Past Backstage's door, as a maintainer of some other language: still not one who works in these.
vi.mock("@/lib/backstage", () => ({ backstageDenied: async () => null }));

const { closeDb } = await import("@/lib/db");
const { audioRelPath } = await import("@/lib/audio");
const { corpus } = await import("@/lib/quests/catalogue");
const { asTeam } = await import("@/lib/teams/acting");
const { forgetTeams } = await import("@/lib/teams/store");
const { asSystem, dropLang, dropTeam, newTeamIn, systemRows, uniqueLang } = await import("@/lib/teams/testing");
const { forgetLanguages, loadLanguages } = await import("@/lib/languages/catalogue");
const { shapedText } = await import("@/lib/generation/files");
const { currentConfig } = await import("@/lib/generation/settings");
const { spokenHash } = await import("@/lib/generation/spoken-hash");
const { GET } = await import("./route");

let lang: Lang;
let a: string;
let b: string;
let slugs: Map<string, string>;
/** Three lines of three different files, as team B's corpus names them. */
let picked: { lineId: string; file: string; line: CorpusLine }[];

async function take(team: string, line: { lineId: string; file: string }, said: string | null = null) {
  await asSystem.query(
    `insert into "take" ("teamId", "source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes",
                         "credits", "voice", "modelId", "spokenHash", "archiveFile", "sha256")
     values ($1, 'quests', $2, $3, $4, 1, true, 'generated', 100, 42, 'secret-voice', 'secret-model', $5,
             'secret-archive.mp3', 'secret-sha')`,
    [team, lang, line.file, line.lineId, said],
  );
}

/** What an ElevenLabs take of `line` speaking `text` carries, as regenerating hashes it. */
async function hashOf(line: CorpusLine, text: string): Promise<string> {
  return spokenHash(shapedText(text, lang, line, "elevenlabs", (await currentConfig(lang)).raceTags, undefined));
}

async function override(team: string, line: { lineId: string; file: string; line: CorpusLine }, text: string) {
  await asSystem.query(
    `insert into "line_override" ("teamId", "lang", "file", "lineId", "text", "spokenHashes")
     values ($1, $2, $3, $4, $5, $6)`,
    [team, lang, line.file, line.lineId, text, [await hashOf(line.line, text)]],
  );
}

beforeEach(async () => {
  lang = await uniqueLang();
  await asSystem.query(`update "language" set "enabled" = true where "code" = $1`, [lang]);
  forgetLanguages();
  await loadLanguages();
  a = await newTeamIn(lang, true, "test-pickq-a");
  b = await newTeamIn(lang, false, "test-pickq-b");
  const rows = await systemRows<{ id: string; slug: string }>(`select "id", "slug" from "team" where "id" = any($1)`, [
    [a, b],
  ]);
  slugs = new Map(rows.map((row) => [row.id, row.slug]));

  // Lines whose id names one file alone, so a search by id answers for that file.
  const lines = (await asTeam(lang, b, () => corpus(lang))).lines;
  const filesOf = new Map<string, Set<string>>();
  const lineOf = new Map<string, CorpusLine>();
  for (const line of lines) {
    const files = filesOf.get(line.lineId) ?? new Set();
    files.add(audioRelPath(line));
    filesOf.set(line.lineId, files);
    lineOf.set(audioRelPath(line), line);
  }
  picked = [];
  const used = new Set<string>();
  for (const [lineId, files] of filesOf) {
    const [file] = files;
    if (files.size !== 1 || used.has(file)) continue;
    used.add(file);
    picked.push({ lineId, file, line: lineOf.get(file)! });
    if (picked.length === 3) break;
  }

  await take(b, picked[0], await hashOf(picked[0].line, "B's words, spoken"));
  await override(b, picked[0], "B's words, spoken");
  await take(a, picked[1]);
  await override(b, picked[2], "B's words, unfinished");
});

afterEach(async () => {
  viewer.session = null;
  for (const table of ["take", "line_override", "npc_direction_locale"]) {
    await asSystem.query(`delete from "${table}" where "teamId" = any($1)`, [[a, b]]);
  }
  for (const team of [b, a]) await dropTeam(team);
  await dropLang(lang);
  forgetTeams();
});

afterAll(closeDb);

type Row = { npcType: string; npcId: number; npcDirection?: string; lineId: string; audioPath: string; hasAudio: boolean; override: string | null; madeBy: unknown; stale: boolean };

function ask(line: { lineId: string } | null, team?: string, extra = ""): Promise<Response> {
  const at = line ? `&line=${encodeURIComponent(line.lineId)}` : "";
  return GET(new NextRequest(`https://example.com/api/quests/search?lang=${lang}${at}${team ? `&team=${team}` : ""}${extra}`));
}

async function rows(line: { lineId: string }, team?: string): Promise<{ rows: Row[]; raw: string }> {
  const response = await ask(line, team);
  expect(response.status).toBe(200);
  const raw = await response.text();
  const body = JSON.parse(raw) as { lines: Row[] };
  expect(body.lines.length).toBeGreaterThan(0);
  return { rows: body.lines, raw };
}

describe("GET /api/quests/search across teams", () => {
  it("marks the files of the team the request acts in", async () => {
    const slug = slugs.get(b)!;
    const voiced = await asTeam(lang, b, () => rows(picked[0], slug));
    expect(voiced.rows.every((row) => row.hasAudio)).toBe(true);
    expect((await asTeam(lang, b, () => rows(picked[1], slug))).rows.every((row) => !row.hasAudio)).toBe(true);
    expect((await asTeam(lang, a, () => rows(picked[1]))).rows.every((row) => row.hasAudio)).toBe(true);
  });

  it("carries the team's direction for the speaker, only to somebody who works in the language", async () => {
    const { npcType, npcId } = picked[0].line;
    await asSystem.query(
      `insert into "npc_direction_locale" ("teamId", "lang", "npcKind", "npcId", "direction") values ($1, $2, $3, $4, '[pirate accent]')`,
      [b, lang, npcType, npcId],
    );
    const directions = async () => {
      const { rows: found } = await asTeam(lang, b, () => rows(picked[0], slugs.get(b)));
      return found.filter((row) => row.npcType === npcType && row.npcId === npcId).map((row) => row.npcDirection);
    };
    expect(new Set(await directions())).toEqual(new Set([undefined]));
    viewer.session = { user: { id: "test-pickq-admin", role: "admin" } };
    expect(new Set(await directions())).toEqual(new Set(["[pirate accent]"]));
  });

  it("reads the voice filter as the team the request acts in, whose roster names the voice", async () => {
    // B alone reads orc male guards with a voice of its own.
    await asSystem.query(`insert into "voice" ("teamId", "name", "race", "gender") values ($1, 'test-bvoice', 'orc', 'male')`, [b]);
    await asSystem.query(
      `insert into "voice_assignment" ("teamId", "race", "gender", "flavor", "voice") values ($1, 'orc', 'male', 'guard', 'test-bvoice')
       on conflict ("teamId", "race", coalesce("gender", ''), coalesce("flavor", '')) do update set "voice" = excluded."voice"`,
      [b],
    );
    const response = await asTeam(lang, b, () => ask(null, slugs.get(b), "&voice=test-bvoice&limit=500"));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { total: number; lines: { voice: string }[] };
    expect(body.total).toBeGreaterThan(0);
    expect(body.lines.every((line) => line.voice === "test-bvoice")).toBe(true);
  });

  it("is a 404 for another team, the core one included, and for somebody in none", async () => {
    expect((await asTeam(lang, b, () => ask(picked[0]))).status).toBe(404);
    expect((await asTeam(lang, a, () => ask(picked[0], slugs.get(b)))).status).toBe(404);
    expect((await ask(picked[0])).status).toBe(404);
    expect((await ask(picked[0], slugs.get(b))).status).toBe(404);
  });

  it("answers an unknown slug with 404", async () => {
    const response = await asTeam(lang, a, () => ask(null, "nope"));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: `no team nope voices ${lang}` });
  });
});
