import { describe, expect, it, vi } from "vitest";

import {
  blindLabels,
  buildDifferencePrompt,
  buildPrompt,
  buildReferenceDifferencePrompt,
  buildRevisePrompt,
  compareBlind,
  describeDifference,
  describeReferenceDifference,
  GEMINI_MODEL,
  reviseVoice,
  verifyGeminiKey,
  writeDirections,
} from "./gemini";

describe("verifyGeminiKey", () => {
  it("lists the models, which costs nothing, with the key in its header", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ models: [] }));
    expect(await verifyGeminiKey("k-123", { fetchImpl })).toEqual({ tier: null });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://generativelanguage.googleapis.com/v1beta/models",
      expect.objectContaining({ headers: { "x-goog-api-key": "k-123" } }),
    );
  });

  it("refuses a key Gemini rejects, with what Gemini said", async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":{"message":"API key not valid"}}', { status: 400 }));
    await expect(verifyGeminiKey("bad", { fetchImpl })).rejects.toThrow(/API key not valid/);
  });
});

/** Gemini's streamed answer: the text in two chunks, then the finish and the token counts. */
const sse = (text: string, finish = "STOP") => {
  const half = Math.ceil(text.length / 2);
  const chunks = [
    { candidates: [{ content: { parts: [{ text: text.slice(0, half) }] } }] },
    { candidates: [{ content: { parts: [{ text: text.slice(half) }] }, finishReason: finish }], usageMetadata: { thoughtsTokenCount: 900, candidatesTokenCount: 40 } },
  ];
  return new Response(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\r\n\r\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });
};

const answer = (voices: Record<string, object>) =>
  sse(JSON.stringify({ voices, rankings: {} }));
const voice = { voice_design_prompt: "A gruff orc.", preview_text: "x".repeat(120) };

describe("blindLabels", () => {
  it("gives every slot a letter, in an order the random source decides", () => {
    const labels = blindLabels(["orc-male-guard", "orc-male-shady", "orc-male-standard"], () => 0);
    expect(Object.keys(labels)).toEqual(["A", "B", "C"]);
    expect(new Set(Object.values(labels))).toEqual(new Set(["orc-male-guard", "orc-male-shady", "orc-male-standard"]));
  });
});

describe("buildPrompt", () => {
  const prompt = buildPrompt({
    race: "orc",
    gender: "male",
    flavors: [
      { label: "A", npcs: ["Ulathek", "Snarl"], measures: null },
      { label: "B", npcs: ["Razor Hill Grunt"], measures: { f0Hz: 98 } as never },
    ],
  });

  it("names every recording and who uses it", () => {
    for (const text of ["Recording A", "Recording B", "Ulathek", "Snarl", "Razor Hill Grunt", "male orc", "98"]) {
      expect(prompt).toContain(text);
    }
  });

  it("never names the flavors, which would tell the listener what to hear", () => {
    expect(prompt).not.toMatch(/shady|guard|standard/);
  });

  it("names a type with no gender by its race alone", () => {
    const genderless = buildPrompt({
      race: "elemental",
      gender: null,
      flavors: [
        { label: "A", npcs: [], measures: null },
        { label: "B", npcs: [], measures: null },
      ],
    });
    expect(genderless).toContain(": an elemental,");
    expect(genderless).toContain("variants of the same race.");
  });

  it("describes a lone recording without comparing or ranking it", () => {
    const alone = buildPrompt({ race: "orc", gender: "male", flavors: [{ label: "A", npcs: ["Cowardly Peon"], measures: null }] });
    expect(alone).toContain("one voice recording, A.");
    expect(alone).toContain("Cowardly Peon");
    expect(alone).not.toMatch(/relative to the others|variants|rankings|same_actor_guess/);
  });
});

