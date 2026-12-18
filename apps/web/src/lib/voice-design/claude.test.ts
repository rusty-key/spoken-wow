import { describe, expect, it, vi } from "vitest";

import { buildClaudeDifferenceText, CLAUDE_MODEL, CLAUDE_SYSTEM, claudeSystem, describeDifferenceClaude, parseClaudeDifference, verifyAnthropicKey } from "./claude";

/** An Anthropic Messages answer whose text is `text`. */
const message = (text: string, stop = "end_turn") =>
  Response.json({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: CLAUDE_MODEL,
    content: [{ type: "text", text }],
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10 },
  });

// What the manual trial found for scourge-male-standard v2, as Claude would return it.
const SCOURGE = {
  summary: "v2 is an articulate elf, not undead: F0 136 vs 89 Hz in the reference, 1-4 kHz 10-15 dB louder, H1-H2 5.8 vs 13.2 dB.",
  note: "cleaner and higher than the live take, no rasp",
  wish: "lower, raspier, breathier, undead",
  aspects: [
    { aspect: "Pitch", live: "110 Hz", new: "136 Hz", reference: "89 Hz", matters: "high" },
    { aspect: "Breathiness", live: "H1-H2 11 dB", new: "H1-H2 5.8 dB, clean and pressed", reference: "", matters: "medium" },
  ],
  fixes: ["Remove 'articulate' and 'clear'.", "Add 'hollow, rasping, breathy undead voice, low in pitch'."],
};

describe("parseClaudeDifference", () => {
  it("reads Claude's answer into Gemini's shape plus its fixes, dropping an empty reference", () => {
    expect(parseClaudeDifference(JSON.stringify(SCOURGE))).toEqual({
      ...SCOURGE,
      aspects: [SCOURGE.aspects[0], { aspect: "Breathiness", live: "H1-H2 11 dB", new: "H1-H2 5.8 dB, clean and pressed", matters: "medium" }],
    });
  });

  it("reads a fenced answer, and leaves out malformed aspects and fixes", () => {
    const fenced = "```json\n" + JSON.stringify({ ...SCOURGE, aspects: [{ aspect: "Pitch" }, SCOURGE.aspects[0]], fixes: ["", 3, "Add 'hollow'."] }) + "\n```";
    const said = parseClaudeDifference(fenced);
    expect(said.aspects).toEqual([SCOURGE.aspects[0]]);
    expect(said.fixes).toEqual(["Add 'hollow'."]);
  });

  it("refuses an answer that is not JSON or has no summary", () => {
    expect(() => parseClaudeDifference("The voices differ.")).toThrow(/JSON/);
    expect(() => parseClaudeDifference(JSON.stringify({ note: "x" }))).toThrow(/summary/);
  });
});

