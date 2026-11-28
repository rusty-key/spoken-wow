/**
 * Summarise feedback: Claude sorts a version's player notes into themes and rates each by how far
 * it can direct the next version. Text only, on the caller's own Anthropic key.
 */
import { askClaudeJson, parseJsonAnswer, type ClaudeOptions } from "./claude";
import { text, WEIGHTS, type Weight } from "./judging";
import { VERDICT_PROMPT, type FeedbackCategory, type FeedbackNote } from "./types";

export type SummaryNote = { key: string; note: FeedbackNote };

export type SummaryInput = {
  slot: string;
  version: number;
  prompt: string;
  /** Newest first, as the page lists them. */
  notes: SummaryNote[];
};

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
  const lines = input.notes.map(({ note }, index) => `${index + 1}. [${VERDICT_PROMPT[note.verdict]}] ${JSON.stringify(note.note)}`);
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

/**
 * Claude's numbers back to the notes' keys. A number out of range or a note already placed is
 * dropped, so no note shows under two categories; a category left with no note goes too.
 */
export function parseSummary(raw: string, notes: readonly SummaryNote[]): FeedbackCategory[] {
  const answer = parseJsonAnswer(raw);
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
  return categories.sort((a, b) => WEIGHTS.indexOf(a.usefulness) - WEIGHTS.indexOf(b.usefulness) || b.notes.length - a.notes.length);
}

export async function summariseFeedback(input: SummaryInput & { apiKey: string } & ClaudeOptions): Promise<FeedbackCategory[]> {
  const raw = await askClaudeJson({
    ...input,
    system: SUMMARY_SYSTEM,
    schema: SCHEMA,
    effort: "medium",
    content: buildSummaryText(input),
    declined: "Claude declined to summarise these notes",
  });
  return parseSummary(raw, input.notes);
}
