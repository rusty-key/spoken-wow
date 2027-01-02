// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";
import { Toaster } from "@/components/ui/toast";
import type { ResultLine, SearchResult } from "@/lib/readables/search";

import { Explorer } from "./Explorer";

// The page's address, which names its team.
const address = vi.hoisted(() => ({ path: "/deDE/readables" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => address.path,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth-client", () => ({ useSession: () => ({ data: null }) }));
vi.mock("@/components/useCan", () => ({
  useCan: () => (capability: string) => capability === "regenerate" || capability === "text",
}));

const page: ResultLine = {
  id: "b:12",
  pageId: 12,
  key: "12",
  bookId: "12",
  pageNumber: 1,
  pageCount: 1,
  title: "Ein Brief",
  ownerKind: "item",
  ownerIds: [1],
  material: 1,
  text: "Lieber Freund.",
  spoken: "Lieber Freund.",
  chars: 14,
  file: "12",
  generatable: true,
  skipReason: null,
  state: "current",
  take: { version: 1, takes: 1, durationSec: 1 } as unknown as ResultLine["take"],
  reportsOpen: 0,
  dirty: false,
  madeBy: null,
  override: null,
};
const result: SearchResult = {
  lines: [page],
  total: 1,
  totalChars: 14,
  counts: { all: 1, untranslated: 0, current: 1, stale: 0, missing: 0 },
  dirty: 0,
  offset: 0,
  limit: 50,
};
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) =>
    url.startsWith("/api/readables/search")
      ? new Response(JSON.stringify(result), { status: 200 })
      : new Response("{}", { status: 404 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  Element.prototype.scrollIntoView = () => {};
});
afterEach(cleanup);

/** The explorer at a team's address, or the core team's (null), which names no team. */
function explorer(team: string | null, ai = true) {
  address.path = team ? `/${team}/deDE/readables` : "/deDE/readables";
  render(
    <LangProvider lang="deDE">
      <Toaster>
        <Explorer books={[]} ai={ai} />
      </Toaster>
    </LangProvider>,
  );
}

const named = (name: RegExp) => screen.queryAllByRole("button", { name });
const audioSrc = () => document.querySelector("audio")?.getAttribute("src") ?? null;

test("a team's address names its team in every call and every take", async () => {
  explorer("main-crew");
  await userEvent.setup().click(await screen.findByRole("button", { name: "Play page 1 of Ein Brief" }));
  await waitFor(() => expect(audioSrc()).not.toBeNull());

  const searches = fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/search"));
  expect(searches).not.toHaveLength(0);
  for (const url of searches) expect(new URL(url, "http://x").searchParams.get("team")).toBe("main-crew");
  expect(new URL(audioSrc()!, "http://x").searchParams.get("team")).toBe("main-crew");
});

test("the core team's address keeps every control and sends no team", async () => {
  explorer(null);
  await screen.findByRole("button", { name: "Play page 1 of Ein Brief" });

  for (const [url] of fetchMock.mock.calls) expect(String(url)).not.toContain("team=");
  // Regenerate, Override and Report sit behind the row's More menu once the row has Edit.
  expect(named(/^Report /)).toHaveLength(0);
  expect(named(/^Override/)).toHaveLength(0);
  await userEvent.setup().click(screen.getAllByRole("button", { name: /^More actions for / })[0]);
  expect(named(/^Override/)).toHaveLength(1);
  expect(named(/^Regenerate page/)).toHaveLength(1);
  expect(named(/^Report /)).toHaveLength(1);
});

test("a voice actor team's explorer offers no regenerating", async () => {
  explorer("voice-actors", false);
  await screen.findByRole("button", { name: "Play page 1 of Ein Brief" });

  await userEvent.setup().click(screen.getAllByRole("button", { name: /^More actions for / })[0]);
  expect(named(/^Report /)).toHaveLength(1);
  expect(named(/^Regenerate page/)).toHaveLength(0);
});

test("a voice actor team's explorer shows recordings, with no take or voice column", async () => {
  const recordable = { ...result, recordable: true as const, madeBy: { models: [], authors: [] } };
  fetchMock.mockImplementation(async (url: string) =>
    url.startsWith("/api/readables/search") ? Response.json(recordable) : new Response("{}", { status: 404 }),
  );
  explorer("voice-actors", false);
  await screen.findByRole("columnheader", { name: "Voice actor" });

  expect(screen.queryByRole("columnheader", { name: "Audio" })).toBeNull();
  expect(screen.queryByRole("columnheader", { name: "Made by" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Choose which of/ })).toBeNull();
  expect(document.querySelectorAll("tbody tr:not(.cat-group) > td")).toHaveLength(document.querySelectorAll("thead th").length);
});

test("a book of several pages offers its pages one by one and the book as a whole", async () => {
  const pages = [1, 2].map((pageNumber) => ({ ...page, id: `b:${11 + pageNumber}`, pageNumber, pageCount: 2 }));
  fetchMock.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/readables/regenerate/book")) {
      return Response.json({ ok: true, pages: pages.map(({ id }) => ({ lineId: id, version: 2 })) });
    }
    if (!url.startsWith("/api/readables/search")) return new Response("{}", { status: 404 });
    return Response.json(url.includes("ids=1") ? { ids: pages.map(({ id }) => id), totalChars: 28 } : { ...result, lines: pages, total: 2 });
  });
  explorer(null);
  const user = userEvent.setup();
  const whole = await screen.findByRole("button", { name: "Regenerate every page of Ein Brief in one reading" });
  expect(whole.textContent).toBe("Regenerate book");
  await user.click(screen.getAllByRole("button", { name: /^More actions for / })[0]);
  expect(named(/^Regenerate page 1 of/)[0].textContent).toBe("Regenerate page");
  await user.keyboard("{Escape}");

  await user.click(whole);
  await user.click(await screen.findByRole("button", { name: /^Regenerate 2 / }));
  await waitFor(() => expect(screen.getAllByText("v2")).toHaveLength(2));
  const [, sent] = fetchMock.mock.calls.find(([url]) => String(url).startsWith("/api/readables/regenerate/book"))!;
  expect(JSON.parse(sent.body)).toEqual({ bookId: "12" });
});

test("a one-page book has no book button", async () => {
  explorer(null);
  await screen.findByRole("button", { name: "Play page 1 of Ein Brief" });
  expect(named(/in one reading$/)).toHaveLength(0);
});
