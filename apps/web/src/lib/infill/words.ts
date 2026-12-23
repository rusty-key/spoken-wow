/**
 * Which words of a take stand in for $r and $c, and what the take says once a real race or class
 * replaces them. English only. CLIENT-SAFE.
 */
import { playerGenderSides, speakQuestTokens } from "@/lib/player-words";
import { withoutDirections } from "@/lib/text-gate";

export const CLASSES = ["druid", "hunter", "mage", "paladin", "priest", "rogue", "shaman", "warlock", "warrior"] as const;

export const RACES = [
  "human", "dwarf", "night elf", "gnome", "high order skyborne",
  "orc", "undead", "tauren", "troll", "windshaper skyborne",
] as const;

export type Kind = "race" | "class";
export type Reader = { race: string | null; class: string | null };
export type Span = { start: number; end: number };

/** A word of the take, counted as wordTimes counts them, that is read in place of a token. */
export type Placeholder = {
  word: number;
  kind: Kind;
  /** As the line writes it, token and punctuation: "$c,". */
  written: string;
};

/** Words `from` up to `to` of the take become `words`. */
export type Edit = { from: number; to: number; words: string[] };

const TOKEN = /\$[rc](?![a-z])/i;

export const hasToken = (originalText: string) => TOKEN.test(originalText);

const split = (text: string) => text.split(/\s+/).filter(Boolean);
const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function kindsIn(originalText: string): Kind[] {
  const kinds: Kind[] = [];
  if (/\$r(?![a-z])/i.test(originalText)) kinds.push("race");
  if (/\$c(?![a-z])/i.test(originalText)) kinds.push("class");
  return kinds;
}

/**
 * The placeholders of a take that says `shown`, or null when its other words are not the line's: an
 * override or an older text, where a counted position would name the wrong word. Most takes leave
 * out the line's stage directions, and an override can put them back.
 */
export function placeholdersOf(
  originalText: string,
  shown: string,
  playerGender: "m" | "f" | null,
): Placeholder[] | null {
  const side = playerGenderSides(originalText)[playerGender === "f" ? 1 : 0];
  const written = side.replace(/\$b/gi, " ");
  return placedIn(written, shown, playerGender) ?? placedIn(withoutDirections(written), shown, playerGender);
}

function placedIn(line: string, shown: string, playerGender: "m" | "f" | null): Placeholder[] | null {
  const source = split(line);
  const said = split(shown);
  if (source.length !== said.length) return null;
  const found: Placeholder[] = [];
  for (const [word, written] of source.entries()) {
    if (bare(speakQuestTokens(written, "enUS", playerGender)) !== bare(said[word])) return null;
    const match = TOKEN.exec(written);
    if (match) found.push({ word, kind: match[0].toLowerCase() === "$r" ? "race" : "class", written });
  }
  return found.length > 0 ? found : null;
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The take's words replaced for `reader`, in order. Null when a placeholder has no value. */
export function editsFor(shown: string, placeholders: readonly Placeholder[], reader: Reader): Edit[] | null {
  const said = split(shown);
  const edits: Edit[] = [];
  for (const { word, kind, written } of placeholders) {
    const value = reader[kind];
    if (!value) return null;
    const words = written
      .replace(TOKEN, (token) => (token === token.toUpperCase() ? value.split(" ").map(capital).join(" ") : value))
      .split(" ");
    // "a adventurer" is how some takes were sent, and "an orc" needs the article said again.
    const before = word > 0 ? said[word - 1] : "";
    const article = /^(\W*)(an?)$/i.exec(before);
    const wanted = /^[aeiou]/i.test(value) ? "an" : "a";
    if (article && article[2].toLowerCase() !== wanted) {
      const corrected = /^A/.test(article[2]) ? capital(wanted) : wanted;
      edits.push({ from: word - 1, to: word + 1, words: [article[1] + corrected, ...words] });
    } else {
      edits.push({ from: word, to: word + 1, words });
    }
  }
  return edits;
}

/** What the take says with the edits from index `first` on made. */
export function transcriptWith(shown: string, edits: readonly Edit[], first = 0): string {
  const said = split(shown);
  for (const edit of edits.slice(first).reverse()) said.splice(edit.from, edit.to - edit.from, ...edit.words);
  return said.join(" ");
}

/** A closing pause must start at least this long after the word does, or it is the word's own stop. */
const MIN_WORD = 0.2;

/**
 * Words `from` up to `to` in seconds: from the first word's start to the last pause before the next
 * word, or to that word where the voice runs on.
 */
export function spanOf(
  { from, to }: Pick<Edit, "from" | "to">,
  times: readonly number[],
  silences: readonly (readonly [number, number])[],
  duration: number,
): Span {
  const start = times[from];
  const next = times[to] ?? duration;
  const pause = silences.filter(([quiet]) => quiet >= times[to - 1] + MIN_WORD && quiet < next).at(-1);
  return { start, end: Math.min(pause?.[0] ?? next, duration) };
}
