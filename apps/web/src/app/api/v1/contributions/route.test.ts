/**
 * Contributions over the text API, with real tokens and only grants mocked.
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
import type { ContributionItem } from "@/lib/text-api/contributions";
import { createNarratedFixtures, LANG, type NarratedFixtures } from "@/lib/text-api/testing";
import { createToken } from "@/lib/tokens/store";

import { POST as answerPage } from "./[id]/page/route";
import { POST as resolve } from "./[id]/resolve/route";
import { GET as getOne } from "./[id]/route";
import { POST as resolveAll } from "./resolve/route";
import { GET } from "./route";

const BASE = "https://example.com/api/v1/contributions";
const tag = `test-${Math.random().toString(36).slice(2, 10)}`;
const quest = 2_000_000_000 - Math.floor(Math.random() * 1_000_000);
const lineId = `q:${quest}:complete`;

let user: string;

async function token(access: "read" | "write" = "write") {
  return (await createToken({ userId: user, lang: LANG, access, generate: false, label: "agent", expiresAt: new Date(Date.now() + 86_400_000) }))
    .token;
}

async function contribution(over: { source?: string; locale?: string; text?: string; meta?: object; status?: string } = {}) {
  const { source = "places", locale = LANG, text = "Words.", meta = {}, status = "new" } = over;
  const { rows } = await asSystem.query<{ id: number }>(
    `insert into "contribution" ("source", "key", "locale", "build", "text", "meta", "raw", "dedup", "ip", "name", "email", "status")
     values ($1, '123', $2, '1.15.7/70450', $3, $4::jsonb, 'raw', $5, $6, 'Secret Sender', 'secret@example.invalid', $7)
     returning "id"`,
    [source, locale, text, JSON.stringify(meta), `${tag}-${Math.random()}`, tag, status],
  );
  return Number(rows[0].id);
}

const correction = (text = "다른 말.") =>
  contribution({ source: "quests", text, meta: { quest: String(quest), event: "complete", title: "Test" } });

const request = (auth: string, path = "", body?: unknown) =>
  new Request(`${BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const at = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
const one = async (auth: string, id: number) => getOne(request(auth, `/${id}`), at(id));
const answer = async (auth: string, id: number, body: unknown) => resolve(request(auth, `/${id}/resolve`, body), at(id));

async function stored(id: number) {
  const { rows } = await asSystem.query(`select "status", "text", "rejectReason", "resolvedBy" from "contribution" where "id" = $1`, [id]);
  return rows[0];
}

async function spoken() {
  const { rows } = await asSystem.query<{ text: string }>(
    `select "text" from "quest_line" where "lineId" = $1 and "lang" = $2 and "isCurrent"`,
    [lineId, LANG],
  );
  return rows[0].text;
}

async function clear() {
  await asSystem.query(`delete from "contribution" where "ip" = $1`, [tag]);
  await asSystem.query(`delete from "quest_line" where "questId" = $1`, [quest]);
}

beforeEach(async () => {
  const created = await testUser("test-contributions-api");
  user = created.id;
  viewer.grants = [{ lang: LANG, capability: "text" }];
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

describe("GET /api/v1/contributions", () => {
  it("lists the token's language in id order, and pages after a cursor", async () => {
    const ids = [await contribution(), await contribution(), await contribution()];
    const other = await contribution({ locale: "deDE" });
    const auth = await token("read");
    const page = (await (await GET(request(auth, `?cursor=${ids[0] - 1}&limit=2`))).json()) as { items: ContributionItem[]; nextCursor: string };
    expect(page.items.map((item) => item.id)).toEqual(ids.slice(0, 2));
    const rest = (await (await GET(request(auth, `?cursor=${page.nextCursor}`))).json()) as typeof page;
    expect(rest.items.map((item) => item.id)).toEqual([ids[2]]);
    expect(rest.nextCursor).toBeNull();
    expect((await one(auth, other)).status).toBe(404);
  });

  it("filters by status and section, and refuses what it does not know", async () => {
    const waiting = await correction();
    await contribution();
    const auth = await token("read");
    const { items } = (await (await GET(request(auth, `?cursor=${waiting - 1}&status=new&section=quests`))).json()) as { items: ContributionItem[] };
    expect(items.map((item) => item.id)).toEqual([waiting]);
    for (const query of ["?status=maybe", "?section=bosses", "?lang=deDE", "?cursor=x", "?limit=0"]) {
      expect((await GET(request(auth, query))).status, query).toBe(400);
    }
  });

  it("says what a correction would change, and never who sent it", async () => {
    const response = await one(await token("read"), await correction());
    const body = await response.text();
    expect(JSON.parse(body).contribution).toMatchObject({
      kind: "correction",
      englishText: "Hello.",
      wordings: [{ lineId, variant: 0, text: "안녕." }],
      closest: 0,
    });
    expect(body).not.toMatch(/secret/i);
  });

  it("shows what the line speaks now, over what the game prints", async () => {
    await asSystem.query(`update "quest_line" set "text" = '고친 안녕.' where "lineId" = $1 and "lang" = $2`, [lineId, LANG]);
    const { contribution: item } = (await (await one(await token("read"), await correction())).json()) as { contribution: ContributionItem };
    expect(item.wordings).toEqual([{ lineId, variant: 0, text: "고친 안녕.", printed: "안녕." }]);
  });

  it("answers a cursor past every id with an empty page", async () => {
    const response = await GET(request(await token("read"), "?cursor=9999999999"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ items: [], nextCursor: null });
  });

  it("says why a line waits on an admin", async () => {
    const id = await contribution({ source: "quests", text: "안녕, 친구.", meta: {} });
    const { contribution: item } = (await (await one(await token("read"), id)).json()) as { contribution: ContributionItem };
    expect(item).toMatchObject({ kind: "new", quest: "gossip", waiting: { kind: "no-npc" } });
  });

  it("needs text, not a team's grant", async () => {
    const auth = await token("read");
    viewer.grants = [{ lang: LANG, capability: "regenerate" }, { lang: LANG, capability: "edit" }];
    expect((await GET(request(auth))).status).toBe(403);
  });
});

describe("POST /api/v1/contributions/{id}/resolve", () => {
  it("accepts with an edit, as the token's owner", async () => {
    const id = await contribution();
    const response = await answer(await token(), id, { status: "accepted", text: "Better words." });
    expect(response.status).toBe(200);
    expect(await response.text()).not.toMatch(/secret/i);
    expect(await stored(id)).toMatchObject({ status: "accepted", text: "Better words.", resolvedBy: user });
    expect((await answer(await token(), id, { status: "accepted" })).status).toBe(409);
  });

  it("rejects with a reason, and reopens", async () => {
    const id = await contribution();
    expect((await answer(await token(), id, { status: "rejected", reason: "English" })).status).toBe(200);
    expect(await stored(id)).toMatchObject({ status: "rejected", rejectReason: "English" });
    expect((await answer(await token(), id, { status: "new" })).status).toBe(200);
    expect(await stored(id)).toMatchObject({ status: "new", rejectReason: null });
  });

  it("replaces our text only when told to", async () => {
    const id = await correction();
    const refused = await answer(await token(), id, { status: "accepted" });
    expect(refused.status).toBe(409);
    expect((await refused.json()).kind).toBe("correction");
    expect(await spoken()).toBe("안녕.");
    expect((await stored(id)).status).toBe("new");

    expect((await answer(await token(), id, { status: "accepted", as: "fix", lineId, variant: 0 })).status).toBe(200);
    expect(await spoken()).toBe("다른 말.");
    expect((await stored(id)).status).toBe("accepted");
  });

  it("puts the player's text back when an edited fix is refused", async () => {
    const id = await correction();
    const body = { status: "accepted", as: "fix", text: "고친 말.", lineId: "q:1:accept", variant: 0 };
    expect((await answer(await token(), id, body)).status).toBe(409);
    expect(await stored(id)).toMatchObject({ status: "new", text: "다른 말." });
  });

  it("judges an edit by its own words, not the player's", async () => {
    const id = await correction("안녕.");
    const edit = { status: "accepted", text: "고친 말." };
    expect((await answer(await token(), id, edit)).status).toBe(409);
    expect(await stored(id)).toMatchObject({ status: "new", text: "안녕." });
    expect((await answer(await token(), id, { ...edit, as: "fix" })).status).toBe(200);
    expect(await spoken()).toBe("고친 말.");
  });

  it("refuses a fix where there is nothing to fix", async () => {
    expect((await answer(await token(), await contribution(), { status: "accepted", as: "fix" })).status).toBe(409);
  });

  it("refuses a malformed request before anything is written", async () => {
    const id = await correction();
    const auth = await token();
    for (const body of [
      {},
      { status: "maybe" },
      { status: "accepted", reason: "x" },
      { status: "rejected", text: "x" },
      { status: "accepted", as: "fix", variant: 0 },
      { status: "accepted", split: "m" },
      { status: "accepted", as: "fix", split: "x" },
      { status: "accepted", bookMatch: {} },
      { status: "accepted", txt: "x" },
    ]) {
      expect((await answer(auth, id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await stored(id)).status).toBe("new");
  });

  it("refuses a read-only token, and another language's row", async () => {
    const id = await contribution();
    expect((await answer(await token("read"), id, { status: "accepted" })).status).toBe(403);
    const other = await contribution({ locale: "deDE" });
    expect((await answer(await token(), other, { status: "accepted" })).status).toBe(404);
    expect((await stored(other)).status).toBe("new");
  });
});

describe("a book page with no text yet", () => {
  let f: NarratedFixtures;

  beforeEach(async () => {
    f = await createNarratedFixtures("classic");
    return () => f.remove();
  });

  async function page(text: string) {
    const id = await contribution({ source: "readables", text, meta: { book: tag, number: "1" } });
    await asSystem.query(`update "contribution" set "matchLineId" = $2 where "id" = $1`, [id, f.page.lineId]);
    return id;
  }

  const versions = async () =>
    (await asSystem.query(`select 1 from "book_line" where "lineId" = $1 and "lang" = $2`, [f.page.lineId, LANG])).rows.length;

  it("takes one of two texts accepted at once", async () => {
    const ids = [await page("첫 번째."), await page("두 번째.")];
    const auth = await token();
    const statuses = await Promise.all(ids.map(async (id) => (await answer(auth, id, { status: "accepted" })).status));
    expect(statuses.sort()).toEqual([200, 409]);
    expect(await versions()).toBe(1);
  });

  it("is not overwritten by an edit of the text it took", async () => {
    const auth = await token();
    expect((await answer(auth, await page("첫 번째."), { status: "accepted" })).status).toBe(200);
    expect((await answer(auth, await page("첫 번째."), { status: "accepted", text: "두 번째." })).status).toBe(409);
    expect(await versions()).toBe(1);
  });
});

describe("a hand-in's words sent under the next quest", () => {
  const before = quest - 1;
  const crate = quest;

  beforeEach(async () => {
    await asSystem.query(
      `insert into "quest_line"
         ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText", "localeText")
       values ($1, 0, $2, 1, true, 'extracted', 'complete', $3, $1, '뚜껑을 엽니다.', 'The lid opens.', '뚜껑을 엽니다.')`,
      [`q:${before}:complete`, LANG, before],
    );
    for (const [ord, id] of [`q:${before}:complete`, `q:${quest}:accept`].entries()) {
      await asSystem.query(
        `insert into "quest_line_speaker"
           ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "voice")
         values ($1, 0, 'enUS', $2, 'gameobject', $3, 'Crate', 'human', 'male', 'human-male')`,
        [id, quest - ord, crate],
      );
    }
    return async () => {
      await asSystem.query(`delete from "quest_line_speaker" where "npcId" = $1`, [crate]);
      await asSystem.query(`delete from "quest_line" where "questId" = $1`, [before]);
    };
  });

  it("is refused however it is accepted, and can be rejected", async () => {
    const meta = { quest: String(quest), event: "complete", title: "Test", kind: "gameobject", npc: `${crate} Crate` };
    const id = await contribution({ source: "quests", text: "뚜껑을 엽니다.", meta });
    const auth = await token();
    const refused = expect.stringContaining("another quest");
    const many = await resolveAll(request(auth, "/resolve", { ids: [id], status: "accepted" }));
    expect((await many.json()).results).toEqual([{ id, ok: false, error: refused }]);
    for (const as of ["new", "fix", "wording"]) {
      const response = await answer(auth, id, { status: "accepted", as });
      expect(response.status, as).toBe(409);
      expect((await response.json()).error, as).toEqual(refused);
    }
    expect((await stored(id)).status).toBe("new");
    expect((await answer(auth, id, { status: "rejected" })).status).toBe(200);
  });
});

describe("POST /api/v1/contributions/resolve", () => {
  it("answers each id in order, leaving corrections and other languages alone", async () => {
    const [plain, changed, other] = [await contribution(), await correction(), await contribution({ locale: "deDE" })];
    const response = await resolveAll(request(await token(), "/resolve", { ids: [changed, plain, other], status: "accepted" }));
    expect(response.status).toBe(200);
    expect((await response.json()).results).toEqual([
      { id: changed, ok: false, error: expect.stringContaining("fix") },
      { id: plain, ok: true },
      { id: other, ok: false, error: "unknown contribution" },
    ]);
    expect((await stored(changed)).status).toBe("new");
    expect((await stored(other)).status).toBe("new");
  });

  it("rejects corrections too, and refuses a bad list", async () => {
    const id = await correction();
    const auth = await token();
    expect((await (await resolveAll(request(auth, "/resolve", { ids: [id], status: "rejected", reason: "typo" }))).json()).results).toEqual([
      { id, ok: true },
    ]);
    expect(await stored(id)).toMatchObject({ status: "rejected", rejectReason: "typo" });
    for (const ids of [[], ["x"], Array.from({ length: 201 }, (_, i) => i + 1)]) {
      expect((await resolveAll(request(auth, "/resolve", { ids, status: "rejected" }))).status).toBe(400);
    }
  });
});

describe("POST /api/v1/contributions/{id}/page", () => {
  it("records a new book, and clears it", async () => {
    const id = await contribution({ source: "readables", meta: { book: tag, number: "1" } });
    const auth = await token();
    const set = (body: unknown) => answerPage(request(auth, `/${id}/page`, body), at(id));
    expect(await (await set({ newBook: true })).json()).toMatchObject({ match: { kind: "new-book", via: "moderator" } });
    expect((await set({ clear: true })).status).toBe(200);
    expect((await set({ page: 3 })).status).toBe(400);
    expect((await set({ lineId: "b:1999999999" })).status).toBe(400);
  });
});
