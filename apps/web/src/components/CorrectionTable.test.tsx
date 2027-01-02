// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import CorrectionTable, { type CorrectionRow, type CorrectionSpeakers } from "./CorrectionTable";
import { LangProvider } from "./LangProvider";
import type { NpcSummary } from "@/lib/contributions/triage";

vi.mock("next/navigation", async (actual) => ({
  ...(await actual<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: refreshMock }),
}));

const fetchMock = vi.fn();
const refreshMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  refreshMock.mockReset();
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

const sides: CorrectionRow = {
  ...row,
  wordings: (["f", "m"] as const).map((side) => ({
    ...row.wordings[0],
    lineId: `q:197:progress:${side}`,
    before: side === "f" ? "Hola, cazadora." : "Hola, cazador.",
    split: true,
  })),
  after: "Saludos, cazadora.",
};

test("a text whose reader is unknown waits for the side it changes", async () => {
  const user = userEvent.setup();
  render(<CorrectionTable source="quests" initial={[sides]} />);
  const replace = () => screen.getByRole<HTMLButtonElement>("button", { name: "Replace ours" });
  expect(replace().disabled).toBe(true);
  expect(screen.getByText("male")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Hola, cazadora." }));
  expect(replace().disabled).toBe(false);
  await user.click(screen.getByRole("button", { name: "Hola, cazador." }));
  fetchMock.mockResolvedValueOnce(Response.json({ contribution: { text: sides.after } }));
  await user.click(replace());
  expect(sent(0)).toMatchObject({ id: 7, lineId: "q:197:progress:m", variant: 0 });
});

test("a $G text needs no side, and a known reader's side is named", () => {
  render(<CorrectionTable source="quests" initial={[{ ...sides, after: "Saludos, $gcazador:cazadora;." }]} />);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Replace ours" }).disabled).toBe(false);
  cleanup();
  render(<CorrectionTable source="quests" initial={[{ ...sides, wordings: [sides.wordings[1]], readerGender: "m" }]} />);
  expect(screen.getByText(/Ours now · male/)).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Replace ours" }).disabled).toBe(false);
});

test("any other refusal offers nothing", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ error: "Reload first." }, { status: 409 }));
  const user = userEvent.setup();
  render(<CorrectionTable source="quests" initial={[row]} />);
  await user.click(screen.getByRole("button", { name: "Replace ours" }));
  expect(await screen.findByText("Reload first.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Accept without/ })).toBeNull();
});

// A quest an item starts: the client names no NPC, and only an admin's answer gives another wording a speaker.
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

test("the admin names the speaker of a correction that names none, and adding it as another wording goes through", async () => {
  const user = userEvent.setup();
  render(
    <LangProvider lang="enUS">
      <CorrectionTable source="quests" initial={[itemQuest]} speakers={adminSpeakers} />
    </LangProvider>,
  );
  fetchMock.mockResolvedValueOnce(Response.json({ error: "Set the speaker first -- a line needs a voice." }, { status: 409 }));
  await user.click(screen.getByRole("button", { name: "Add as another wording" }));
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
  await user.click(screen.getByRole("button", { name: "Add as another wording" }));
  expect(sent(2)).toMatchObject({ id: 78651, status: "accepted", as: "wording" });
  expect(await screen.findByRole("button", { name: "Reopen" })).toBeTruthy();
});

const splittable: CorrectionRow = {
  ...row,
  wordings: [{ ...row.wordings[0], before: "Hola, cazadora." }],
  after: "Hola, cazador.",
  readerGender: "m",
};

test("a split asks which side theirs is, with the reader's gender first", async () => {
  const user = userEvent.setup();
  render(<CorrectionTable source="quests" initial={[splittable]} />);
  await user.click(screen.getByRole("button", { name: "Split by gender…" }));
  expect(fetchMock).not.toHaveBeenCalled();
  const sides = screen.getAllByRole("button", { name: /^Theirs for/ });
  expect(sides.map((side) => side.textContent)).toEqual([
    "Theirs for male players · the reader's gender",
    "Theirs for female players",
  ]);

  fetchMock.mockResolvedValueOnce(Response.json({ contribution: { text: row.after } }));
  await user.click(sides[1]);
  expect(sent(0)).toMatchObject({ id: 7, lineId: "q:197:progress", variant: 0, split: "f" });
});