describe("compareBlind", () => {
  it("sends the prompt, then each recording under its letter, asking for JSON", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => answer({ A: voice, B: voice }));
    const result = await compareBlind({
      apiKey: "k",
      prompt: "listen",
      clips: [
        { label: "A", audio: Buffer.from("a") },
        { label: "B", audio: Buffer.from("b") },
      ],
      fetchImpl: fetchImpl as never,
    });
    expect(result.voices.A.voice_design_prompt).toBe("A gruff orc.");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:streamGenerateContent?alt=sse`);
    expect(GEMINI_MODEL).toBe("gemini-3.1-pro-preview");
    expect(init.headers).toMatchObject({ "x-goog-api-key": "k" });
    const body = JSON.parse(String(init.body));
    expect(body.generationConfig).toEqual({ responseMimeType: "application/json", temperature: 0.2 });
    expect(body.contents[0].parts).toEqual([
      { text: "listen" },
      { text: "Recording A:" },
      { inline_data: { mime_type: "audio/mpeg", data: Buffer.from("a").toString("base64") } },
      { text: "Recording B:" },
      { inline_data: { mime_type: "audio/mpeg", data: Buffer.from("b").toString("base64") } },
    ]);
  });

  it("refuses an answer about other recordings than it was sent", async () => {
    const fetchImpl = vi.fn(async () => answer({ A: voice, C: voice }));
    await expect(
      compareBlind({ apiKey: "k", prompt: "p", clips: [{ label: "A", audio: Buffer.from("a") }, { label: "B", audio: Buffer.from("b") }], fetchImpl }),
    ).rejects.toThrow(/B/);
  });

  it("refuses an answer that is not JSON", async () => {
    const fetchImpl = vi.fn(async () => sse("Sure! Here"));
    await expect(compareBlind({ apiKey: "k", prompt: "p", clips: [{ label: "A", audio: Buffer.from("a") }], fetchImpl })).rejects.toThrow(/JSON/);
  });

  it("says what Gemini said when it refuses", async () => {
    const fetchImpl = vi.fn(async () => new Response("bad request", { status: 400 }));
    await expect(compareBlind({ apiKey: "k", prompt: "p", clips: [{ label: "A", audio: Buffer.from("a") }], fetchImpl })).rejects.toThrow(/400.*bad request/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("waits and tries again when Gemini is rate limited, one request at a time", async () => {
    const sleep = vi.fn(async () => {});
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("quota", { status: 429 }))
      .mockResolvedValueOnce(answer({ A: voice }));
    await compareBlind({ apiKey: "k", prompt: "p", clips: [{ label: "A", audio: Buffer.from("a") }], fetchImpl, sleep });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("gives up after three rate-limited tries", async () => {
    const fetchImpl = vi.fn(async () => new Response("quota exceeded", { status: 429 }));
    await expect(
      compareBlind({ apiKey: "k", prompt: "p", clips: [{ label: "A", audio: Buffer.from("a") }], fetchImpl, sleep: async () => {} }),
    ).rejects.toThrow(/429.*quota/);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("logs the timing, tokens and finish of each answer", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await compareBlind({ apiKey: "k", prompt: "p", clips: [{ label: "A", audio: Buffer.from("a") }], fetchImpl: vi.fn(async () => answer({ A: voice })) });
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^\[gemini\] answered in .*first text at .*finish STOP, thinking 900 tokens, answer 40 tokens/));
    log.mockRestore();
  });

  it("logs the end of an answer cut off by the timeout, to tell a loop from a stall", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"voices": {\n\n\n\n' }] } }] })}\r\n\r\n`));
      },
      pull(controller) {
        controller.error(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
      },
    });
    await expect(
      compareBlind({ apiKey: "k", prompt: "p", clips: [{ label: "A", audio: Buffer.from("a") }], fetchImpl: vi.fn(async () => new Response(body)) }),
    ).rejects.toThrow("aborted due to timeout");
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/^\[gemini\] cut off after .*finish none.*ends "\{\\"voices\\": \{\\n\\n\\n\\n"$/));
    error.mockRestore();
  });

  it("asks for no consonant or effect wording, and no fixed ending", () => {
    const prompt = buildPrompt({ race: "troll", gender: "male", flavors: [{ label: "A", npcs: [], measures: null }] });
    expect(prompt).toContain("Never describe consonants or sibilants");
    expect(prompt).not.toContain("audiobook recording");
    expect(prompt).not.toContain("Perfect audio quality");
  });
});

const reply = (answer: unknown) =>
  vi.fn(async (_url: string, _init: RequestInit) => sse(JSON.stringify(answer)));

const heard = (fetchImpl: ReturnType<typeof reply>, call = 0) =>
  JSON.parse(String(fetchImpl.mock.calls[call][1].body))
    .contents[0].parts.slice(1)
    .map((p: { inline_data: { data: string } }) => Buffer.from(p.inline_data.data, "base64").toString());

