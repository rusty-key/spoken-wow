/**
 * Summarise feedback: Claude sorts a version's player notes into themes and rates each by how far
 * it can direct the next version. Text only, on the caller's own Anthropic key.
 */
import { CLAUDE_MODEL, client, type ClaudeOptions } from "./claude";
import { text, WEIGHTS, type Weight } from "./judging";
import type { FeedbackCategory, FeedbackNote, Verdict } from "./types";

/** A note as Claude reads it: `key` is `<showingId>|<voter>`, what the page marks it by. */
export type SummaryNote = { key: string; verdict: Verdict; note: string };

export type SummaryInput = {
  slot: string;
  version: number;
  prompt: string;
  /** Newest first, as the page lists them. */
  notes: SummaryNote[];
};

const VERDICT_WORDS: Record<Verdict, string> = { fits: "fits", close: "close", off: "doesn't fit", skip: "skipped" };

export const SUMMARY_SYSTEM = `You help a voice design team read what players said about a designed voice. The team designs ElevenLabs voices for World of Warcraft NPC types. Players heard a few lines in the voice, answered "Does this fit the character?" (fits, close, doesn't fit) and could leave a note.

Sort the notes into categories, one per theme players raise ("too human, not orcish", "needs to be deeper", "accent"). Put each note in exactly one category, the theme it says most. Leave out only notes that say nothing about this voice (spam, jokes, wishes for the whole game); every other note, however vague, goes in a category.

For each category return:
- name: a short label, under 40 characters, lowercase.
- summary: what these players want from the next version, in one or two sentences, concrete enough to act on. Say how many players say it.
- usefulness: how much the category can direct the next Voice Design prompt.
  high: specific and acted on in a prompt (pitch, depth, roughness, accent, pace), and raised by several players.
  medium: specific but raised by one or two, or shared by many but only half concrete ("not orcish enough").
  low: taste without direction ("don't like it"), or comparisons to people the team cannot hear.
- why: one sentence on the rating.
- notes: the numbers of its notes.

Order the categories from the most useful; within a rating, the one more players raise first.`;

export function buildSummaryText(input: SummaryInput): string {
  const lines = input.notes.map((note, index) => `${index + 1}. [${VERDICT_WORDS[note.verdict]}] ${JSON.stringify(note.note)}`);
  return `Slot: ${input.slot}. Version: v${input.version}.
Its Voice Design prompt: ${JSON.stringify(input.prompt)}
Players' notes, newest first:
${lines.join("\n")}`;
}

const SCHEMA = {
  type: "object",
  properties: {
    categories: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          summary: { type: "string" },
          usefulness: { type: "string", enum: [...WEIGHTS] },
          why: { type: "string" },
          notes: { type: "array", items: { type: "integer" } },
        },
        required: ["name", "summary", "usefulness", "why", "notes"],
        additionalProperties: false,
      },
    },
  },
  required: ["categories"],
  additionalProperties: false,
};

const RANK: Record<Weight, number> = { high: 0, medium: 1, low: 2 };

/**
 * Claude's numbers back to the notes' keys. A number out of range or a note already placed is
 * dropped, so no note shows under two categories; a category left with no note goes too.
 */
export function parseSummary(raw: string, notes: readonly SummaryNote[]): FeedbackCategory[] {
  let answer: { categories?: unknown } | null;
  try {
    answer = JSON.parse(raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "")) as { categories?: unknown } | null;
  } catch {
    throw new Error(`Claude did not answer in JSON: ${raw.slice(0, 200)}`);
  }
  if (!Array.isArray(answer?.categories)) throw new Error("Claude returned no categories");
  const placed = new Set<number>();
  const categories: FeedbackCategory[] = [];
  for (const item of answer.categories as Record<string, unknown>[]) {
    if (!text(item?.name) || !WEIGHTS.includes(item.usefulness as Weight)) continue;
    const own = [...new Set(Array.isArray(item.notes) ? (item.notes as unknown[]) : [])]
      .filter((n): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= notes.length && !placed.has(n as number));
    for (const n of own) placed.add(n);
    if (own.length === 0) continue;
    categories.push({
      name: text(item.name),
      summary: text(item.summary),
      usefulness: item.usefulness as Weight,
      why: text(item.why),
      notes: own.map((n) => notes[n - 1].key),
    });
  }
  // Claude is asked for this order; the page relies on it whatever came back.
  return categories.sort((a, b) => RANK[a.usefulness] - RANK[b.usefulness] || b.notes.length - a.notes.length);
}

export async function summariseFeedback(input: SummaryInput & { apiKey: string } & ClaudeOptions): Promise<FeedbackCategory[]> {
  const response = await client(input.apiKey, input).messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 16_000,
    system: SUMMARY_SYSTEM,
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    messages: [{ role: "user", content: buildSummaryText(input) }],
  });
  if (response.stop_reason === "refusal") throw new Error("Claude declined to summarise these notes");
  if (response.stop_reason === "max_tokens") throw new Error("Claude's answer was cut off");
  return parseSummary(response.content.map((block) => (block.type === "text" ? block.text : "")).join(""), input.notes);
}

/** Every visible note of a version, newest first, with the key the page marks it by. */
export function notesOf(showings: readonly { id: number; notes: readonly FeedbackNote[] }[]): SummaryNote[] {
  return showings
    .flatMap((showing) => showing.notes.map((note) => ({ key: `${showing.id}|${note.voter}`, verdict: note.verdict, note: note.note, at: note.at })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .map(({ at: _, ...note }) => note);
}