test("retyping the player's text keeps the focus while the split choices come and go", async () => {
  const user = userEvent.setup();
  render(<CorrectionTable source="quests" initial={[splittable]} />);
  await user.click(screen.getByRole("button", { name: "Split by gender…" }));
  await user.click(screen.getByRole("button", { name: "Edit text" }));
  const draft = screen.getByLabelText<HTMLTextAreaElement>("The player's text");
  await user.clear(draft);
  expect(screen.queryByRole("button", { name: /^Theirs for/ })).toBeNull();
  await user.type(draft, "Hola, cazador.");
  expect(screen.getAllByRole("button", { name: /^Theirs for/ })).toHaveLength(2);
  expect(draft.value).toBe("Hola, cazador.");
  expect(document.activeElement).toBe(draft);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a correction dropped with its split choices open reopens with them closed", async () => {
  const user = userEvent.setup();
  render(<CorrectionTable source="quests" initial={[splittable]} />);
  await user.click(screen.getByRole("button", { name: "Split by gender…" }));
  fetchMock.mockImplementation(async () => Response.json({ contribution: {} }));
  await user.click(screen.getByRole("button", { name: "Drop…" }));
  await user.click(document.querySelector<HTMLButtonElement>(".bs-drop .bs-reason")!);
  await user.click(await screen.findByRole("button", { name: "Reopen" }));
  await screen.findByRole("button", { name: "Split by gender…" });
  expect(screen.queryByRole("button", { name: /^Theirs for/ })).toBeNull();
});

test("where a split is possible, another wording is still added in one click", async () => {
  const user = userEvent.setup();
  render(<CorrectionTable source="quests" initial={[splittable]} />);
  fetchMock.mockResolvedValueOnce(Response.json({ contribution: { text: row.after } }));
  await user.click(screen.getByRole("button", { name: "Add as another wording" }));
  expect(sent(0)).toMatchObject({ id: 7, as: "wording" });
  expect(sent(0)).not.toHaveProperty("split");
});

