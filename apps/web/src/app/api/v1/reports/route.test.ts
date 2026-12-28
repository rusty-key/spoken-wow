/**
 * Reports over the text API, with real tokens and only grants mocked.
 *
 * Needs DATABASE_URL and migrations applied. The quest line is made here, under a quest id far
 * past any real one.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Grant } from "@/lib/permissions";

const viewer = vi.hoisted(() => ({ grants: [] as Grant[] }));

vi.mock("@/lib/grants/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/grants/store")>()),
  viewerOf: async (session: { user: { role?: string | null } }) => ({ role: session.user.role, grants: viewer.grants }),
}));

import { closeDb } from "@/lib/db";
import { asSystem, testUser } from "@/lib/teams/testing";
import type { ReportItem } from "@/lib/text-api/reports";
import { LANG } from "@/lib/text-api/testing";
import { createToken } from "@/lib/tokens/store";

import { POST as resolve } from "./[id]/resolve/route";
import { GET as getOne } from "./[id]/route";
import { GET } from "./route";

const BASE = "https://example.com/api/v1/reports";
const quest = 2_000_000_000 - Math.floor(Math.random() * 1_000_000);
const lineId = `q:${quest}:complete`;
const TEXT: Grant = { lang: LANG, capability: "text" };
const EDIT: Grant = { lang: LANG, capability: "edit" };

let user: string;

async function token(access: "read" | "write" = "write") {
  return (await createToken({ userId: user, lang: LANG, access, generate: false, label: "agent", expiresAt: new Date(Date.now() + 86_400_000) }))
    .token;
}

async function report(over: { queue?: string; lang?: string; text?: string | null; locale?: string } = {}) {
  const { queue = "text", lang = LANG, text = "다른 말.", locale = LANG } = over;
  const fields = { build: "1.15.7/70450", locale, quest: String(quest), event: "complete", title: "Test" };
  const { rows } = await asSystem.query<{ id: string }>(
    `insert into "report" ("source", "lang", "lineId", "target", "category", "body", "context", "queue", "teamId", "name", "email")
     values ('quests', $1, $2, $2, $3, 'Not what the game says.', $4::jsonb, $5, team_of_lang($1), 'Secret Reporter', 'secret@example.invalid')
     returning "id"`,
    [lang, lineId, queue === "text" ? "wrong_text" : "pronunciation", JSON.stringify({ fields, text }), queue],
  );
  return Number(rows[0].id);
}

const request = (auth: string, path = "", body?: unknown) =>
  new Request(`${BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const at = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
const one = async (auth: string, id: number) => getOne(request(auth, `/${id}`), at(id));
const answer = async (auth: string, id: number, body: unknown) => resolve(request(auth, `/${id}/resolve`, body), at(id));
const list = async (auth: string) =>
  ((await (await GET(request(auth, `?lineId=${lineId}`))).json()) as { items: ReportItem[] }).items.map((item) => item.id);

async function status(id: number) {
  const { rows } = await asSystem.query<{ status: string }>(`select "status" from "report" where "id" = $1`, [id]);
  return rows[0].status;
}

async function clear() {
  await asSystem.query(`delete from "report" where "lineId" = $1`, [lineId]);
  await asSystem.query(`delete from "contribution" where "key" like $1`, [`${quest}:%`]);
  await asSystem.query(`delete from "quest_line" where "questId" = $1`, [quest]);
}

beforeEach(async () => {
  const created = await testUser("test-reports-api");
  user = created.id;
  viewer.grants = [TEXT, EDIT];
  await clear();
  for (const [lang, text] of [["enUS", "Hello."], [LANG, "안녕."]]) {
    await asSystem.query(
      `insert into "quest_line"
         ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText", "localeText")
       values ($1, 0, $2, 1, true, 'extracted', 'complete', $3, $4, $5, 'Hello.', $6)`,
      [lineId, lang, quest, `${quest}-complete`, text, lang === "enUS" ? null : text],
    );
  }
  return async () => {
    await asSystem.query(`delete from "activity" where "actorId" = $1`, [user]);
    await clear();
    await created.cleanup();
  };
});

afterAll(closeDb);

describe("GET /api/v1/reports", () => {
  it("lists only the queues the owner works, in the token's language", async () => {
    const [text, audio] = [await report(), await report({ queue: "audio" })];
    const other = await report({ lang: "deDE" });
    const auth = await token("read");
    expect(await list(auth)).toEqual([text, audio]);
    expect((await one(auth, other)).status).toBe(404);

    viewer.grants = [TEXT];
    expect(await list(auth)).toEqual([text]);
    expect((await one(auth, audio)).status).toBe(404);
    viewer.grants = [EDIT, { lang: LANG, capability: "regenerate" }];
    expect(await list(auth)).toEqual([audio]);
    viewer.grants = [{ lang: LANG, capability: "regenerate" }];
    expect((await GET(request(auth))).status).toBe(403);
  });

  it("pages, filters, and refuses what it does not know", async () => {
    const ids = [await report(), await report({ queue: "audio" })];
    const auth = await token("read");
    const page = (await (await GET(request(auth, `?lineId=${lineId}&limit=1`))).json()) as { items: ReportItem[]; nextCursor: string };
    expect([page.items.map((item) => item.id), page.nextCursor]).toEqual([[ids[0]], String(ids[0])]);
    const audio = (await (await GET(request(auth, `?lineId=${lineId}&category=pronunciation&status=open&section=quests`))).json()) as typeof page;
    expect(audio.items.map((item) => item.id)).toEqual([ids[1]]);
    for (const query of ["?status=new", "?category=x", "?section=x", "?lang=deDE"]) {
      expect((await GET(request(auth, query))).status, query).toBe(400);
    }
  });

  it("sets the report's text against ours, and never says who sent it", async () => {
    const body = await (await one(await token("read"), await report())).text();
    expect(JSON.parse(body)).toMatchObject({
      report: { lineId, comment: "Not what the game says.", game: { text: "다른 말." } },
      text: { kind: "correction", wordings: [{ lineId, variant: 0, text: "안녕." }], contribution: null },
    });
    expect(body).not.toMatch(/secret/i);
  });

  it("offers no text from a client in another language", async () => {
    const id = await report({ locale: "deDE" });
    expect(await (await one(await token("read"), id)).json()).toMatchObject({ text: { kind: "none" } });
    expect((await answer(await token(), id, { as: "fix" })).status).toBe(409);
  });
});

describe("POST /api/v1/reports/{id}/resolve", () => {
  it("sets a status, and reopens", async () => {
    const id = await report();
    const response = await answer(await token(), id, { status: "not_an_issue" });
    expect(response.status).toBe(200);
    expect(await response.text()).not.toMatch(/secret/i);
    expect(await status(id)).toBe("not_an_issue");
    expect((await answer(await token(), id, { status: "open" })).status).toBe(200);
    expect(await status(id)).toBe("open");
  });

  it("accepts the report's text as a fix, and answers it fixed", async () => {
    const id = await report();
    expect((await answer(await token(), id, { as: "new" })).status).toBe(409);
    expect(await status(id)).toBe("open");

    const response = await answer(await token(), id, { as: "fix" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ report: { status: "fixed" }, contribution: { status: "accepted" } });
    const { rows } = await asSystem.query<{ text: string }>(
      `select "text" from "quest_line" where "lineId" = $1 and "lang" = $2 and "isCurrent"`,
      [lineId, LANG],
    );
    expect(rows[0].text).toBe("다른 말.");
  });

  it("does not put accepted text back over a later edit", async () => {
    const id = await report();
    const auth = await token();
    expect((await answer(auth, id, { as: "fix" })).status).toBe(200);
    await asSystem.query(`update "quest_line" set "text" = '고친 말.' where "lineId" = $1 and "lang" = $2 and "isCurrent"`, [lineId, LANG]);
    expect((await answer(auth, id, { as: "fix" })).status).toBe(409);
    const { rows } = await asSystem.query(`select "text" from "quest_line" where "lineId" = $1 and "lang" = $2 and "isCurrent"`, [lineId, LANG]);
    expect(rows).toEqual([{ text: "고친 말." }]);
  });

  it("lets a team's edit close its audio report but not write our text", async () => {
    const [text, audio] = [await report(), await report({ queue: "audio" })];
    const auth = await token();
    viewer.grants = [EDIT, { lang: LANG, capability: "regenerate" }];
    expect((await answer(auth, text, { status: "fixed" })).status).toBe(404);
    expect((await answer(auth, audio, { as: "fix" })).status).toBe(403);
    expect((await answer(auth, audio, { status: "fixed" })).status).toBe(200);
    expect([await status(text), await status(audio)]).toEqual(["open", "fixed"]);
  });

  it("refuses a read-only token and a malformed request", async () => {
    const id = await report();
    expect((await answer(await token("read"), id, { status: "fixed" })).status).toBe(403);
    const auth = await token();
    for (const body of [{}, { status: "done" }, { status: "fixed", as: "fix" }, { as: "x" }, { as: "wording", drops: [] }, { state: "fixed" }]) {
      expect((await answer(auth, id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await status(id)).toBe("open");
  });
});
