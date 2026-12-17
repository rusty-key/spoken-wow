/** Needs DATABASE_URL, migrations and the quests corpus; the session is mocked. */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const tools = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("oggenc", ["--version"]).status === 0;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "import-route-"));
process.env.SPOKEN_QUESTS_AUDIO_HISTORY = path.join(root, "audio-history");

const who = vi.hoisted(() => ({ id: "" }));
vi.mock("@/lib/session", () => ({
  currentSession: async () => ({ user: { id: who.id, role: "member" } }),
}));

const { closeDb } = await import("@/lib/db");
const { fileIndex } = await import("@/lib/audio");
const { asSystem, plainTeam, testUser } = await import("@/lib/teams/testing");
const { forgetTeams } = await import("@/lib/teams/store");
const { POST: upload } = await import("./route");
const { POST: check } = await import("./check/route");
const { POST: start } = await import("./start/route");

const LANG = "enUS";
let team: string;
let file: string;
let admin: Awaited<ReturnType<typeof testUser>>;
let stranger: Awaited<ReturnType<typeof testUser>>;

const json = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });

function form(data: Buffer, fields: Record<string, string>): RequestInit {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  body.set("audio", new File([new Uint8Array(data)], "clip.ogg"));
  return { method: "POST", body };
}

function clip(): Buffer {
  const out = path.join(root, `clip-${Math.random().toString(16).slice(2)}.ogg`);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", "libvorbis", "-ac", "1", out]);
  return fs.readFileSync(out);
}

beforeAll(async () => {
  team = await plainTeam(LANG);
  const index = [...(await fileIndex(LANG)).keys()];
  file = index[Math.floor(Math.random() * index.length)];
  admin = await testUser("test-import-admin");
  stranger = await testUser("test-import-stranger");
  await asSystem.query(
    `insert into "team_member" ("teamId", "userId", "lang", "capability", "grantedBy") values ($1, $2, $3, 'admin', $2)`,
    [team, admin.id, LANG],
  );
  forgetTeams();
});

afterEach(async () => {
  await asSystem.query(`update "team" set "ownStorage" = false where "id" = $1`, [team]);
  await asSystem.query(`delete from "take" where "file" = $1 and "lang" = $2`, [file, LANG]);
  await asSystem.query(`delete from "activity" where "actorId" = any($1)`, [[admin.id, stranger.id]]);
});

afterAll(async () => {
  await asSystem.query(`delete from "team_member" where "userId" = $1`, [admin.id]);
  await admin.cleanup();
  await stranger.cleanup();
  fs.rmSync(root, { recursive: true, force: true });
  await closeDb();
});

describe("the import routes", () => {
  it("answer 403 to somebody who does not administer the language", async () => {
    who.id = stranger.id;
    expect((await start(new Request(`http://x/api/import/quests/start?lang=${LANG}`, json({ pack: "p", clips: 1 })))).status).toBe(403);
    expect((await check(new Request(`http://x/api/import/quests/check?lang=${LANG}`, json({ items: [] })))).status).toBe(403);
  });

  it("refuses while own storage has no bucket", async () => {
    who.id = admin.id;
    await asSystem.query(`update "team" set "ownStorage" = true where "id" = $1`, [team]);
    forgetTeams();
    const answer = await start(new Request(`http://x/api/import/quests/start?lang=${LANG}`, json({ pack: "p", clips: 1 })));
    expect(answer.status).toBe(409);
  });

  it("checks a batch of clips", async () => {
    who.id = admin.id;
    const answer = await check(
      new Request(`http://x/api/import/quests/check?lang=${LANG}`, json({ items: [{ file, sha256: "a".repeat(64), modifiedAt: Date.now() }] })),
    );
    expect(await answer.json()).toEqual({ verdicts: ["import"] });
  });

  it("refuses a check of more than a thousand clips", async () => {
    who.id = admin.id;
    const items = Array.from({ length: 1001 }, () => ({ file, sha256: "a".repeat(64), modifiedAt: 0 }));
    expect((await check(new Request(`http://x/api/import/quests/check?lang=${LANG}`, json({ items })))).status).toBe(400);
  });

  it.skipIf(!tools)("imports a clip under its import", async () => {
    who.id = admin.id;
    const { importId } = await (await start(new Request(`http://x/api/import/quests/start?lang=${LANG}`, json({ pack: "SpokenQuestsAudioShared", clips: 1 })))).json();
    const answer = await upload(
      new Request(`http://x/api/import/quests?lang=${LANG}`, form(clip(), { file, modifiedAt: String(Date.now()), importId })),
    );
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ verdict: "import", version: 1 });
  });

  it("refuses an upload with no import", async () => {
    who.id = admin.id;
    const answer = await upload(new Request(`http://x/api/import/quests?lang=${LANG}`, form(Buffer.from("x"), { file, modifiedAt: "1", importId: "nope" })));
    expect(answer.status).toBe(400);
  });

  it("refuses a clip over 10 MB", async () => {
    who.id = admin.id;
    const answer = await upload(
      new Request(`http://x/api/import/quests?lang=${LANG}`, form(Buffer.alloc(10 * 1024 * 1024 + 1), { file, modifiedAt: "1", importId: "00000000-0000-4000-8000-000000000001" })),
    );
    expect(answer.status).toBe(400);
  });
});
