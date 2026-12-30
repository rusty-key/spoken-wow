/**
 * A member removed while their request runs: it must not turn into work on Classic's text, the one
 * a caller in no team reads. The routes, grants and teams are real; only the session is mocked.
 *
 * Needs DATABASE_URL and migrations through 0175 applied.
 */
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ user: null as { id: string; role: string | null } | null }));
const request = vi.hoisted(() => ({ headers: new Headers() }));
// Next answers every headers() of one request with the same object.
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: async () => (session.user ? session : null) } } }));

import { PUT } from "@/app/api/quests/lines/text/route";
import { closeDb } from "@/lib/db";
import { GAMES, type Game } from "@/lib/game";
import { viewerOf } from "@/lib/grants/store";
import type { Lang } from "@/lib/lang";
import { can } from "@/lib/permissions";
import { currentSession } from "@/lib/session";
import { tableOf } from "@/lib/tables";

import { gameOf, ownerOf } from "./store";
import { addMember, asSystem, dropLang, dropTeam, newTeamIn, setTeamGame, systemRows, testUser, uniqueLang } from "./testing";

const LINE = "q:1999999996:accept";

let lang: Lang;
let classic: string;
let retail: string;
let u: Awaited<ReturnType<typeof testUser>>;

beforeEach(async () => {
  request.headers = new Headers();
  lang = await uniqueLang();
  classic = await newTeamIn(lang, false, "request-classic");
  retail = await newTeamIn(lang, false, "request-retail");
  await setTeamGame(retail, "retail");
  u = await testUser("test-request-team");
  session.user = { id: u.id, role: null };
  for (const game of GAMES) {
    await asSystem.query(
      `insert into ${tableOf(game, "quest_line")}
         ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName",
          "text", "originalText", "generatable")
       values ($1, 0, $2, 1, true, 'contributed', 'accept', 1999999996, 'test-request-team', 'Salve.', 'Hello.', true)`,
      [LINE, lang],
    );
  }
});

afterEach(async () => {
  for (const game of GAMES) await asSystem.query(`delete from ${tableOf(game, "quest_line")} where "lang" = $1`, [lang]);
  for (const team of [classic, retail]) await dropTeam(team);
  await dropLang(lang);
  await u.cleanup();
});

afterAll(closeDb);

const leave = () => asSystem.query(`delete from "team_member" where "userId" = $1`, [u.id]);

const maintain = (game: Game) =>
  asSystem.query(`insert into ${tableOf(game, "language_grant")} ("userId", "lang", "capability") values ($1, $2, 'edit')`, [
    u.id, lang,
  ]);

/** Saves "Ave.", with `meanwhile` run as the body is read: after the permission check, before the write. */
function save(meanwhile: () => Promise<unknown> = async () => {}): Promise<Response> {
  const sent = new Request(`https://example.com/api/quests/lines/text?lang=${lang}`, { method: "PUT" });
  sent.json = async () => {
    await meanwhile();
    return { lineId: LINE, variant: 0, text: "Ave.", expectedVersion: 1 };
  };
  return PUT(sent);
}

async function texts(): Promise<Record<Game, string>> {
  const read = async (game: Game) =>
    (
      await systemRows<{ text: string }>(
        `select "text" from ${tableOf(game, "quest_line")} where "lineId" = $1 and "lang" = $2 and "isCurrent"`,
        [LINE, lang],
      )
    )[0].text;
  return { classic: await read("classic"), retail: await read("retail") };
}

it("saves a Retail text in Retail when its writer is removed mid-request", async () => {
  await addMember(retail, u.id, lang, "regenerate");
  await maintain("retail");
  expect((await save(leave)).status).toBe(200);
  expect(await texts()).toEqual({ classic: "Salve.", retail: "Ave." });
});

it("refuses the removed writer's next request", async () => {
  await addMember(retail, u.id, lang, "regenerate");
  await maintain("retail");
  await save(leave);
  request.headers = new Headers();
  expect((await save()).ok).toBe(false);
  expect((await texts()).classic).toBe("Salve.");
});

it("still saves Classic's text for a maintainer in no team", async () => {
  await maintain("classic");
  expect((await save()).status).toBe(200);
  expect(await texts()).toEqual({ classic: "Ave.", retail: "Salve." });
});

it("keeps the team a team's own grant was checked in", async () => {
  await addMember(retail, u.id, lang, "regenerate");
  expect(can(await viewerOf(await currentSession()), "regenerate", lang)).toBe(true);
  await leave();
  expect(await gameOf(lang)).toBe("retail");
});

it("counts no grant of a team the request does not work in", async () => {
  await addMember(retail, u.id, lang, "regenerate");
  expect(await ownerOf(lang)).toBe(retail);
  await leave();
  await addMember(classic, u.id, lang, "regenerate");
  expect(can(await viewerOf(await currentSession()), "regenerate", lang)).toBe(false);
});
