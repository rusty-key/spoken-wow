import { beforeEach, expect, it, vi } from "vitest";

import type { Game } from "@/lib/game";
import type { Speaker } from "@/lib/generation/speakers/speaker";

const mocked = vi.hoisted(() => ({ game: "classic" as Game, narrated: vi.fn(), together: vi.fn() }));

vi.mock("@/lib/teams/store", async (original) => ({
  ...(await original<typeof import("@/lib/teams/store")>()),
  gameOf: async () => mocked.game,
}));
vi.mock("@/lib/generation/narrated", () => ({ regenerateNarrated: mocked.narrated, regenerateTogether: mocked.together }));
vi.mock("./catalogue", () => ({
  catalogue: async () => [
    { id: "b:1", file: "b1", text: "Hail, $N.", spoken: "Hail.", spokenLines: "Hail.", hash: "h", hashLines: "h", generatable: true },
    ...[1, 2].map((n) => ({
      id: `b:1${n}`, file: `b1${n}`, bookId: "9", pageNumber: n, text: `Page ${n}.`, spoken: `Page ${n}.`, spokenLines: `Page ${n}.`,
      hash: `h${n}`, hashLines: `l${n}`, generatable: true,
    })),
  ],
}));
vi.mock("./tools", async (original) => ({
  ...(await original<typeof import("./tools")>()),
  shownPage: (_text: string, _lang: string, game: Game) => `in ${game}'s words`,
}));

const { regenerateBook, regenerateBookLine } = await import("./regenerate");

beforeEach(() => {
  mocked.narrated.mockReset();
  mocked.narrated.mockResolvedValue({ ok: false });
});

it.each(["classic", "retail"] as const)("shows a %s page in that game's player words", async (game) => {
  mocked.game = game;
  await regenerateBookLine("b:1", "u1", { speaker: { provider: "elevenlabs", modelId: "eleven_v4" } as Speaker, lang: "deDE" });
  expect(mocked.narrated.mock.calls[0][1].shown).toBe(`in ${game}'s words`);
});

it.each([
  ["elevenlabs", "eleven_v4", "Page 1.\nPage 2."],
  ["fish", "s3-pro", "Page 1.\n\nPage 2."],
  // A break here would send each page as a request of its own.
  ["fish", "s2.1-pro-free", "Page 1. Page 2."],
] as const)("joins a book's pages for %s %s", async (provider, modelId, text) => {
  mocked.together.mockReset().mockResolvedValue({ ok: false });
  await regenerateBook("9", "u1", { speaker: { provider, modelId } as Speaker });
  expect(mocked.together.mock.calls[0][2]).toBe(text);
});
