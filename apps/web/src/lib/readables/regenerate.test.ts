import { beforeEach, expect, it, vi } from "vitest";

import type { Game } from "@/lib/game";
import type { Speaker } from "@/lib/generation/speakers/speaker";

const mocked = vi.hoisted(() => ({ game: "classic" as Game, narrated: vi.fn() }));

vi.mock("@/lib/teams/store", async (original) => ({
  ...(await original<typeof import("@/lib/teams/store")>()),
  gameOf: async () => mocked.game,
}));
vi.mock("@/lib/generation/narrated", () => ({ regenerateNarrated: mocked.narrated }));
vi.mock("./catalogue", () => ({
  catalogue: async () => [
    { id: "b:1", file: "b1", text: "Hail, $N.", spoken: "Hail.", spokenLines: "Hail.", hash: "h", hashLines: "h", generatable: true },
  ],
}));
vi.mock("./tools", async (original) => ({
  ...(await original<typeof import("./tools")>()),
  shownPage: (_text: string, _lang: string, game: Game) => `in ${game}'s words`,
}));

const { regenerateBookLine } = await import("./regenerate");

beforeEach(() => {
  mocked.narrated.mockReset();
  mocked.narrated.mockResolvedValue({ ok: false });
});

it.each(["classic", "retail"] as const)("shows a %s page in that game's player words", async (game) => {
  mocked.game = game;
  await regenerateBookLine("b:1", "u1", { speaker: { provider: "elevenlabs", modelId: "eleven_v4" } as Speaker, lang: "deDE" });
  expect(mocked.narrated.mock.calls[0][1].shown).toBe(`in ${game}'s words`);
});
