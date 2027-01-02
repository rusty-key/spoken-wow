// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";
import { Toaster } from "@/components/ui/toast";
import type { Facets } from "@/lib/facets";
import type { ResultLine } from "@/lib/search";

import Explorer from "./Explorer";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/enUS/quests",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth-client", () => ({ useSession: () => ({ data: { user: { role: "admin" } } }) }));
vi.mock("@/components/useCan", () => ({ useCan: () => () => true }));

const facets: Facets = { races: [], genders: [], flavors: [], voices: [], flavorScopes: [], zones: [], game: "classic" };

function row(npcId: number, npcName: string, lineId: string): ResultLine {
  return {
    lineId, source: "accept", questId: 1, questTitle: "Ira's Dagger", npcId, npcName, npcType: "creature",
    race: "orc", gender: "male", flavor: null, voice: `voice-${npcId}`, playerGender: null,
    text: "A small dagger.", originalText: "A small dagger.", fileName: "1-accept", generatable: true, skipReason: null,
    key: `${lineId}|${npcId}`, hasAudio: false, audioPath: `quests/${npcId}.mp3`, reportsOpen: 0, take: null,
    stale: false, dirty: false, override: null, driftedOverride: null, voiceable: true, narration: false,
    narrationRestored: false, ignored: null, madeBy: null,
  } as ResultLine;
}

/** How the server answers the next undo, when not by undoing. */
let undoFails: Response | null;
/** The server's lines, and the DELETE each test answers by hand. */
let lines: ResultLine[];
let answerDelete: (response: Response) => void;
const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  undoFails = null;
  lines = [row(1, "Bath'rah", "q:1:accept"), row(2, "Daga de Ira", "q:1:accept~voice-2")];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") return new Promise<Response>((resolve) => (answerDelete = resolve));
    if (url.startsWith("/api/lines/undo")) {
      const failed = undoFails;
      undoFails = null;
      if (failed) return failed;
      lines = [row(1, "Bath'rah", "q:1:accept"), row(2, "Daga de Ira", "q:1:accept~voice-2")];
      return json({ undone: true });
    }
    if (!url.startsWith("/api/quests/search")) return json({}, 404);
    const params = new URL(url, "http://x").searchParams;
    const id = params.get("line");
    const found = lines.filter((l) => !id || l.lineId === id || (params.get("voices") && l.lineId.split("~")[0] === id.split("~")[0]));
    const limit = Number(params.get("limit")) || 50;
    return json({ lines: found.slice(0, limit), total: found.length, counts: { all: 2, untranslated: 0, missing: 2, stale: 0, current: 0 }, offset: 0, limit });
  });
  vi.stubGlobal("fetch", fetchMock);
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(cleanup);

async function pick(name: string, action: RegExp) {
  const user = userEvent.setup();
  render(
    <LangProvider lang="enUS">
      <Toaster>
        <Explorer facets={facets} ai />
      </Toaster>
    </LangProvider>,
  );
  await user.click(await screen.findByRole("button", { name: `More actions for ${name}'s line` }));
  await user.click(await screen.findByRole("button", { name: action }));
  return user;
}
const busyRows = () => document.querySelectorAll('tr[aria-busy="true"]').length;

test("deleting a shared line warns who else speaks it, marks every row, confirms, and can be undone", async () => {
  const user = await pick("Daga de Ira", /^Delete this line/);
  const dialog = await screen.findByRole("dialog");
  expect((await within(dialog).findByRole("alert")).textContent).toContain("2 speakers share this line: Bath'rah, Daga de Ira");

  await user.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(busyRows()).toBe(2));
  expect(screen.getAllByText("Deleting…")).toHaveLength(2);

  lines = [];
  answerDelete(json({ lineId: "q:1:accept", versions: 1, undoId: "an-id" }));
  expect(await screen.findByText("Line deleted")).toBeTruthy();
  expect(document.querySelectorAll("tr[data-line-key]")).toHaveLength(0);

  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(document.querySelectorAll("tr[data-line-key]")).toHaveLength(2));
  const sent = fetchMock.mock.calls.find(([url]) => String(url).startsWith("/api/lines/undo"));
  expect(JSON.parse(sent![1].body)).toEqual({ id: "an-id" });
});

test("a line with one speaker gets no warning", async () => {
  lines = [lines[0]];
  const user = await pick("Bath'rah", /^Delete this line/);
  const dialog = await screen.findByRole("dialog");
  const confirm = within(dialog).getByRole("button", { name: "Delete" });
  await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
  expect(within(dialog).queryByRole("alert")).toBeNull();
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(busyRows()).toBe(0);
});

test("taking off a speaker marks only its row, and a refusal is said and leaves it", async () => {
  await pick("Bath'rah", /^Remove this speaker/);
  await waitFor(() => expect(busyRows()).toBe(1));
  answerDelete(json({ error: "A line needs a speaker" }, 409));
  expect(await screen.findByText("A line needs a speaker")).toBeTruthy();
  expect(busyRows()).toBe(0);
  expect(document.querySelectorAll("tr[data-line-key]")).toHaveLength(2);
});

test("an undo that fails can be tried again", async () => {
  const user = await pick("Daga de Ira", /^Remove this speaker/);
  lines = [lines[0]];
  answerDelete(json({ removed: 1, undoId: "an-id" }));
  await screen.findByText("Speaker removed: Daga de Ira");
  undoFails = json({}, 502);
  await user.click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByText("Could not undo.");
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText("Undone: Daga de Ira")).toBeTruthy();
});

test("a line many speak names a few of them and counts them all", async () => {
  lines = Array.from({ length: 60 }, (_, i) => row(i + 1, `Guard ${i + 1}`, `q:1:accept${i ? `~voice-${i + 1}` : ""}`));
  await pick("Guard 1", /^Delete this line/);
  const warning = (await within(await screen.findByRole("dialog")).findByRole("alert")).textContent;
  expect(warning).toContain("60 speakers share this line: Guard 1, Guard 2, Guard 3, Guard 4, Guard 5, ….");
});
