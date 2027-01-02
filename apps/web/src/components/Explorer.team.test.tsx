// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";
import { Toaster } from "@/components/ui/toast";
import type { Facets } from "@/lib/facets";
import type { ResultLine, SearchResult } from "@/lib/search";

import Explorer from "./Explorer";

// The page's address, which names its team.
const address = vi.hoisted(() => ({ path: "/deDE/quests" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => address.path,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth-client", () => ({ useSession: () => ({ data: null }) }));
const held = vi.hoisted(() => ({ capabilities: [] as string[] }));
vi.mock("@/components/useCan", () => ({
  useCan: () => (capability: string) => held.capabilities.includes(capability),
}));

const facets: Facets = { races: [], genders: [], flavors: [], voices: [], flavorScopes: [], zones: [], game: "classic" };
const line: ResultLine = {
  lineId: "q:1:accept",
  source: "accept",
  questId: 1,
  questTitle: "A Quest",
  npcId: 2,
  npcName: "Grunt",
  npcType: "creature",
  race: "orc",
  gender: "male",
  flavor: null,
  voice: "orc-male-standard",
  playerGender: null,
  text: "Lok'tar.",
  originalText: "Lok'tar.",
  fileName: "1-accept",
  generatable: true,
  skipReason: null,
  key: "q:1:accept|0",
  hasAudio: true,
  audioPath: "quests/1-accept.mp3",
  reportsOpen: 0,
  take: { version: 1, takes: 1 },
  stale: false,
  dirty: false,
  override: "Lok'tar ogar.",
  driftedOverride: null,
  voiceable: true,
  narration: false,
  narrationRestored: false,
  ignored: null,
  madeBy: null,
};
const result: SearchResult = { lines: [line], total: 12, counts: { all: 12, untranslated: 0, missing: 0, stale: 0, current: 12 }, offset: 0, limit: 50 };
const fetchMock = vi.fn();

beforeEach(() => {
  held.capabilities = ["regenerate", "text", "ignore"];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) =>
    url.startsWith("/api/quests/search")
      ? new Response(JSON.stringify(result), { status: 200 })
      : new Response("{}", { status: 404 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(cleanup);

/** The explorer at a team's address, or the core team's (null), which names no team. */
function explorer(team: string | null, ai = true) {
  address.path = team ? `/${team}/deDE/quests` : "/deDE/quests";
  render(
    <LangProvider lang="deDE">
      <Toaster>
        <Explorer facets={facets} ai={ai} />
      </Toaster>
    </LangProvider>,
  );
}

const urls = () => fetchMock.mock.calls.map(([url]) => String(url));
const named = (name: RegExp) => screen.queryAllByRole("button", { name });
const audioSrc = () => document.querySelector("audio")?.getAttribute("src") ?? null;

async function playGrunt() {
  await userEvent.setup().click(await screen.findByRole("button", { name: "Play Grunt's line" }));
  await waitFor(() => expect(audioSrc()).not.toBeNull());
}

test("a team's address names its team in every call and every take, with every control", async () => {
  explorer("main-crew");
  await screen.findByRole("button", { name: "All 12" });

  expect(urls().filter((url) => url.startsWith("/api/quests/search"))).not.toHaveLength(0);
  for (const url of urls()) expect(new URL(url, "http://x").searchParams.get("team")).toBe("main-crew");
  expect(screen.getByRole("button", { name: /Regenerate all 12/ })).not.toBeNull();
  expect(named(/^Edit the text/)).toHaveLength(1);

  await playGrunt();
  expect(new URL(audioSrc()!, "http://x").searchParams.get("team")).toBe("main-crew");
});

test("the core team's address offers the batch and sends no team", async () => {
  explorer(null);
  await screen.findByRole("button", { name: "All 12" });

  for (const url of urls()) expect(url).not.toContain("team=");
  expect(screen.getByRole("button", { name: /Regenerate all 12/ })).not.toBeNull();
  await waitFor(() => expect(urls().some((url) => url.includes("/api/regenerate/queue"))).toBe(true));
  expect(named(/^Edit the text/)).toHaveLength(1);
  // Report and Ignore sit behind the row's More menu once the row has edit actions.
  expect(named(/^Report /)).toHaveLength(0);
  await userEvent.setup().click(screen.getAllByRole("button", { name: /^More actions for / })[0]);
  expect(named(/^Report /)).toHaveLength(1);
  expect(named(/^Never voice this line/)).toHaveLength(1);

  await playGrunt();
  expect(audioSrc()).not.toContain("team=");
});

test("a team the search no longer knows leaves no rows, rather than breaking the page", async () => {
  fetchMock.mockImplementation(async () => Response.json({ error: "no team main-crew voices deDE" }, { status: 404 }));
  explorer("main-crew");
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(screen.queryByRole("button", { name: /^All \d/ })).toBeNull();
});

// An untranslated line can be neither edited nor voiced here, so the row says where its text comes from.
test("a line with no text in the language says it waits for that text, and offers no edit", async () => {
  const waiting = { ...line, missing: { ...line.missing, text: true }, hasAudio: false, voiceable: false };
  fetchMock.mockImplementation(async (url: string) =>
    url.startsWith("/api/quests/search")
      ? new Response(JSON.stringify({ ...result, lines: [waiting] }), { status: 200 })
      : new Response("{}", { status: 404 }),
  );
  explorer(null);
  const hint = await screen.findByRole("link", { name: "Waiting for German text" });
  expect(hint.getAttribute("href")).toBe("/deDE/contributions/quests");
  expect(named(/^Edit the spoken text/)).toHaveLength(0);
});

test("a speaker added by hand to one line is marked on that row, not on the speaker's heading", async () => {
  const added: ResultLine = { ...line, lineId: "q:1:complete", source: "complete", key: "q:1:complete|0", audioPath: "quests/1-complete.mp3", added: true };
  fetchMock.mockImplementation(async (url: string) =>
    url.startsWith("/api/quests/search")
      ? new Response(JSON.stringify({ ...result, lines: [line, added] }), { status: 200 })
      : new Response("{}", { status: 404 }),
  );
  explorer(null);

  const mark = await screen.findByText("speaker added by hand");
  expect(screen.getAllByText("speaker added by hand")).toHaveLength(1);
  expect(mark.closest("tr")?.textContent).toContain("complete");
  expect(document.querySelector("tr.cat-group")?.textContent).not.toContain("added");
});

test("a voice actor team's explorer offers no regenerating and polls no queue", async () => {
  explorer("voice-actors", false);
  await screen.findByRole("button", { name: "All 12" });

  expect(screen.queryByRole("button", { name: /Regenerate all 12/ })).toBeNull();
  // Triage is not AI: a voice actor team keeps its reports.
  expect(screen.getByRole("button", { name: /^Reported/ })).not.toBeNull();
  expect(urls().some((url) => url.includes("/api/regenerate/queue") || url.includes("/api/generation/status"))).toBe(false);
  await userEvent.setup().click(screen.getAllByRole("button", { name: /^More actions for / })[0]);
  expect(named(/^Report /)).toHaveLength(1);
  expect(named(/^Regenerate/)).toHaveLength(0);
});

test("a voice actor team's explorer shows recordings, with no take or voice column", async () => {
  const recordable = { ...result, recordable: true as const, madeBy: { models: [], authors: [] } };
  fetchMock.mockImplementation(async (url: string) =>
    url.startsWith("/api/quests/search") ? Response.json(recordable) : new Response("{}", { status: 404 }),
  );
  explorer("voice-actors", false);
  await screen.findByRole("columnheader", { name: "Voice actor" });

  expect(screen.queryByRole("columnheader", { name: "Audio" })).toBeNull();
  expect(screen.queryByRole("columnheader", { name: "Made by" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Choose which of/ })).toBeNull();
  expect(document.querySelectorAll("tbody tr:not(.cat-group) > td")).toHaveLength(document.querySelectorAll("thead th").length);
});

test("an AI team's explorer keeps the take column", async () => {
  explorer("main-crew");
  await screen.findByRole("columnheader", { name: "Audio" });
});

const openMore = async () =>
  userEvent.setup().click((await screen.findAllByRole("button", { name: /^More actions for / }))[0]);

// A text maintainer answers wrong_text reports, so the line has to be theirs to fix.
test("text alone edits the original and is offered no override", async () => {
  held.capabilities = ["text"];
  explorer(null);
  await userEvent.setup().click(await screen.findByRole("button", { name: "Edit the text of Grunt's line" }));
  await waitFor(() => expect(urls().some((url) => url.startsWith("/api/quests/lines/text?"))).toBe(true));
  cleanup();
  explorer(null);
  await openMore();
  expect(named(/^Override the text/)).toHaveLength(0);
});

test("regenerate alone overrides and is offered no edit", async () => {
  held.capabilities = ["regenerate"];
  explorer(null);
  await openMore();
  expect(named(/^Override the text/)).toHaveLength(1);
  expect(named(/^Edit the text/)).toHaveLength(0);
});

test("English offers the override alone, since its original is not edited here", async () => {
  address.path = "/quests";
  render(
    <LangProvider lang="enUS">
      <Toaster>
        <Explorer facets={facets} ai />
      </Toaster>
    </LangProvider>,
  );
  await openMore();
  expect(named(/^Override the text/)).toHaveLength(1);
  expect(named(/^Edit the text/)).toHaveLength(0);
});

test("voices that cannot be read are said, not shown as an empty list", async () => {
  fetchMock.mockImplementation(async (url: string) =>
    url.startsWith("/api/quests/search")
      ? new Response(JSON.stringify({ error: "no", code: "voices_unread" }), { status: 409 })
      : new Response("{}", { status: 404 }),
  );
  explorer(null);
  expect((await screen.findByRole("alert")).textContent).toContain("Your voices could not be read");
});

test("an NPC's direction shows on its heading, but not to a voice actor team", async () => {
  fetchMock.mockImplementation(async (url: string) =>
    url.startsWith("/api/quests/search")
      ? new Response(JSON.stringify({ ...result, lines: [{ ...line, npcDirection: "[pirate accent]" }] }), { status: 200 })
      : new Response("{}", { status: 404 }),
  );
  explorer(null);
  expect(await screen.findByText("Direction: [pirate accent]")).not.toBeNull();

  cleanup();
  explorer("main-crew", false);
  await screen.findByText("Grunt");
  expect(screen.queryByText(/pirate accent/)).toBeNull();
});
