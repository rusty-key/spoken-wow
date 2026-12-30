/** Who opens the story pages, and what another language or a Retail team finds there. Needs DATABASE_URL. */
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const viewer = vi.hoisted(() => ({ role: "admin", game: "classic", capability: "admin" }));
vi.mock("@/lib/session", () => ({ currentSession: async () => ({ user: { id: "u1", role: viewer.role } }) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname: () => "/stories",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({}),
}));
vi.mock("@/lib/grants/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/grants/store")>()),
  viewerOf: async () => ({ role: viewer.role, grants: [{ lang: "enUS", capability: viewer.capability }] }),
}));
vi.mock("@/lib/users/ui-language", () => ({ uiLangOf: async () => null }));
vi.mock("@/lib/teams/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/teams/store")>()),
  gameOf: async () => viewer.game,
}));

import { StoriesPage } from "@/components/stories/StoriesPage";
import { closeDb } from "@/lib/db";

import Story from "./[id]/page";
import New from "./new/page";
import List from "./page";

type Element = { props: Parameters<typeof StoriesPage>[0] };

const draw = async (page: unknown) => renderToStaticMarkup(await StoriesPage((page as Element).props));
const at = (lang: string, id = "no-such-story") => ({ params: Promise.resolve({ lang, id }) });

const PAGES: [string, (lang: string) => unknown][] = [
  ["the list", (lang) => List(at(lang))],
  ["a new story", (lang) => New(at(lang))],
  ["a story", (lang) => Story(at(lang))],
];

beforeEach(() => {
  viewer.role = "admin";
  viewer.game = "classic";
  viewer.capability = "admin";
});
afterAll(closeDb);

describe.each(PAGES)("%s", (_name, page) => {
  it("is not found for a team admin", async () => {
    viewer.role = "member";
    await expect(draw(page("enUS"))).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  });
  it("points another language to English, and tells a Retail team why it is empty", async () => {
    expect(await draw(page("deDE"))).toContain("Stories are in English only for now.");
    viewer.game = "retail";
    expect(await draw(page("enUS"))).toContain("Stories are for Classic teams only.");
  });
});

it("draws the list and the empty editor", async () => {
  expect(await draw(List(at("enUS")))).toContain("Search stories");
  expect(await draw(New(at("enUS")))).toContain("Title of part 1");
});

it.each(["no-such-story", "a%00b", "a\u0000b", "tellers"])("finds no story at %j", async (id) => {
  await expect(draw(Story(at("enUS", id)))).rejects.toMatchObject({ digest: expect.stringContaining("404") });
});

it("opens for a story writer", async () => {
  viewer.role = "member";
  viewer.capability = "stories";
  expect(await draw(List(at("enUS")))).toContain("Search stories");
});