describe("the prompt", () => {
  it("tells Claude how to read the evidence, with the trial's findings as examples", () => {
    for (const part of ["F1/F2/F3", "under 150 Hz", "2.5-3 kHz", "above 4-5 kHz", "H1-H2", "HNR", "136 vs 89 Hz", "F1 636 vs 481 Hz", "cartoony twang"]) {
      expect(CLAUDE_SYSTEM).toContain(part);
    }
    // Rhythm and intonation are read from the numbers; what needs ears is left to Gemini.
    for (const part of ["pauses per second", "phrase ends", "loudness swing", "Gemini's call", "accent, pronunciation, emotional tone, persona and delivery style need ears"]) {
      expect(CLAUDE_SYSTEM).toContain(part);
    }
    expect(CLAUDE_SYSTEM).toContain("The live take is the target");
    expect(CLAUDE_SYSTEM).toContain("Never criticise the live take");
    // note observes, wish asks: the two must not be confused downstream.
    expect(CLAUDE_SYSTEM).toMatch(/note: .*not as a wish/);
  });

  it("gives the slot, who uses it, the prompt, the reviewers' notes and the numbers", () => {
    const text = buildClaudeDifferenceText({
      slot: "tauren-female-shaman",
      version: 2,
      text: "Walk with the Earth Mother.",
      archetype: "Tauren shamans",
      prompt: "A tauren shaman.",
      notes: ["not round enough"],
      numbers: "| F1 (Hz) | 481 | 520 | 636 |",
      hasImage: false,
    });
    for (const part of ["tauren-female-shaman", "Tauren shamans", "v2", "Walk with the Earth Mother.", "A tauren shaman.", "not round enough", "| F1 (Hz) | 481 | 520 | 636 |", "No picture"]) {
      expect(text).toContain(part);
    }
    expect(text).toContain("How does v2 depart from the live take, the target?");
  });

  it("names an earlier take the reviewer picked as the target", () => {
    const text = buildClaudeDifferenceText({ slot: "s", version: 2, text: "t", archetype: "", prompt: "p", notes: [], numbers: "", hasImage: true, take: 4 });
    expect(text).toContain("How does v2 depart from take 4, the target?");
    const system = claudeSystem(4);
    expect(system).toContain('2. take 4: an earlier take of one line, which the reviewer picked as the target, not what players hear now (the picture labels it "live take"),');
    expect(system).toContain("Take 4 is the target");
    expect(system).toContain("Never criticise take 4");
    // The past finding quoted as an example stays as it was said.
    expect(system).toContain("than both the reference and the live take");
    expect(claudeSystem()).toBe(CLAUDE_SYSTEM);
  });

  it("reads two recordings against the game reference, with its processing left out", () => {
    const text = buildClaudeDifferenceText({ slot: "s", version: 2, text: "t", archetype: "", prompt: "p", notes: [], numbers: "", hasImage: true, take: "reference" });
    expect(text).toContain("How does v2 depart from the game reference, the target?");
    const system = claudeSystem("reference");
    expect(system).toContain("measurements of two recordings saying the same words");
    expect(system).toContain("The game reference is the target");
    expect(system).not.toContain("3. the same line");
    expect(system).not.toContain("brightness, recording quality");
    expect(system).toContain('and reference always ""');
  });
});

describe("describeDifferenceClaude", () => {
  const input = {
    apiKey: "sk-ant-test",
    slot: "scourge-male-standard",
    version: 2,
    text: "The Lich King commands.",
    archetype: "Forsaken",
    prompt: "An undead man.",
    notes: [],
    numbers: "| F0 | 89 | 110 | 136 |",
    image: Buffer.from("png"),
  };

  it("sends the picture and the numbers to the model, with fallbacks on, and reads the answer", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => message(JSON.stringify(SCOURGE)));
    const said = await describeDifferenceClaude({ ...input, fetchImpl: fetchImpl as never });
    expect(said.note).toBe("cleaner and higher than the live take, no rasp");
    expect(said.fixes).toHaveLength(2);

    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toContain("/v1/messages");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer sk-ant-test");
    expect(new Headers(init.headers).get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", output_config: { effort: "high", format: { type: "json_schema" } } });
    const [image, text] = body.messages[0].content;
    expect(image).toEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: Buffer.from("png").toString("base64") } });
    expect(text.text).toContain("| F0 | 89 | 110 | 136 |");
  });

  it("asks once: a retry past the request's end would bill for an answer nobody sees", async () => {
    const overloaded = vi.fn(async () => Response.json({ type: "error", error: { type: "overloaded_error", message: "busy" } }, { status: 529 }));
    await expect(describeDifferenceClaude({ ...input, fetchImpl: overloaded as never })).rejects.toThrow();
    expect(overloaded).toHaveBeenCalledTimes(1);
  });

  it("says so when Claude declines or is cut off", async () => {
    const refused = vi.fn(async () => message("", "refusal"));
    await expect(describeDifferenceClaude({ ...input, fetchImpl: refused as never })).rejects.toThrow(/declined/);
    const cut = vi.fn(async () => message('{"summary": "', "max_tokens"));
    await expect(describeDifferenceClaude({ ...input, fetchImpl: cut as never })).rejects.toThrow(/cut off/);
  });
});

describe("verifyAnthropicKey", () => {
  it("lists the models, which is free, and turns a refusal into a message", async () => {
    const ok = vi.fn(async () => Response.json({ data: [], has_more: false, first_id: null, last_id: null }));
    expect(await verifyAnthropicKey("sk-ant-good", { fetchImpl: ok as never })).toEqual({ tier: null });
    expect(String((ok.mock.calls[0] as unknown as [string])[0])).toContain("/v1/models");

    const bad = vi.fn(async () => Response.json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, { status: 401 }));
    await expect(verifyAnthropicKey("sk-ant-bad", { fetchImpl: bad as never })).rejects.toThrow(/Anthropic key failed \(401\)/);
  });
});
