// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";
import { Toaster } from "@/components/ui/toast";
import { EN } from "@/lib/ui-text/en";
import type { ResultLine, SearchResult } from "@/lib/places/search";

import { Explorer } from "./Explorer";
import { placesSection } from "./sections";

const navigation = vi.hoisted(() => ({
  push: vi.fn(),
  params: new URLSearchParams(),
}));

// The page's address, which names its team.
const address = vi.hoisted(() => ({ path: "/deDE/places" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => address.path,
  useSearchParams: () => navigation.params,
}));
vi.mock("@/lib/auth-client", () => ({ useSession: () => ({ data: null }) }));
vi.mock("@/components/useCan", () => ({
  useCan: () => (capability: string) => capability === "regenerate" || capability === "text",
}));

const goldshire: ResultLine = {
  id: "s:1429:goldshire",
  kind: "subzone",
  mapID: 1429,
  zoneName: "Elwynn",
  name: "Goldshire",
  text: "A town at a crossroads.",
  spoken: "A town at a crossroads.",
  chars: 23,
  short: true,
  file: "s-1429-goldshire",
  state: "current",
  take: {
    file: "s-1429-goldshire",
    version: 2,
    textHash: "h",
    characters: 23,
    credits: null,
    modelId: null,
    voiceId: null,
    durationSec: 1.5,
    createdAt: "2026-11-01T00:00:00Z",
    takes: 1,
  } as unknown as ResultLine["take"],
  reportsOpen: 0,
  dirty: false,
  madeBy: null,
  override: null,
};

const result: SearchResult = {
  lines: [goldshire],
  total: 1,
  totalChars: 23,
  counts: { all: 1, untranslated: 0, current: 1, stale: 0, missing: 0 },
  dirty: 0,
  offset: 0,
  limit: 50,
};

const fetchMock = vi.fn();

beforeEach(() => {
  navigation.push.mockReset();
  navigation.params = new URLSearchParams("q=town");
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) =>
    url.startsWith("/api/places/search")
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
  // jsdom has no media playback.
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  Element.prototype.scrollIntoView = () => {};
});
afterEach(cleanup);

/** The explorer at a team's address, or the core team's (null), which names no team. */
function explorer(team: string | null, ai = true) {
  address.path = team ? `/${team}/deDE/places` : "/deDE/places";
  render(
    <LangProvider lang="deDE">
      <Toaster>
        <Explorer section={placesSection([], EN.sectionLabels.places)} ai={ai} />
      </Toaster>
    </LangProvider>,
  );
}

const searches = () => fetchMock.mock.calls.map(([url]) => url as string).filter((url) => url.includes("/search"));
const regenerate = () => screen.queryAllByRole("button", { name: /regenerate/i });
const overrideButton = () => screen.queryByRole("button", { name: "Override the text of Goldshire" });
const pencil = () => screen.queryByRole("button", { name: "Edit the text of Goldshire" });
const audioSrc = () => document.querySelector("audio")?.getAttribute("src") ?? null;

async function playGoldshire() {
  await userEvent.setup().click(await screen.findByRole("button", { name: "Play Goldshire" }));
  await waitFor(() => expect(audioSrc()).not.toBeNull());
}

test("a team's address names its team in every call and every take, with every control", async () => {
  explorer("main-crew");
  await screen.findByText("A town at a crossroads.");

  expect(searches()).not.toHaveLength(0);
  for (const url of searches()) expect(new URL(url, "http://x").searchParams.get("team")).toBe("main-crew");
  await userEvent.setup().click(screen.getByRole("button", { name: "More actions for Goldshire" }));
  expect(regenerate()).not.toHaveLength(0);

  await playGoldshire();
  expect(new URL(audioSrc()!, "http://x").searchParams.get("team")).toBe("main-crew");
});

test("the core team's address keeps every control and sends no team", async () => {
  explorer(null);
  await screen.findByText("A town at a crossroads.");

  for (const url of searches()) expect(url).not.toContain("team=");
  expect(pencil()).not.toBeNull();
  // Regenerate, Override and Report sit behind the row's More menu once the row has Edit.
  expect(screen.queryByRole("button", { name: "Report a problem with Goldshire" })).toBeNull();
  expect(overrideButton()).toBeNull();
  await userEvent.setup().click(screen.getByRole("button", { name: "More actions for Goldshire" }));
  expect(regenerate()).not.toHaveLength(0);
  expect(overrideButton()).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Report a problem with Goldshire" })).not.toBeNull();

  await playGoldshire();
  expect(audioSrc()).not.toContain("team=");
});

test("a voice actor team's explorer offers no regenerating", async () => {
  explorer("voice-actors", false);
  await screen.findByText("A town at a crossroads.");

  await userEvent.setup().click(screen.getByRole("button", { name: "More actions for Goldshire" }));
  expect(screen.queryByRole("button", { name: "Report a problem with Goldshire" })).not.toBeNull();
  expect(regenerate()).toHaveLength(0);
});

test("a voice actor team's explorer shows recordings, with no take or voice column", async () => {
  const recordable = { ...result, recordable: true as const, madeBy: { models: [], authors: [] } };
  fetchMock.mockImplementation(async (url: string) =>
    url.startsWith("/api/places/search") ? Response.json(recordable) : new Response("{}", { status: 404 }),
  );
  explorer("voice-actors", false);
  await screen.findByRole("columnheader", { name: "Voice actor" });

  expect(screen.queryByRole("columnheader", { name: "Audio" })).toBeNull();
  expect(screen.queryByRole("columnheader", { name: "Made by" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Choose which of/ })).toBeNull();
  expect(document.querySelectorAll("tbody tr:not(.cat-group) > td")).toHaveLength(document.querySelectorAll("thead th").length);
});

test("a second click on the row's button pauses the line, and a third resumes it", async () => {
  vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(async function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("play"));
  });
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("pause"));
  });
  explorer(null);
  const user = userEvent.setup();

  await playGoldshire();
  const plays = vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length;
  await user.click(await screen.findByRole("button", { name: "Pause Goldshire" }));
  expect(pause).toHaveBeenCalledTimes(1);
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(plays);

  await user.click(await screen.findByRole("button", { name: "Play Goldshire" }));
  await screen.findByRole("button", { name: "Pause Goldshire" });

  // j on the last line replays it; it must not act as the button and pause.
  await user.keyboard("j");
  expect(pause).toHaveBeenCalledTimes(1);

  document.querySelector("audio")!.dispatchEvent(new Event("error"));
  await screen.findByRole("button", { name: "Play Goldshire" });
});
