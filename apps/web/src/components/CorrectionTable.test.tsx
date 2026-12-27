// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import CorrectionTable, { type CorrectionRow, type CorrectionSpeakers } from "./CorrectionTable";
import { LangProvider } from "./LangProvider";
import type { NpcSummary } from "@/lib/contributions/triage";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", async (actual) => ({
  ...(await actual<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  refresh.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(cleanup);

const row: CorrectionRow = {
  id: 7,
  wordings: [
    { lineId: "q:197:progress", variant: 0, editHref: "/quests", before: "¿Cómo va la caza de $n?", split: false, readBy: [] },
  ],
  closest: 0,
  quest: { title: "Domina el raptor", questId: 197, stage: "progress", classWord: false },
  npc: { npcId: 715, npcName: "Hemet Nesingwary" },
  clients: [{ family: "forever", label: "Forever 1.60.1", version: "1.60.1", buildNumber: "70638" }],
  locale: "esMX",
  count: 1,
  createdAt: "2026-11-24T05:54:00Z",
  status: "new",
  title: null,
  book: null,
  after: "¿Cómo va la cacería de Tethis?",
  readerGender: null,
  body: null,
  rejectReason: null,
};

const refused = () => Response.json({ error: "The correction has fewer $N.", dropped: ["$N"] }, { status: 409 });
const sent = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);

