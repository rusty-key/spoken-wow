// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";
import type { StorySummary } from "@/lib/stories/store";

import { StoryList } from "./StoryList";

const viewer = vi.hoisted(() => ({ role: "admin" }));
const address = vi.hoisted(() => ({ query: "" }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
  usePathname: () => "/stories",
  useSearchParams: () => new URLSearchParams(address.query),
}));
vi.mock("@/lib/auth-client", () => ({ useSession: () => ({ data: { user: { id: "u", role: viewer.role } } }) }));

const story = (id: string, change: Partial<StorySummary>): StorySummary => ({
  id,
  title: id,
  teller: "horde",
  places: [],
  version: 1,
  lines: 5,
  voicedLines: 4,
  archivedAt: null,
  ...change,
});
const STORIES = [
  story("wife", { title: "Mankrik's Wife", places: [1413] }),
  story("wall", { title: "The Wall", teller: "alliance" }),
  story("old", { title: "Old Tale", archivedAt: "2026-12-29T10:00:00Z" }),
];
const CLIPS = {
  wife: { total: 8, ready: 5, outdated: 2, missing: 1, "no-voice": 0 },
  wall: { total: 8, ready: 6, outdated: 0, missing: 0, "no-voice": 2 },
};

beforeEach(() => {
  viewer.role = "admin";
});
afterEach(cleanup);

function titles(query: string): string[] {
  address.query = query;
  render(
    <LangProvider lang="enUS">
      <StoryList stories={STORIES} zones={[["The Barrens", 1413]]} clips={CLIPS} />
    </LangProvider>,
  );
  return screen.queryAllByRole("row").slice(1).map((row) => row.querySelector("a")!.textContent!);
}

it.each([
  ["", ["Mankrik's Wife", "The Wall"]],
  ["q=barrens", ["Mankrik's Wife"]],
  ["teller=alliance", ["The Wall"]],
  ["audio=needed", ["Mankrik's Wife"]],
  ["audio=ready", ["The Wall"]],
  ["archived=1", ["Old Tale"]],
  ["q=nothing", []],
])("?%s lists %j", (query, expected) => {
  expect(titles(query)).toEqual(expected);
});

it("counts each story's clips", () => {
  titles("");
  expect(screen.getByText("5 / 8 ready, 2 outdated")).toBeTruthy();
  expect(screen.getByText("6 / 8 ready")).toBeTruthy();
});

it("keeps the caret in the search as the list narrows", async () => {
  titles("");
  const field = screen.getByRole("searchbox") as HTMLInputElement;
  await userEvent.setup().type(field, "wll");
  await userEvent.setup().type(field, "a", { initialSelectionStart: 1, initialSelectionEnd: 1 });
  expect([field.value, field.selectionStart]).toEqual(["wall", 2]);
  expect(screen.getAllByRole("row")).toHaveLength(2);
  expect(window.location.search).toBe("?q=wall");
  window.history.replaceState(null, "", "/");
});

it("offers tellers to a site admin, and a new story to who may write", () => {
  titles("");
  expect(screen.getByRole("link", { name: "New story" }).getAttribute("href")).toBe("/stories/new");
  expect(screen.getByRole("button", { name: "Tellers" })).toBeTruthy();
  cleanup();
  viewer.role = "member";
  titles("");
  expect(screen.queryByRole("link", { name: "New story" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Tellers" })).toBeNull();
});

it("saves the tellers as they were changed", async () => {
  const orc = { race: "orc", gender: "male", side: "horde", flavor: "standard", enabled: true, voice: "orc-male-standard", flavors: ["standard", "warrior"] };
  const send = vi.fn(async (_url: string, init: RequestInit) => Response.json(init.method === "GET" ? { tellers: [orc] } : { ok: true }));
  vi.stubGlobal("fetch", send);
  titles("");
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Tellers" }));
  await user.selectOptions(await screen.findByRole("combobox", { name: "Voice type of Orc, male" }), "None");
  await user.click(screen.getByRole("checkbox", { name: "Orc, male" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(refresh).toHaveBeenCalledOnce();
  expect(JSON.parse(send.mock.calls[1][1].body as string)).toEqual({
    tellers: [{ race: "orc", gender: "male", flavor: null, enabled: false }],
  });
});