describe("reviseVoice", () => {
  const history = [
    { version: 1, prompt: "A troll. ".repeat(40), reviews: [{ status: "needs-work" as const, note: "Sounds female", observations: [], players: [] }], satisfiedBy: 2 },
    {
      version: 2,
      prompt: "A troll, unmistakably masculine.",
      reviews: [
        {
          status: "needs-work" as const,
          note: "No accent at all",
          observations: [],
          players: [
            { verdict: "off" as const, note: "sounds like a normal human" },
            { verdict: "fits" as const, note: "perfect gruffness" },
            { theme: "too raspy", note: "31 players want less rasp." },
          ],
        },
      ],
      satisfiedBy: null,
    },
  ];
  const input = {
    slot: "troll-male-dark",
    version: 2,
    status: "needs-work",
    history,
    siblings: [{ slot: "troll-male-shaman", version: 3, note: "Trolls need a Jamaican accent" }],
    archetype: "Shady witch doctor",
    prompt: "A troll. Perfect audio quality, dry close-mic studio recording, no reverb or effects.",
    previewText: "Hey mon.",
    line: "Ya got business wit me?",
    numbers: "",
  };

  it("tells Gemini every version's notes, the siblings' notes and the old prompt", () => {
    const text = buildRevisePrompt({ ...input, hasReference: true, hasLive: true });
    for (const part of ["No accent at all", "Doesn't fit: sounds like a normal human", "Fits: perfect gruffness", "Players' theme the reviewer chose to act on [open]: \"too raspy: 31 players want less rasp.\"", "Trolls need a Jamaican accent", "troll-male-shaman v3", "A troll.", "Hey mon.", "Ya got business wit me?"]) {
      expect(text).toContain(part);
    }
    // An old version's prompt is cut short; the one revised is given whole.
    expect(text).toContain(`v1 prompt: "${"A troll. ".repeat(40).slice(0, 200)}…"`);
    expect(text).toContain("Second: the live take of the line below, what players hear now: the target");
    expect(buildRevisePrompt({ ...input, hasReference: true, hasLive: false })).toContain("This line has no live take");
  });

  it("hears the reference, the live take and the version's take, in that order", async () => {
    const fetchImpl = reply([{ heard: "No accent.", prompt: "A troll, thick Jamaican accent.", preview_text: "Hey mon, welcome." }]);
    const revision = await reviseVoice({ ...input, apiKey: "k", reference: Buffer.from("ref"), live: Buffer.from("live"), sample: Buffer.from("smp"), fetchImpl: fetchImpl as never });
    // An array answer is read as its first element.
    expect(revision).toEqual({ heard: "No accent.", prompt: "A troll, thick Jamaican accent.", preview_text: "Hey mon, welcome.", changes: "" });
    expect(heard(fetchImpl)).toEqual(["ref", "live", "smp"]);

    await reviseVoice({ ...input, apiKey: "k", reference: Buffer.from("ref"), live: null, sample: Buffer.from("smp"), fetchImpl: fetchImpl as never });
    expect(heard(fetchImpl, 1)).toEqual(["ref", "smp"]);
    expect(JSON.parse(String(fetchImpl.mock.calls[1][1].body)).contents[0].parts[0].text).toContain("This line has no live take");
  });
});

describe("describeDifference", () => {
  const directing = { prompt: "A bright elven voice.", notes: ["too airy"] };
  const input = { apiKey: "k", slot: "bloodelf-female", version: 3, text: "t", live: Buffer.from("live"), sample: Buffer.from("new"), ...directing };

  it("reads the observation and its opposite as the wish, kept apart, and each aspect's weight", async () => {
    const fetchImpl = reply({
      summary: "Slower.",
      note: "slower and breathier",
      wish: "faster, less breathy",
      aspects: [
        { aspect: "Cadence", reference: "clipped, short pauses", live: "brisk", new: "long pauses after every phrase", matters: "high" },
        { aspect: "Recording", reference: "", live: "clean", new: "clean", matters: "whatever" },
        { aspect: "Broken" },
      ],
      fixes: ["Remove 'breathy'.", "", 3],
    });
    const said = await describeDifference({ ...input, reference: Buffer.from("ref"), fetchImpl: fetchImpl as never });
    expect(said).toEqual({
      summary: "Slower.",
      note: "slower and breathier",
      wish: "faster, less breathy",
      aspects: [
        { aspect: "Cadence", reference: "clipped, short pauses", live: "brisk", new: "long pauses after every phrase", matters: "high" },
        { aspect: "Recording", live: "clean", new: "clean" },
      ],
      fixes: ["Remove 'breathy'."],
    });
    expect(heard(fetchImpl)).toEqual(["ref", "live", "new"]);
  });

  it("compares the two takes alone when the slot has no reference clip", async () => {
    const fetchImpl = reply({ summary: "s", note: "n", wish: "w", aspects: [] });
    await describeDifference({ ...input, reference: null, fetchImpl: fetchImpl as never });
    expect(heard(fetchImpl)).toEqual(["live", "new"]);
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1].body)).contents[0].parts[0].text).not.toContain("original game voice");
  });

  it("names an earlier take the reviewer picked as the target, and says nothing of one otherwise", () => {
    const picked = buildDifferencePrompt({ slot: "bloodelf-female", version: 3, text: "t", hasReference: true, take: 2, ...directing });
    expect(picked).toContain("Second: take 2 of this line, an earlier take the reviewer picked as the target, not what players hear now.");
    expect(picked).toContain("Take 2 is the target");
    expect(picked).not.toContain("live take");
    expect(buildDifferencePrompt({ slot: "bloodelf-female", version: 3, text: "t", hasReference: true, ...directing })).not.toContain("take 2");
  });

  it("asks for the observation apart from the wish, and goes through what a director listens for", () => {
    const text = buildDifferencePrompt({ slot: "bloodelf-female", version: 3, text: "t", hasReference: true, ...directing });
    expect(text).toMatch(/as an observation of how v3 sounds next to the live take \(not a wish\)/);
    // The live take is the goal: the reference never makes it "lack" anything.
    expect(text).toContain("The live take is the target");
    expect(text).toContain("Never criticise the live take or say it lacks anything");
    expect(text).toContain("never ask the designed version for something the live take does not have");
    for (const part of ["accent: which one, how strong", "cadence and phrasing", "intonation", "emphasis", "emotional tone", "persona", "delivery style", "high, medium or low", "First recording: the original game voice"]) {
      expect(text).toContain(part);
    }
  });

  it("asks for prompt changes to the version's own prompt, with the reviewers' notes, like Claude", () => {
    const text = buildDifferencePrompt({ slot: "bloodelf-female", version: 3, text: "t", hasReference: true, ...directing });
    expect(text).toContain(`v3's Voice Design prompt: "A bright elven voice."`);
    expect(text).toContain(`Reviewers' notes on v3, oldest first: ["too airy"]`);
    expect(text).toContain("fixes, to bring v3 closer to the live take: one to four concrete changes");
    expect(text).toContain("Never describe consonants");
    expect(text).toContain('"fixes": ["..."]');
    expect(buildDifferencePrompt({ slot: "bloodelf-female", version: 3, text: "t", hasReference: true, prompt: "p", notes: [] })).toContain("Reviewers' notes on v3, oldest first: (none yet)");
  });
});

