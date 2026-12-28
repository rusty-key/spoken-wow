/**
 * Which words of a take stand in for $r and $c, and what the take says once a real race or class
 * replaces them. English only. CLIENT-SAFE.
 */
import type { Game } from "@/lib/game";
import { playerGenderSides, speakQuestTokens } from "@/lib/player-words";
import { withoutDirections } from "@/lib/text-gate";

export const CLASSES = ["druid", "hunter", "mage", "paladin", "priest", "rogue", "shaman", "warlock", "warrior"] as const;

export const RACES = [
  "human", "dwarf", "night elf", "gnome", "high order skyborne",
  "orc", "undead", "tauren", "troll", "windshaper skyborne",
] as const;

export type Kind = "race" | "class";
export type Reader = { race: string | null; class: string | null };
/** "orc warrior", or the one of the two there is. */
export const readerName = ({ race, class: own }: Reader) => [race, own].filter(Boolean).join(" ");
export type Span = { start: number; end: number };

/** A word of the take, counted as wordTimes counts them, that is read in place of a token. */
export type Placeholder = {
  word: number;
  kind: Kind;
  /** As the line writes it, token and punctuation: "$c,". */
  written: string;
  /** The first word replaced, where that is not `word`. */
  from?: number;
};

/** Words `from` up to `to` of the take become `words`. */
export type Edit = { from: number; to: number; words: string[] };

const TOKEN = /\$([rc])(?![a-z])/i;

/** Every word number here, and every `wordTimes`, counts these. */
export const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean);
const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const kindOf = (letter: string): Kind => (letter.toLowerCase() === "r" ? "race" : "class");

export function kindsIn(originalText: string): Kind[] {
  const tokens = new Set([...originalText.matchAll(new RegExp(TOKEN, "gi"))].map(([, letter]) => kindOf(letter)));
  return (["race", "class"] as const).filter((kind) => tokens.has(kind));
}

/**
 * The placeholders of a take that says `shown`, or null when its other words are not the line's: an
 * override or an older text, where a counted position would name the wrong word. Takes leave out
 * the line's stage directions unless an override puts them back.
 */
export function placeholdersOf(
  originalText: string,
  shown: string,
  playerGender: "m" | "f" | null,
  game?: Game,
): Placeholder[] | null {
  const side = playerGenderSides(originalText)[playerGender === "f" ? 1 : 0];
  const written = side.replace(/\$b/gi, " ");
  return placedIn(written, shown, playerGender, game) ?? placedIn(withoutDirections(written), shown, playerGender, game);
}

function placedIn(line: string, shown: string, playerGender: "m" | "f" | null, game?: Game): Placeholder[] | null {
  const source = wordsOf(line);
  const said = wordsOf(shown);
  if (source.length !== said.length) return null;
  const found: Placeholder[] = [];
  for (const [word, written] of source.entries()) {
    if (bare(speakQuestTokens(written, "enUS", playerGender, game)) !== bare(said[word])) return null;
    const match = TOKEN.exec(written);
    if (match) found.push({ word, kind: kindOf(match[1]), written });
  }
  return found.length > 0 ? found : null;
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * The placeholders of a phrase said for a class and no race. A race right before the class goes with
 * it, "Greetings, warrior."; any other stays the word the take says.
 */
export function classAlone(placeholders: readonly Placeholder[]): Placeholder[] {
  const races = new Set(placeholders.filter(({ kind }) => kind === "race").map(({ word }) => word));
  return placeholders
    .filter(({ kind }) => kind === "class")
    .map((placeholder) => (races.has(placeholder.word - 1) ? { ...placeholder, from: placeholder.word - 1 } : placeholder));
}

/** The take's words replaced for `reader`, in order. Null when a placeholder has no value. */
export function editsFor(shown: string, placeholders: readonly Placeholder[], reader: Reader): Edit[] | null {
  const said = wordsOf(shown);
  const edits: Edit[] = [];
  for (const { word, kind, written, from = word } of placeholders) {
    const value = reader[kind];
    if (!value) return null;
    const words = written
      .replace(TOKEN, (token) => (token === token.toUpperCase() ? value.split(" ").map(capital).join(" ") : value))
      .split(" ");
    // "a adventurer" is how some takes were sent, and "an orc" needs the article said again.
    const before = from > 0 ? said[from - 1] : "";
    const article = /^(\W*)(an?)$/i.exec(before);
    const wanted = /^[aeiou]/i.test(value) ? "an" : "a";
    if (article && article[2].toLowerCase() !== wanted) {
      const corrected = /^A/.test(article[2]) ? capital(wanted) : wanted;
      edits.push({ from: from - 1, to: word + 1, words: [article[1] + corrected, ...words] });
    } else {
      edits.push({ from, to: word + 1, words });
    }
  }
  return edits;
}

/** What the take says with the edits from index `first` on made. */
export function transcriptWith(shown: string, edits: readonly Edit[], first = 0): string {
  const said = wordsOf(shown);
  for (const edit of edits.slice(first).reverse()) said.splice(edit.from, edit.to - edit.from, ...edit.words);
  return said.join(" ");
}

/** A closing pause must start at least this long after the word does, or it is the word's own stop. */
const MIN_WORD = 0.2;

/**
 * A word in seconds: to the last pause before the next word, or to that word where the voice runs on.
 * `starts` are where the words can be cut (./audio, startsOf).
 */
export function spanOf(
  word: number,
  times: readonly number[],
  starts: readonly number[],
  silences: readonly (readonly [number, number])[],
  duration: number,
): Span {
  const next = times[word + 1] ?? duration;
  const pause = silences.filter(([quiet]) => quiet >= times[word] + MIN_WORD && quiet < next).at(-1);
  return { start: starts[word], end: Math.min(pause?.[0] ?? starts[word + 1] ?? duration, duration) };
}

/**
 * Edits with no word between them made one. Said apart, the first is asked for in a gap of a few
 * tenths of a second against a word already replaced, and fish.audio can answer with the whole sentence.
 */
export function joinAdjacent(edits: readonly Edit[], spans: readonly Span[]): { edits: Edit[]; spans: Span[] } {
  const joined: { edits: Edit[]; spans: Span[] } = { edits: [], spans: [] };
  for (const [i, edit] of edits.entries()) {
    const last = joined.edits.at(-1);
    if (last?.to === edit.from) {
      joined.edits.push({ from: joined.edits.pop()!.from, to: edit.to, words: [...last.words, ...edit.words] });
      joined.spans.push({ start: joined.spans.pop()!.start, end: spans[i].end });
    } else {
      joined.edits.push(edit);
      joined.spans.push(spans[i]);
    }
  }
  return joined;
}