async function replaceRefused() {
  fetchMock.mockResolvedValueOnce(refused());
  const user = userEvent.setup();
  render(
    <LangProvider lang="esMX">
      <CorrectionTable source="quests" initial={[row]} />
    </LangProvider>,
  );
  expect(screen.queryByRole("button", { name: /Accept without/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Replace ours" }));
  return user;
}

test("a refusal for a lost token offers the same accept without it, naming the token", async () => {
  const user = await replaceRefused();
  expect(sent(0)).not.toHaveProperty("drops");

  fetchMock.mockResolvedValueOnce(Response.json({ contribution: { text: row.after } }));
  await user.click(await screen.findByRole("button", { name: "Accept without $N" }));

  expect(fetchMock.mock.calls[1][0]).toBe("/api/contributions/correction?lang=esMX");
  expect(sent(1)).toMatchObject({ id: 7, lineId: "q:197:progress", variant: 0, drops: ["$N"] });
  expect(await screen.findByRole("button", { name: "Reopen" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Accept without/ })).toBeNull();
});

test("editing the player's text takes the offer away", async () => {
  const user = await replaceRefused();
  await screen.findByRole("button", { name: "Accept without $N" });
  await user.click(screen.getByRole("button", { name: "Edit text" }));
  expect(screen.queryByRole("button", { name: /Accept without/ })).toBeNull();
  // Which tokens to put back is what the moderator needs while editing.
  expect(screen.getByText("The correction has fewer $N.")).toBeTruthy();
});

test("the offer sends the text as typed, where it changed while the accept was in flight", async () => {
  let answer!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const user = userEvent.setup();
  render(<CorrectionTable source="quests" initial={[row]} />);
  await user.click(screen.getByRole("button", { name: "Edit text" }));
  const draft = screen.getByLabelText("The player's text");
  await user.type(draft, " A");
  await user.click(screen.getByRole("button", { name: "Replace ours" }));
  await user.type(draft, "B");
  answer(refused());

  fetchMock.mockResolvedValueOnce(Response.json({ contribution: { text: row.after } }));
  await user.click(await screen.findByRole("button", { name: "Accept without $N" }));
  expect(sent(1).text).toBe(`${row.after} AB`);
});

test("any other refusal offers nothing", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ error: "Reload first." }, { status: 409 }));
  const user = userEvent.setup();
  render(<CorrectionTable source="quests" initial={[row]} />);
  await user.click(screen.getByRole("button", { name: "Replace ours" }));
  expect(await screen.findByText("Reload first.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Accept without/ })).toBeNull();
});

// A quest an item starts: the client names no NPC, and only an admin's answer gives Keep both a speaker.
const itemQuest: CorrectionRow = {
  ...row,
  id: 78651,
  wordings: [{ ...row.wordings[0], lineId: "q:95250:accept", before: "What do you want, $r?" }],
  quest: { title: "Abominable Creatures", questId: 95250, stage: "accept", classWord: false },
  npc: null,
  locale: "enUS",
  after: "Ah, a fellow $r.",
};
const adminSpeakers: CorrectionSpeakers = { roster: { races: [], flavors: [], voices: [], assignments: [] }, npcs: {} };

test("the admin names the speaker of a correction that names none, and Keep both goes through", async () => {
  const user = userEvent.setup();
  render(
    <LangProvider lang="enUS">
      <CorrectionTable source="quests" initial={[itemQuest]} speakers={adminSpeakers} />
    </LangProvider>,
  );
  fetchMock.mockResolvedValueOnce(Response.json({ error: "Set the speaker first -- a line needs a voice." }, { status: 409 }));
  await user.click(screen.getByRole("button", { name: "Keep both" }));
  expect(await screen.findByText("Set the speaker first -- a line needs a voice.")).toBeTruthy();

  await user.selectOptions(screen.getByRole("combobox"), "item");
  await user.type(screen.getByPlaceholderText("id"), "268518");
  await user.type(screen.getByPlaceholderText("name"), "Plague Report");
  fetchMock.mockResolvedValueOnce(Response.json({ resolution: null }));
  await user.click(screen.getByRole("button", { name: "Add" }));

  expect(fetchMock.mock.calls[1][0]).toBe("/api/contributions/npc-identity");
  expect(sent(1)).toEqual({ id: 78651, npcKind: "item", npcId: 268518, npcName: "Plague Report" });
  expect(screen.queryByText("Set the speaker first -- a line needs a voice.")).toBeNull();

  fetchMock.mockResolvedValueOnce(Response.json({ contribution: { text: itemQuest.after } }));
  await user.click(screen.getByRole("button", { name: "Keep both" }));
  expect(sent(2)).toMatchObject({ id: 78651, status: "accepted", as: "wording" });
  expect(await screen.findByRole("button", { name: "Reopen" })).toBeTruthy();
});

test("without the admin's speakers a correction offers no speaker controls", () => {
  render(
    <LangProvider lang="enUS">
      <CorrectionTable source="quests" initial={[itemQuest, row]} />
    </LangProvider>,
  );
  expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  expect(screen.getByText("Hemet Nesingwary")).toBeTruthy();
});

const unknownType: NpcSummary = {
  npcKind: "creature",
  npcId: 715,
  npcName: "Hemet Nesingwary",
  race: null,
  gender: null,
  flavor: null,
  provenance: "none",
  confirmed: false,
  doubtful: false,
  flavorOptions: [],
  conflict: [],
};

function renderAdmin(rows: CorrectionRow[], npcs: Record<number, NpcSummary> = {}) {
  render(
    <LangProvider lang="enUS">
      <CorrectionTable source="quests" initial={rows} speakers={{ ...adminSpeakers, npcs }} />
    </LangProvider>,
  );
  return userEvent.setup();
}

test("a refused type save says why, and one that lands clears the row's refusal", async () => {
  const user = renderAdmin([row], { [row.id]: unknownType });
  fetchMock.mockResolvedValueOnce(Response.json({ error: "Set the speaker first -- a line needs a voice." }, { status: 409 }));
  await user.click(screen.getByRole("button", { name: "Keep both" }));
  await screen.findByText("Set the speaker first -- a line needs a voice.");

  fetchMock.mockResolvedValueOnce(Response.json({ error: "unknown npc" }, { status: 400 }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("unknown npc")).toBeTruthy();

  fetchMock.mockResolvedValueOnce(
    Response.json({ resolution: { ...unknownType, race: "human", gender: "male", provenance: "moderator", confirmed: true } }),
  );
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText(/human/i);
  expect(screen.queryByText("unknown npc")).toBeNull();
});

test("Keep both waits while the row's speaker is saving", async () => {
  const user = renderAdmin([itemQuest]);
  let answer!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  await user.type(screen.getByPlaceholderText("id"), "268518");
  await user.type(screen.getByPlaceholderText("name"), "Plague Report");
  await user.click(screen.getByRole("button", { name: "Add" }));
  expect((screen.getByRole("button", { name: "Keep both" }) as HTMLButtonElement).disabled).toBe(true);

  answer(Response.json({ resolution: null }));
  await vi.waitFor(() => expect((screen.getByRole("button", { name: "Keep both" }) as HTMLButtonElement).disabled).toBe(false));
});

test("the admin finds the speaker by name, and picking it names it with its own kind", async () => {
  const user = renderAdmin([itemQuest]);
  fetchMock.mockResolvedValueOnce(
    Response.json({ matches: [{ npcKind: "gameobject", npcId: 175084, npcName: "The Sparklematic 5200" }] }),
  );
  await user.type(screen.getByPlaceholderText("Find by name or id"), "Sparklematic");
  const match = await screen.findByRole("button", { name: /The Sparklematic 5200/ });
  expect(fetchMock.mock.calls[0][0]).toBe("/api/contributions/npc-search?q=Sparklematic");

  fetchMock.mockResolvedValueOnce(Response.json({ resolution: null }));
  await user.click(match);
  expect(fetchMock.mock.calls[1][0]).toBe("/api/contributions/npc-identity");
  expect(sent(1)).toEqual({ id: 78651, npcKind: "gameobject", npcId: 175084, npcName: "The Sparklematic 5200" });
});

test("a search that finds nothing says to enter the speaker by hand", async () => {
  const user = renderAdmin([itemQuest]);
  fetchMock.mockResolvedValueOnce(Response.json({ matches: [] }));
  await user.type(screen.getByPlaceholderText("Find by name or id"), "Nobody");
  expect(await screen.findByText("Nothing by that name or id. Enter it below.")).toBeTruthy();
});

const bookRow: CorrectionRow = {
  ...row,
  wordings: [{ ...row.wordings[0], lineId: "b:1", before: "부관 블레이크 고드윈" }],
  quest: null,
  npc: null,
  locale: "koKR",
  title: "수도원 기록관 p.1",
  book: { pageNumber: 1, answered: false },
  after: "지휘관 프림웰 스키예",
};
const skye = {
  key: "b:2", answer: { lineId: "b:2" }, label: "Archivists of the Monastery p.1", bookId: "2", lineId: "b:2",
  href: "/readables/r/2", excerpt: "Commander Primwell Skye", owner: null,
};

async function openPicker(initial: CorrectionRow) {
  const user = userEvent.setup();
  render(
    <LangProvider lang="koKR">
      <CorrectionTable source="readables" initial={[initial]} />
    </LangProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Another book" }));
  return user;
}

test("a book correction can be placed in a book found by search", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ books: [skye], more: false })).mockResolvedValueOnce(Response.json({ ok: true }));
  const user = await openPicker(bookRow);
  await user.type(screen.getByRole("searchbox"), "skye");
  await user.click(await screen.findByRole("button", { name: "This one" }));

  expect(new URL(fetchMock.mock.calls[0][0], "https://x").searchParams.get("q")).toBe("skye");
  expect(sent(1)).toEqual({ id: 7, lineId: "b:2" });
  expect(refresh).toHaveBeenCalledOnce();
});

test("a book correction can start a new book, and a refusal is shown on the row", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ error: "its page is already written" }, { status: 409 }));
  const user = await openPicker(bookRow);
  expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "New book" }));

  expect(sent(0)).toEqual({ id: 7, newBook: true });
  expect(await screen.findByText("its page is already written")).toBeDefined();
  expect(refresh).not.toHaveBeenCalled();
});

test("a moderator's answer can be cleared", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
  const user = await openPicker({ ...bookRow, book: { pageNumber: 1, answered: true } });
  await user.click(screen.getByRole("button", { name: "Clear" }));
  expect(sent(0)).toEqual({ id: 7, clear: true });
});

test("a quest correction has no book to change", () => {
  render(<CorrectionTable source="quests" initial={[row]} />);
  expect(screen.queryByRole("button", { name: "Another book" })).toBeNull();
});