describe("describeReferenceDifference", () => {
  it("hears the game reference, then the version saying the same words", async () => {
    const fetchImpl = reply({ summary: "s", note: "n", wish: "w", aspects: [], fixes: ["Add 'deep'."] });
    const input = { apiKey: "k", slot: "tauren-male", version: 3, text: "Walk with the Earth Mother.", reference: Buffer.from("ref"), sample: Buffer.from("new"), prompt: "p", notes: [] };
    expect(await describeReferenceDifference({ ...input, fetchImpl: fetchImpl as never })).toEqual({ summary: "s", note: "n", wish: "w", aspects: [], fixes: ["Add 'deep'."] });
    expect(heard(fetchImpl)).toEqual(["ref", "new"]);
  });

  it("makes the reference the target and leaves out what the game's processing did", () => {
    const text = buildReferenceDifferencePrompt({ slot: "tauren-male", version: 3, text: "Walk with the Earth Mother.", prompt: "p", notes: [] });
    expect(text).toContain("The game reference is the target");
    expect(text).toContain("never ask the designed version for them");
    expect(text).toMatch(/as an observation of how v3 sounds next to the game reference \(not a wish\)/);
    expect(text).not.toContain("live take");
    expect(text).not.toContain("- recording quality");
    expect(text).toContain('"reference": ""');
  });
});

describe("writeDirections", () => {
  const said = (body: object) => sse(JSON.stringify(body));

  it("sends the prompt and the original, and reads the directed line and its notes", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) =>
      said({ directed: "[weary] Aye... [long pause] DEEP.", notes: [{ tag: "[weary]", words: "Aye", heard: "breathy and falling" }, { tag: "", heard: "x" }] }),
    );
    const result = await writeDirections({ apiKey: "k", slot: "dwarf-male-guard", text: "Aye, deep.", original: "the live take", audio: Buffer.from("mp3"), fetchImpl: fetchImpl as never });
    expect(result).toEqual({ directed: "[weary] Aye... [long pause] DEEP.", notes: [{ tag: "[weary]", words: "Aye", heard: "breathy and falling" }] });
    const parts = JSON.parse(String(fetchImpl.mock.calls[0][1].body)).contents[0].parts;
    expect(parts[0].text).toContain('"Aye, deep."');
    expect(parts[1].inline_data.data).toBe(Buffer.from("mp3").toString("base64"));
  });

  it("refuses an answer that changed the words", async () => {
    const fetchImpl = vi.fn(async () => said({ directed: "[weary] Aye, too deep.", notes: [] }));
    await expect(
      writeDirections({ apiKey: "k", slot: "s", text: "Aye, deep.", original: "the live take", audio: Buffer.from("mp3"), fetchImpl: fetchImpl as never }),
    ).rejects.toThrow(/changed the words/);
  });
});
