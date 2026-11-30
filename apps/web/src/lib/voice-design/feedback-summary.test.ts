import { describe, expect, it, vi } from "vitest";

import { CLAUDE_MODEL } from "./claude";
import { buildSummaryText, parseSummary, summariseFeedback, type SummaryNote } from "./feedback-summary";
import { notesOf, type Verdict } from "./types";

const said = (voter: string, verdict: Verdict, note: string): SummaryNote => ({ key: `7|${voter}`, note: { voter, who: null, verdict, note, at: "2026-11-28T00:00:00Z" } });
const NOTES: SummaryNote[] = [
  said("a:1", "off", "Sounds like a gruff human, not an orc"),
  said("a:2", "close", "needs to be deeper"),
  said("a:3", "off", "Dont like the voice"),
  said("a:4", "off", "All the voices should be British!"),
];

const category = (over: Record<string, unknown>) => ({ name: "x", summary: "s", usefulness: "medium", why: "w", notes: [], ...over });

describe("parseSummary", () => {
  it("names each category's notes by key, most useful first, and leaves out notes in no category", () => {
    const raw = JSON.stringify({
      categories: [
        category({ name: "taste", usefulness: "low", notes: [3] }),
        category({ name: "deeper", usefulness: "high", notes: [2] }),
        category({ name: "too human", usefulness: "high", notes: [1, 2] }),
      ],
    });
    // Note 2 is placed in "deeper" first, so "too human" keeps only note 1.
    expect(parseSummary(raw, NOTES).map((c) => [c.name, c.usefulness, c.notes])).toEqual([
      ["deeper", "high", ["7|a:2"]],
      ["too human", "high", ["7|a:1"]],
      ["taste", "low", ["7|a:3"]],
    ]);
  });

  it("drops numbers that name no note or repeat one, and a category left with none or with an unknown rating", () => {
    const raw = "```json\n" + JSON.stringify({ categories: [category({ notes: [0, 5, 1.5] }), category({ name: "twice", usefulness: "low", notes: [3, 3] }), category({ name: "y", usefulness: "huge", notes: [1] }), category({ name: "z", notes: [4] })] }) + "\n```";
    expect(parseSummary(raw, NOTES).map((c) => [c.name, c.notes])).toEqual([
      ["z", ["7|a:4"]],
      ["twice", ["7|a:3"]],
    ]);
  });

  it("says so when the answer is not JSON or has no categories", () => {
    expect(() => parseSummary("I cannot", NOTES)).toThrow(/did not answer in JSON/);
    expect(() => parseSummary("{}", NOTES)).toThrow(/no categories/);
  });
});

describe("buildSummaryText", () => {
  it("numbers the notes in the order given, with each verdict", () => {
    const text = buildSummaryText({ slot: "orc-male-shady", version: 3, prompt: "A gruff orc.", notes: NOTES.slice(0, 2) });
    expect(text).toContain('1. [Doesn\'t fit] "Sounds like a gruff human, not an orc"');
    expect(text).toContain('2. [Close] "needs to be deeper"');
    expect(text).toContain("v3");
  });
});

describe("notesOf", () => {
  it("lists every round's notes newest first, keyed by round and voter", () => {
    const note = (voter: string, at: string) => ({ voter, who: null, verdict: "off" as const, note: voter, at });
    const showings = [
      { id: 8, notes: [note("a:x", "2026-11-28T00:00:00Z")] },
      { id: 7, notes: [note("a:y", "2026-11-29T00:00:00Z"), note("a:x", "2026-11-20T00:00:00Z")] },
    ];
    expect(notesOf(showings).map((n) => n.key)).toEqual(["7|a:y", "8|a:x", "7|a:x"]);
  });
});

describe("summariseFeedback", () => {
  it("asks Claude for the schema'd answer on the caller's key and reads it", async () => {
    const answer = { categories: [category({ name: "deeper", usefulness: "high", notes: [2] })] };
    const fetchImpl = vi.fn(async () =>
      Response.json({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: CLAUDE_MODEL,
        content: [{ type: "text", text: JSON.stringify(answer) }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 10 },
      }),
    );
    const categories = await summariseFeedback({ apiKey: "sk-ant-test", slot: "orc-male-shady", version: 3, prompt: "p", notes: NOTES, fetchImpl, baseURL: "http://claude.test" });
    expect(categories.map((c) => c.notes)).toEqual([["7|a:2"]]);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe(CLAUDE_MODEL);
    expect(body.output_config.format.type).toBe("json_schema");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer sk-ant-test");
  });
});
