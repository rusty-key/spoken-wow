// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";
import type { ReportGroup } from "@/lib/reports/rows";
import type { Report } from "@/lib/reports/reports";

import SortQueue from "./SortQueue";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/deDE/reports/sort/quests",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth-client", () => ({ useSession: () => ({ data: null }) }));

const LINE = "q:1:accept";
const line = {
  lineId: LINE,
  key: `${LINE}|0`,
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
  audioPath: "quests/1-accept.mp3",
  hasAudio: true,
  take: { version: 1, takes: 1 },
  override: null,
  voiceable: true,
};
const report = { id: 7, source: "quests", lineId: LINE, target: LINE, category: "wrong_text", body: "Typo", status: "open" } as Report;
const group = { key: LINE, reports: [report] } as unknown as ReportGroup;
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) =>
    url.startsWith("/api/quests/search")
      ? Response.json({ lines: [line], total: 1 })
      : Response.json({ versions: [] }),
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
});
afterEach(cleanup);

function queue(may: { canEditText: boolean; canOverride: boolean }) {
  render(
    <LangProvider lang="deDE">
      <SortQueue
        source="quests"
        groups={[group]}
        canRegenerate={may.canOverride}
        {...may}
        canContribute={false}
        showNpcPage={false}
        latestPacks={{}}
        addressLines={{}}
      />
    </LangProvider>,
  );
}

const button = (name: RegExp) => screen.queryByRole("button", { name }) as HTMLButtonElement | null;
const readsOriginal = () => fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/quests/lines/text?"));

test("a text maintainer fixes a reported line's original from its card", async () => {
  queue({ canEditText: true, canOverride: false });
  await waitFor(() => expect(button(/^Edit/)?.disabled).toBe(false));
  expect(button(/^Override/)).toBeNull();
  await userEvent.setup().click(button(/^Edit/)!);
  await waitFor(() => expect(readsOriginal()).toBe(true));
});

test("whoever overrides alone gets the override, from the button and from E", async () => {
  queue({ canEditText: false, canOverride: true });
  await waitFor(() => expect(button(/^Override/)?.disabled).toBe(false));
  expect(button(/^Edit/)).toBeNull();
  await userEvent.setup().keyboard("e");
  expect(await screen.findByRole("dialog", { name: "What should this line say?" })).not.toBeNull();
  expect(readsOriginal()).toBe(false);
});

test("somebody who may do both is offered each", async () => {
  queue({ canEditText: true, canOverride: true });
  await waitFor(() => expect(button(/^Edit/)?.disabled).toBe(false));
  expect(button(/^Override/)?.disabled).toBe(false);
});
