// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { EffectiveLexicon } from "@/lib/generation/dictionary";
import type { LexiconEntry } from "@/lib/generation/lexicon";
import type { Lang } from "@/lib/lang";

import { LangProvider } from "./LangProvider";
import LexiconEditor from "./LexiconEditor";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

const ENTRIES: LexiconEntry[] = [
  { grapheme: "Aku'mai", alias: "ah-koo-my", confidence: "check", note: "a note" },
  { grapheme: "Thrall", alias: "thrawl", confidence: "check" },
];

type Call = { url: string; method: string; body: { before: unknown; after: LexiconEntry | null } | null };
let calls: Call[];
let answer: (call: Call) => Response;

beforeEach(() => {
  calls = [];
  // jsdom has none, and the checkbox measures itself when it sits in a form.
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  answer = ({ method, body }) =>
    Response.json(method === "PATCH" ? { entry: body?.after, sync: "pending" } : { sync: "synced", syncError: null });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const call = { url, method: init.method!, body: init.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    return answer(call);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(lang: Lang = "enUS") {
  const initial = { entries: ENTRIES, seeded: true, sync: "synced", locator: null, rulesSent: 2, rulesKept: 2 };
  render(
    <LangProvider lang={lang}>
      <LexiconEditor initial={initial as unknown as EffectiveLexicon} modelId="eleven_v4" initialCache={null} />
    </LangProvider>,
  );
}

const button = (name: string) => screen.getByRole("button", { name });
const rows = () => screen.getAllByRole("listitem").map((row) => row.textContent ?? "");

test("a new entry saves on its own and stays at the top, and one upload carries both saves", async () => {
  show();
  await userEvent.click(button("Add name"));
  await userEvent.type(screen.getByRole("textbox", { name: "Written" }), "Zul");
  await userEvent.type(screen.getByRole("textbox", { name: "Respelling" }), "zool{Enter}");

  await waitFor(() => expect(rows()[0]).toContain("Zul"));
  expect(screen.queryByRole("textbox", { name: "Written" })).toBeNull();
  await userEvent.click(screen.getByRole("checkbox", { name: /Thrall/ }));

  await waitFor(() => expect(calls.map((c) => c.method)).toEqual(["PATCH", "PATCH", "POST"]), { timeout: 4000 });
  expect(calls[0].body).toEqual({ before: null, after: { grapheme: "Zul", alias: "zool", confidence: "check" } });
  await screen.findByText("Saved and uploaded");
});

test("an entry marked OK stays in the Not OK list until the filter changes", async () => {
  show();
  await userEvent.click(button("Not OK · 2"));
  await userEvent.click(screen.getByRole("checkbox", { name: /Thrall/ }));
  await waitFor(() => expect(button("Not OK · 1")).toBeTruthy());
  expect(rows()).toHaveLength(2);
  await userEvent.click(button("Not OK · 1"));
  expect(rows()).toHaveLength(1);
});

test("clicking a sound opens it, and Enter saves the change and keeps a stored note", async () => {
  show();
  await userEvent.click(button("“ah-koo-my”"));
  const field = screen.getByRole("textbox", { name: "Respelling" });
  expect(document.activeElement).toBe(field);
  await userEvent.type(field, "e{Enter}");
  await waitFor(() => expect(calls[0]?.body?.after).toEqual({ ...ENTRIES[0], alias: "ah-koo-mye" }));
});

test("a save over someone else's change keeps what was typed and says what is there now", async () => {
  show();
  const theirs = { ...ENTRIES[1], alias: "throll" };
  answer = () => Response.json({ error: "changed", stored: theirs }, { status: 409 });
  await userEvent.click(button("Edit Thrall"));
  const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Respelling" });
  await userEvent.clear(field);
  await userEvent.type(field, "thrahl{Enter}");
  expect((await screen.findByRole("alert")).textContent).toContain("throll");
  expect(field.value).toBe("thrahl");

  answer = ({ body }) => Response.json({ entry: body?.after, sync: "synced" });
  await userEvent.click(button("Save"));
  await waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1].body?.before).toEqual(theirs);
});

test("a removal saves at once and can be undone in place", async () => {
  show();
  await userEvent.click(button("Edit Aku'mai"));
  await userEvent.click(button("Remove Aku'mai"));
  await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await waitFor(() => expect(rows()[0]).toContain("ah-koo-my"));
  expect(calls.filter((c) => c.method === "PATCH").map((c) => c.body)).toEqual([
    { before: ENTRIES[0], after: null },
    { before: null, after: ENTRIES[0] },
  ]);
});

test("another language's page keeps its language and offers no preview", async () => {
  show("deDE");
  const row = within(screen.getAllByRole("listitem")[1]);
  expect(row.queryByRole("button", { name: "Word" })).toBeNull();
  expect(row.getAllByRole("link").map((link) => link.getAttribute("href")!.split("?")[0])).toEqual([
    "/deDE/quests",
    "/deDE/places",
    "/deDE/readables",
  ]);
  await userEvent.click(row.getByRole("checkbox"));
  await waitFor(() => expect(calls[0].url).toContain("lang=deDE"));
});