test("a line already split offers no split", () => {
  render(<CorrectionTable source="quests" initial={[{ ...sides, readerGender: "f" }]} />);
  expect(screen.queryByRole("button", { name: "Split by gender…" })).toBeNull();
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
  await user.click(screen.getByRole("button", { name: "Add as another wording" }));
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

test("adding another wording waits while the row's speaker is saving", async () => {
  const user = renderAdmin([itemQuest]);
  let answer!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  await user.type(screen.getByPlaceholderText("id"), "268518");
  await user.type(screen.getByPlaceholderText("name"), "Plague Report");
  await user.click(screen.getByRole("button", { name: "Add" }));
  expect((screen.getByRole("button", { name: "Add as another wording" }) as HTMLButtonElement).disabled).toBe(true);

  answer(Response.json({ resolution: null }));
  await vi.waitFor(() => expect((screen.getByRole("button", { name: "Add as another wording" }) as HTMLButtonElement).disabled).toBe(false));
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

const pageRow: CorrectionRow = {
  ...row,
  quest: null,
  npc: null,
  title: "Translated Tale p.4",
  wordings: [{ ...row.wordings[0], lineId: "b:n2", editHref: "/readables", before: "The city was broken" }],
  after: "A plan asunder",
  book: {
    title: "Translated Tale",
    number: 4,
    match: { kind: "correction", lineId: "b:n2", current: "The city was broken", via: "moderator" },
    label: "Correction · Translated Tale p.4",
    href: "/readables/r/n2",
    sentOwners: [{ kind: "item", id: 270312 }],
    matchedOwners: [{ kind: "item", id: 272124 }],
    candidates: [
      {
        key: "verse",
        answer: { bookId: "verse", pageNumber: 4 },
        label: "Translated Tale p.4",
        bookId: "verse",
        lineId: "b:v3",
        excerpt: "El plan hecho añicos",
        owner: { kind: "item", id: 270312 },
        href: "/readables/r/v3",
      },
    ],
  },
};

test("a page's correction can be moved to another book of its title", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
  const user = userEvent.setup();
  render(
    <LangProvider lang="esMX">
      <CorrectionTable source="readables" initial={[pageRow]} />
    </LangProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Wrong book?" }));
  await user.click(screen.getByRole("button", { name: "This one" }));

  expect(fetchMock.mock.calls[0][0]).toBe("/api/contributions/page?lang=esMX");
  expect(sent(0)).toEqual({ id: 7, bookId: "verse", pageNumber: 4 });
  expect(refreshMock).toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "This one" })).toBeNull();
});

test("a page's correction links the ids of both books to Wowhead", () => {
  render(
    <LangProvider lang="esMX">
      <CorrectionTable source="readables" initial={[pageRow, { ...pageRow, id: 8, book: { ...pageRow.book!, sentOwners: [] } }]} />
    </LangProvider>,
  );
  expect(screen.getAllByRole("link", { name: "item #272124" })[0].getAttribute("href")).toBe("https://www.wowhead.com/forever/mx/item=272124");
  expect(screen.getAllByRole("link", { name: "item #270312" })).toHaveLength(1);
  expect(screen.getAllByText("no id")).toHaveLength(1);
});

test("a page's correction can start a new book, under the client's id or another", async () => {
  fetchMock.mockImplementation(async () => Response.json({ ok: true }));
  const user = userEvent.setup();
  render(
    <LangProvider lang="esMX">
      <CorrectionTable source="readables" initial={[pageRow]} />
    </LangProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Wrong book?" }));
  await user.click(screen.getByRole("button", { name: "New book" }));
  const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Item or object id" });
  expect(field.value).toBe("270312");
  await user.selectOptions(screen.getByRole("combobox", { name: "Kind of id" }), "object");
  await user.clear(field);
  await user.type(field, "175084");
  expect(screen.getByRole("link", { name: "object #175084" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Start a new book" }));
  expect(sent(0)).toEqual({ id: 7, newBook: true, owner: { kind: "object", id: 175084 } });
});

test("a new book is not offered the id that opens the book being left", async () => {
  const user = userEvent.setup();
  render(
    <LangProvider lang="esMX">
      <CorrectionTable source="readables" initial={[{ ...pageRow, book: { ...pageRow.book!, matchedOwners: pageRow.book!.sentOwners } }]} />
    </LangProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Wrong book?" }));
  await user.click(screen.getByRole("button", { name: "New book" }));
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Item or object id" }).value).toBe("");
});

test("a refused move says why and keeps the choices open", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ error: "its page is already written" }, { status: 409 }));
  const user = userEvent.setup();
  render(
    <LangProvider lang="esMX">
      <CorrectionTable source="readables" initial={[pageRow]} />
    </LangProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Wrong book?" }));
  await user.click(screen.getByRole("button", { name: "This one" }));

  expect(await screen.findByText("its page is already written")).toBeTruthy();
  expect(screen.getByRole("button", { name: "This one" })).toBeTruthy();
  expect(refreshMock).not.toHaveBeenCalled();
});

test("a move that lands leaves another row's open choices alone", async () => {
  let land = (_: Response) => {};
  fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (land = resolve)));
  const user = userEvent.setup();
  render(
    <LangProvider lang="esMX">
      <CorrectionTable source="readables" initial={[pageRow, { ...pageRow, id: 8 }]} />
    </LangProvider>,
  );
  const [first, second] = screen.getAllByRole("button", { name: "Wrong book?" });
  await user.click(first);
  await user.click(screen.getByRole("button", { name: "This one" }));
  await user.click(second);
  await user.type(screen.getByRole("combobox", { name: "Book" }), "Tale");

  land(Response.json({ ok: true }));
  await waitFor(() => expect(refreshMock).toHaveBeenCalled());
  expect(screen.getByRole<HTMLInputElement>("combobox", { name: "Book" }).value).toBe("Tale");
});

test("a row open for editing is not moved, as the move would lose the edit", async () => {
  const user = userEvent.setup();
  render(
    <LangProvider lang="esMX">
      <CorrectionTable source="readables" initial={[pageRow]} />
    </LangProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Edit text" }));
  await user.click(screen.getByRole("button", { name: "Wrong book?" }));
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "This one" }).disabled).toBe(true);
  expect(screen.getByText(/Cancel the edit first/)).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Cancel edit" }));
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "This one" }).disabled).toBe(false);
});
