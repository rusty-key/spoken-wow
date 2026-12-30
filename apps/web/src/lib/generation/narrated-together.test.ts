import { beforeEach, expect, it, vi } from "vitest";

import type { Speaker, Spoken } from "./speakers/speaker";

const mocked = vi.hoisted(() => ({ commit: vi.fn(), locked: [] as string[][], busy: false }));

vi.mock("@/lib/takes/commit", () => ({ commitTake: mocked.commit }));
vi.mock("@/lib/places/tools", () => ({ durationOf: async () => 1 }));
vi.mock("./lock", async (original) => {
  const lock = await original<typeof import("./lock")>();
  return {
    ...lock,
    withTakeLocks: async (_source: string, files: string[], work: () => Promise<unknown>) => {
      mocked.locked.push([...files]);
      return mocked.busy ? lock.BUSY : work();
    },
  };
});
vi.mock("./page-cuts", async (original) => ({
  ...(await original<typeof import("./page-cuts")>()),
  cutPages: async (_audio: Buffer, words: { word: string; start: number }[], starts: number[]) =>
    starts.map((from, i) => ({ audio: Buffer.from(`page ${i}`), words: words.slice(from, starts[i + 1]), outputFormat: "cut" })),
}));

const { regenerateTogether, shareOut } = await import("./narrated");

const line = (n: number, spoken: string) => ({ lineId: `b:${n}`, file: `${n}`, spoken, shown: spoken, hash: `h${n}` });
const TEXT = "The war broke out in Lordaeron. He went home.";
const book = [line(1, "The war broke out in"), line(2, "Lordaeron. He went home.")];

function speaker(words: string, provider: Speaker["provider"] = "elevenlabs") {
  const speak = vi.fn(async (): Promise<Spoken> => ({
    ok: true,
    audio: Buffer.from("book"),
    leadIn: false,
    leadInSec: null,
    credits: 25,
    costUsd: null,
    words: words.split(" ").map((word, start) => ({ word, start })),
    made: { modelId: "eleven_v4", settings: {}, outputFormat: "mp3_44100_128", dictionaryId: null, dictionaryVersion: null },
  }));
  const made: Speaker = {
    provider,
    modelId: "eleven_v4",
    voices: async () => ({ ids: new Map([["narrator-male", "v"]]), error: null }),
    missing: (voice) => `no ${voice}`,
    speak,
  };
  return { made, speak };
}

beforeEach(() => {
  mocked.commit.mockReset().mockResolvedValue({ version: 3 });
  mocked.locked.length = 0;
  mocked.busy = false;
});

it("reads the pages in one request and keeps a take of each, sharing the cost", async () => {
  const { made, speak } = speaker("The war broke out in Lordaeron. He went home.");
  const result = await regenerateTogether("readables", book, [" "], "u1", { speaker: made });

  expect(speak).toHaveBeenCalledTimes(1);
  expect(speak.mock.calls[0]).toMatchObject([{ turns: [{ text: TEXT }] }]);
  expect(mocked.locked).toEqual([["1", "2"]]);
  expect(result).toEqual({
    ok: true,
    pages: [{ lineId: "b:1", version: 3 }, { lineId: "b:2", version: 3 }],
    credits: 25,
    costUsd: null,
  });
  const kept = mocked.commit.mock.calls.map(([, file, audio, fields]) => [file, String(audio), fields.spokenHash]);
  expect(kept).toEqual([["1", "page 0", "h1"], ["2", "page 1", "h2"]]);
  expect(mocked.commit.mock.calls.reduce((sum, [, , , fields]) => sum + fields.credits, 0)).toBe(25);
});

it("replaces no page when it cannot tell where they start", async () => {
  const { made } = speaker("something else was read here entirely for some reason");
  const result = await regenerateTogether("readables", book, [" "], "u1", { speaker: made });
  expect(result.ok).toBe(false);
  expect(mocked.commit).not.toHaveBeenCalled();
});

it("spends nothing on a provider that times no words, or on a book already being made", async () => {
  const untimed = speaker("", "voicestudio");
  expect((await regenerateTogether("readables", book, [" "], "u1", { speaker: untimed.made })).ok).toBe(false);
  expect(untimed.speak).not.toHaveBeenCalled();

  mocked.busy = true;
  const taken = speaker("The war broke out in Lordaeron. He went home.");
  expect((await regenerateTogether("readables", book, [" "], "u1", { speaker: taken.made })).ok).toBe(false);
  expect(taken.speak).not.toHaveBeenCalled();
});

it("shares a total out in whole numbers that add up to it", () => {
  expect(shareOut(10, [1, 1, 1])).toEqual([3, 4, 3]);
  expect(shareOut(2033, [518, 493, 244]).reduce((sum, share) => sum + share, 0)).toBe(2033);
});
