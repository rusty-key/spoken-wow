/** What fish.audio is sent, and what is kept of its answer. ffmpeg is real; fish.audio is not. */
import { decode as unpack } from "@msgpack/msgpack";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CorpusLine } from "@/lib/corpus";

import { decode, encodeMp3, FRAME, RATE, wavOf } from "./audio";
import type { InfillTake } from "./store";

vi.mock("server-only", () => ({}));

let master: Buffer | null;
const kept = new Map<string, Buffer>();
const addClip = vi.fn(async (clip: object) => ({ id: "1", ...clip }));
const lineTake = vi.fn(async (_line: CorpusLine, _lang: string, _version: number) => master);
vi.mock("./store", () => ({ addClip }));
vi.mock("@/lib/voice-design/sources", () => ({ lineTake }));
vi.mock("@/lib/voice-design/audio", () => ({
  keepDesignAudio: async (data: Buffer) => {
    const sha = `sha-${kept.size}`;
    kept.set(sha, data);
    return sha;
  },
}));

const { makeClip, suggestSpans } = await import("./make");

const take: InfillTake = {
  line: { originalText: "Bring a $r, brave $c.", playerGender: null } as CorpusLine,
  shown: "Bring a traveler, brave adventurer.",
  version: 4,
  wordTimes: [0, 0.4, 0.6, 1.6, 2],
};
const spans = [{ start: 0.6, end: 1.2 }, { start: 2, end: 2.6 }];

type Sent = { audio: Uint8Array; transcript: string; prefix_frames: number; suffix_frames: number };
const sent: Sent[] = [];

/** Answers as fish.audio does: whole frames, the span replaced by five of its own. */
const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
  const body = unpack(init!.body as Uint8Array) as Sent;
  sent.push(body);
  const frames = Math.ceil((await decode(Buffer.from(body.audio))).length / FRAME);
  return new Response(new Uint8Array(wavOf(new Int16Array((frames - body.suffix_frames + body.prefix_frames + 5) * FRAME))));
});
const options = { apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch };

beforeEach(async () => {
  sent.length = 0;
  kept.clear();
  addClip.mockClear();
  fetchImpl.mockClear();
  master = await encodeMp3(new Int16Array(RATE * 3).map((_, i) => 6000 * Math.sin(i / 20)));
});

describe("making a clip", () => {
  it("replaces the last word first, and widens a span to an article that changes", async () => {
    const made = await makeClip("quests/1-accept.mp3", take, { race: "orc", class: "mage" }, spans, "u", options);
    expect(made.ok).toBe(true);
    expect(sent.map((each) => each.transcript)).toEqual(["Bring a traveler, brave mage.", "Bring an orc, brave mage."]);
    // From before "a" is heard, ahead of its time and not of the word before it.
    expect(sent[1].prefix_frames).toBeLessThan(Math.round((0.4 * RATE) / FRAME));
    expect(sent[1].prefix_frames).toBeGreaterThanOrEqual(Math.floor((0.2 * RATE) / FRAME));
    expect(addClip).toHaveBeenCalledWith(
      expect.objectContaining({ takeVersion: 4, race: "orc", class: "mage", transcript: "Bring an orc, brave mage." }),
    );
    // The answer is silent, so only the patched clip has the take's sound.
    const { patchedSha256, rawSha256 } = addClip.mock.calls[0][0] as { patchedSha256: string; rawSha256: string };
    const loudest = async (sha: string) => (await decode(kept.get(sha)!)).reduce((most, sample) => Math.max(most, sample), 0);
    expect(await loudest(patchedSha256)).toBeGreaterThan(4000);
    expect(await loudest(rawSha256)).toBeLessThan(100);
  });

  it("spends nothing on spans that overlap, run past the clip or miss a word", async () => {
    const reader = { race: "orc", class: "mage" };
    for (const bad of [[spans[0]], [spans[0], { start: 1, end: 2 }], [spans[0], { start: 2, end: 9 }]]) {
      await expect(makeClip("f", take, reader, bad, "u", options)).rejects.toThrow(/word/);
    }
    await expect(makeClip("f", take, { race: null, class: "mage" }, spans, "u", options)).rejects.toThrow(/race/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps nothing when fish.audio refuses", async () => {
    fetchImpl.mockResolvedValueOnce(Response.json({ message: "no credit" }, { status: 402 }));
    const made = await makeClip("f", take, { race: "troll", class: "mage" }, spans, "u", options);
    expect(made).toMatchObject({ ok: false, failure: { kind: "quota" } });
    expect(kept.size).toBe(0);
    expect(addClip).not.toHaveBeenCalled();
  });

  it("says so when fish.audio's answer cannot be used", async () => {
    for (const answer of [Buffer.from("not audio"), wavOf(new Int16Array(FRAME))]) {
      fetchImpl.mockResolvedValueOnce(new Response(new Uint8Array(answer)));
      const made = await makeClip("f", take, { race: "troll", class: "mage" }, spans, "u", options);
      expect(made).toMatchObject({ ok: false, failure: { kind: "upstream", message: expect.stringMatching(/fish\.audio/) } });
    }
    expect(addClip).not.toHaveBeenCalled();
  });

  it("gives all of a clip's requests one deadline, inside the minute the proxy waits", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    await makeClip("f", take, { race: "troll", class: "mage" }, spans, "u", options);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(timeout.mock.calls[0][0]).toBeLessThan(55_000);
    timeout.mockRestore();
  });

  it("cuts the take whose times it was given, not whichever is live by then", async () => {
    await suggestSpans(take);
    expect(lineTake).toHaveBeenLastCalledWith(take.line, "enUS", 4);
  });

  it("says when the take's audio was not kept", async () => {
    master = null;
    await expect(suggestSpans(take)).rejects.toThrow(/not kept/);
  });
});

it("suggests no span for a take with no word times", async () => {
  expect((await suggestSpans({ ...take, wordTimes: null })).spans).toEqual([null, null]);
});
