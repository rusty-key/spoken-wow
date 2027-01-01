/**
 * Whether a contributed text says what a corpus line already says.
 *
 * Not string equality. The two sides are written down differently even when they are the same
 * line: the corpus keeps the game's own template (`$B` for a paragraph break, `$n` or `$N` for
 * the player's name, `$Gman:woman;` for a word that follows the player's gender), and a
 * contribution is what one player's client displayed, with the paragraph breaks as real
 * newlines, one branch of every `$G` already picked, and the player's name, class and race put
 * back as `$N`, `$C` and `$R` (reader.ts).
 *
 * That last step guesses, and guesses both ways. A paladin reading "the paladins of the
 * alliance" sends "$C" where the corpus has the plain word, and a client that missed the name
 * sends "Index" where the corpus has `$N`. Either is still the same line. So a slot -- `$N`,
 * `$C` or `$R`, on either side -- stands for any one to three words on the other (a race can be
 * two, "Night Elf"), and everything else must match word for word and mark for mark. Spacing
 * and letter case never count: the corpus carries trailing and doubled spaces the client never
 * shows, and a line recapitalised between game versions sounds the same.
 *
 * frFR writes a class plural as `$cs`, and the client prints the s onto the class: "paladins",
 * one word, which the addon does not put back as a slot. So `$cs` is one slot whose run must end
 * in an s. Only `$cs` is read this way: the corpus's other glued forms, `$rs` and `$Ns`, still
 * split into a slot and a stray "s", and never match.
 *
 * koKR glues endings to a slot: "$R들", and particles, which take one form after a consonant and
 * another after a vowel ("$C을", or `$C|1이여;여;`, which the client prints as one of the two). The
 * word the slot stands for then ends in that ending, a particle in either form. Only Hangul is
 * read this way: Chinese puts no space between words, so a slot would stand for a whole clause.
 *
 * `$2oa`, an objective's amount, stands for one number, and only on the corpus side: a client
 * that sends it unfilled sent a broken line, which still needs review.
 *
 * Node-free, so the corrections tab's client component can split a line the same way.
 */

import { PARTICLE_PAIRS } from "@/lib/player-words";

import { otherGender, type ReaderGender } from "./gender";

/** `endings`: on a word glued to the slot before it, the forms the client may print it in. */
export type Token = { kind: "word" | "mark" | "slot" | "amount"; value: string; endings?: string[] };

/** The most words a `$N`/`$C`/`$R` slot stands for. */
const SLOT_WORDS = 3;

const TOKEN = /\$\d+oa(?![\p{L}\p{N}\p{M}])|\$[cC][sS](?![\p{L}\p{N}\p{M}])|\$[nNcCrR]|(?<=\$[nNcCrR]|\p{sc=Hangul})\|1\p{sc=Hangul}+;\p{sc=Hangul}+;\p{sc=Hangul}*|[\p{L}\p{N}\p{M}]+(?:['’\-][\p{L}\p{N}\p{M}]+)*|[^\s\p{L}\p{N}\p{M}]/gu;

const AMOUNT = /^\$\d+oa$/;

const GENDER = /\$[gGuU]\s*([^:;]*?)\s*:\s*([^;]*?)\s*;/g;

const PARTICLE_ESCAPE = /^\|1([^;]+);([^;]+);(.*)$/;

/** The forms of a Korean ending glued to a slot. */
function endingsOf(value: string): string[] | undefined {
  const escape = value.match(PARTICLE_ESCAPE);
  if (escape) return [escape[1] + escape[3], escape[2] + escape[3]];
  if (!/^\p{sc=Hangul}+$/u.test(value)) return undefined;
  return [value, ...PARTICLE_PAIRS.filter((pair) => pair.includes(value)).flat()];
}

function tokenOf(value: string, glued: boolean): Token {
  if (AMOUNT.test(value)) return { kind: "amount", value };
  if (value.startsWith("$")) return { kind: "slot", value: value.toUpperCase() };
  const endings = glued ? endingsOf(value) : undefined;
  if (endings) return { kind: "word", value, endings };
  return { kind: /^[\p{L}\p{N}\p{M}]/u.test(value) ? "word" : "mark", value };
}

function placedTokens(text: string) {
  const placed: { token: Token; start: number; end: number }[] = [];
  for (const { 0: value, index: start } of text.matchAll(TOKEN)) {
    const last = placed.at(-1);
    const glued = last?.token.kind === "slot" && last.end === start;
    placed.push({ token: tokenOf(value, glued), start, end: start + value.length });
  }
  return placed;
}

/** A text as the words, marks and slots it is made of -- what both sides are compared as. */
export function tokensOf(text: string): Token[] {
  return placedTokens(text.replace(/\$[bB]/g, " ")).map(({ token }) => token);
}

/**
 * A template as a client of each gender shows it, and as it stands: one player has one gender,
 * so every `$G` takes the same side, and a client that left them unexpanded sends the template.
 */
export function genderForms(text: string): string[] {
  if (!/\$[gGuU]/.test(text)) return [text];
  return [text.replace(GENDER, "$1"), text.replace(GENDER, "$2"), text];
}

/** A `$cs` run ends in an s after the class, or "Les s" would pass for "Les $cs". */
function endsRun(word: string, slot: string): boolean {
  return slot !== "$CS" || (word.length > 1 && /s$/i.test(word));
}

/** Whether a word is another word with one of `endings` on it. */
function hasEnding(word: string, endings: readonly string[]): boolean {
  return endings.some((ending) => word.length > ending.length && word.endsWith(ending));
}

function sameToken(x: Token, y: Token): boolean {
  // Not by kind first: an unfilled escape is a word after a slot, and a mark after a word.
  if (x.value.toLocaleLowerCase() === y.value.toLocaleLowerCase()) return true;
  // Only between two glued endings: a 이 that stands alone is the word "this", not a particle.
  if (!x.endings || !y.endings) return false;
  // Against the text written, not form to form: "이야" and "아" share "야" and are not one ending.
  return x.endings.includes(y.value) || y.endings.includes(x.value);
}

function matches(a: Token[], b: Token[]): boolean {
  const memo = new Map<number, boolean>();
  const go = (i: number, j: number): boolean => {
    if (i === a.length || j === b.length) return i === a.length && j === b.length;
    const key = i * (b.length + 1) + j;
    const known = memo.get(key);
    if (known !== undefined) return known;

    let result = false;
    const x = a[i];
    const y = b[j];
    if (sameToken(x, y)) result = go(i + 1, j + 1);
    if (!result && x.kind === "amount" && y.kind === "word" && /^\d+$/.test(y.value)) result = go(i + 1, j + 1);
    // A slot on one side stands for a run of words on the other.
    for (const [slotSide, ending, words, at, step] of [
      [x, a[i + 1]?.endings, b, j, (n: number, used: number) => go(i + used, j + n)],
      [y, b[j + 1]?.endings, a, i, (n: number, used: number) => go(i + n, j + used)],
    ] as const) {
      if (result || slotSide.kind !== "slot") continue;
      for (let n = 1; n <= SLOT_WORDS && at + n <= words.length && words[at + n - 1].kind === "word"; n++) {
        const last = words[at + n - 1].value;
        if (!endsRun(last, slotSide.value)) continue;
        if (step(n, 1) || (ending && hasEnding(last, ending) && step(n, 2))) {
          result = true;
          break;
        }
      }
    }
    memo.set(key, result);
    return result;
  };
  return go(0, 0);
}

/**
 * Whether `contributed` is the corpus line `current`, as the module docstring says: up to
 * spacing, paragraph breaks, the corpus's `$G` choices, the addon's `$N`/`$C`/`$R` slots, and the
 * corpus's `$<n>oa` amounts.
 */
export function sameLine(current: string, contributed: string): boolean {
  const theirs = tokensOf(contributed);
  return genderForms(current).some((form) => matches(tokensOf(form), theirs));
}

/**
 * How alike two texts are, 0 to 1: the share of words either uses that both do (Jaccard),
 * letter case aside. What picks, among a moment's wordings, the one a correction is a fix of.
 */
function closeness(a: string, b: string): number {
  const words = (text: string) =>
    new Set(
      tokensOf(text)
        .filter((token) => token.kind === "word")
        .flatMap((token) => token.endings ?? [token.value.toLocaleLowerCase()]),
    );
  const x = words(a);
  const y = words(b);
  const both = [...x].filter((word) => y.has(word)).length;
  const either = x.size + y.size - both;
  return either === 0 ? 0 : both / either;
}

/** The index of the wording nearest `text`, the first on a tie. */
export function closestOf(wordings: readonly { text: string }[], text: string): number {
  const scores = wordings.map((line) => closeness(line.text, text));
  return scores.indexOf(Math.max(...scores));
}

/** A corpus template as a reader sees it: the game's `$B` paragraph breaks as line breaks. */
export function readable(template: string): string {
  return template.replace(/\$[bB]/g, "\n");
}

/**
 * Each of `a`'s items' index in `b` along their longest common sequence, or -1 where it has
 * none. Letter case aside.
 */
function lcsPairs(a: readonly string[], b: readonly string[]): Int32Array {
  const x = a.map((item) => item.toLocaleLowerCase());
  const y = b.map((item) => item.toLocaleLowerCase());
  // lcs[i][j]: the longest common sequence of x from i and y from j.
  const lcs = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const pair = new Int32Array(x.length).fill(-1);
  for (let i = 0, j = 0; i < x.length && j < y.length; ) {
    if (x[i] === y[j]) pair[i++] = j++;
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) i++;
    else j++;
  }
  return pair;
}

/** Whether a text holds the addon's slot for the reader's class: `$c`, or frFR's plural `$cs`. */
export function hasClassSlot(text: string): boolean {
  // Nearly every line a gathered file holds has none, and tokenising each is the cost.
  if (!/\$[cC]/.test(text)) return false;
  return tokensOf(text).some((token) => token.value === "$C" || token.value === "$CS");
}

const SPACING = /(\s+)/;

/** Each Chinese character as its own word too. Only for showing: genderTemplate saves what it splits. */
const SPACING_OR_HAN = /(\s+|(?<=[\p{sc=Han}\u3000-\u303f\uff00-\uffef])|(?=[\p{sc=Han}\u3000-\u303f\uff00-\uffef]))/u;

/**
 * Two texts as words and the spacing between them (words at the even indices), and each of
 * `x`'s words' index in `y`'s along their longest common sequence, or -1.
 */
function wordPairs(x: string, y: string, spacing = SPACING): { a: string[]; b: string[]; pair: Int32Array } {
  const a = x.split(spacing);
  const b = y.split(spacing);
  const words = (pieces: string[]) => pieces.filter((_, index) => index % 2 === 0);
  return { a, b, pair: lcsPairs(words(a), words(b)) };
}

/** A run of one side's text, and whether the other side lacks it. */
export type DiffPart = { text: string; changed: boolean };

/**
 * The words that differ between two texts, for the corrections tab to mark: each side as runs
 * of its own text, the words not in their longest common sequence marked changed. Spacing is
 * kept as each side has it and never marked, and letter case is not a change.
 */
export function wordDiff(before: string, after: string): { before: DiffPart[]; after: DiffPart[] } {
  // Case-blind, as sameLine is: `$n` against `$N` is not a difference worth marking.
  // Chinese has no spaces, so by words one changed character would mark the whole text.
  const { a, b, pair } = wordPairs(before, after, SPACING_OR_HAN);
  const keptA = new Set<number>();
  const keptB = new Set<number>();
  for (const [i, j] of pair.entries()) {
    if (j === -1) continue;
    keptA.add(i);
    keptB.add(j);
  }

  const parts = (pieces: string[], kept: Set<number>): DiffPart[] => {
    const wordChanged = (index: number) => index < pieces.length && !kept.has(index / 2);
    const out: DiffPart[] = [];
    for (const [index, text] of pieces.entries()) {
      if (!text) continue;
      // Spacing between two changed words is part of that change, so a changed phrase is one
      // mark rather than one per word; any other spacing is unchanged.
      const changed = index % 2 === 0 ? wordChanged(index) : wordChanged(index - 1) && wordChanged(index + 1);
      const last = out[out.length - 1];
      if (last?.changed === changed) last.text += text;
      else out.push({ text, changed });
    }
    return out;
  };
  return { before: parts(a, keptA), after: parts(b, keptB) };
}

/** Leading and trailing marks two branch sides share ("boss-mon," and "boss-lady," end in ","). */
const SHARED_EDGE = /^([^\p{L}\p{N}]*)[\s\S]*?([^\p{L}\p{N}]*)$/u;

function sharedEdges(x: string, y: string): [string, string] {
  const [, xLead, xTail] = x.match(SHARED_EDGE)!;
  const [, yLead, yTail] = y.match(SHARED_EDGE)!;
  let lead = 0;
  while (lead < xLead.length && lead < yLead.length && xLead[lead] === yLead[lead]) lead++;
  let tail = 0;
  while (tail < xTail.length && tail < yTail.length && xTail.at(-1 - tail) === yTail.at(-1 - tail)) tail++;
  // Never all of a side: a branch keeps a word on each side it has one.
  if (lead + tail >= Math.min(x.length, y.length)) return ["", ""];
  return [x.slice(0, lead), tail ? x.slice(-tail) : ""];
}

/** What a branch side cannot hold and still read back as one (player-words.mjs FIELD). */
const UNBRANCHABLE = /[:;$\n.!?…。！？]/;

/**
 * One template for a line two readers were shown differently: the words `male` and `female` share
 * as they are, and each run where they differ as a `$Gmale:female;` branch, whatever the
 * language. Null where they differ in nothing but spacing and case, and wherever a branch could
 * not be read back (player-words.mjs's BRANCH): a side with no words, or a run holding a `:`, `;`,
 * `$`, line break or sentence end.
 */
export function genderTemplate(male: string, female: string): string | null {
  const { a, b, pair } = wordPairs(male, female);
  const wordsA = (a.length + 1) / 2;
  const wordsB = (b.length + 1) / 2;
  /** Words [from, to) of a side, with the spacing between them. */
  const run = (pieces: string[], from: number, to: number) => (to > from ? pieces.slice(from * 2, to * 2 - 1).join("") : "");

  let out = "";
  let branches = 0;
  let i = 0;
  let j = 0;
  while (i < wordsA || j < wordsB) {
    if (i < wordsA && pair[i] === j) {
      out += a[i * 2] + (a[i * 2 + 1] ?? "");
      i++;
      j++;
      continue;
    }
    let nextI = i;
    while (nextI < wordsA && pair[nextI] === -1) nextI++;
    const nextJ = nextI < wordsA ? pair[nextI] : wordsB;
    const ours = run(a, i, nextI);
    const theirs = run(b, j, nextJ);
    const after = (nextI > i ? a[nextI * 2 - 1] : b[nextJ * 2 - 1]) ?? "";
    const [lead, tail] = sharedEdges(ours, theirs);
    const inner = (side: string) => side.slice(lead.length, side.length - tail.length);
    if (!inner(ours).trim() || !inner(theirs).trim() || UNBRANCHABLE.test(inner(ours) + inner(theirs))) return null;
    out += `${lead}$G${inner(ours)}:${inner(theirs)};${tail}${after}`;
    branches++;
    i = nextI;
    j = nextJ;
  }
  return branches ? out : null;
}

/**
 * The side a correction's text is of a `$G` our line lost, where the evidence says so: our text
 * has been shown to the other gender and never to the reader's (`readBy`). A text both have seen
 * branches on nothing, and theirs is a change to it. Null otherwise.
 */
export function readerSide(reader: ReaderGender | null, readBy: readonly ReaderGender[]): ReaderGender | null {
  return reader && !readBy.includes(reader) && readBy.includes(otherGender(reader)) ? reader : null;
}

/**
 * A plain corpus line and a player's text as one template, theirs for `theirsFor` and ours for the
 * other gender. Null where ours already branches, or genderTemplate makes none.
 */
export function genderSplit(ours: string, theirs: string, theirsFor: ReaderGender): string | null {
  if (/\$[gGuU]/.test(ours)) return null;
  return theirsFor === "f" ? genderTemplate(ours, theirs) : genderTemplate(theirs, ours);
}

/**
 * `contributed` with each `$c`/`$C` put back as the word the corpus line has in its place, for a
 * quest whose class word is the quest's own (class-words.ts). The addon turns the reader's
 * class into a slot wherever it appears, so a priest sends "a $c out in the mountains" for a
 * line about a priest; the corpus line still says which word it was.
 *
 * A slot is put back only where the words on both sides of it line up with the corpus, and
 * the corpus has one to three plain words between them. A slot the corpus also has, or one in
 * a sentence the corpus lacks, stays a slot.
 */
export function restoreClassWords(contributed: string, corpus: string): string {
  const theirs = placedTokens(contributed);
  const ours = tokensOf(corpus);
  const pair = lcsPairs(
    theirs.map(({ token }) => token.value),
    ours.map((token) => token.value),
  );

  let out = contributed;
  // From the end, so each splice leaves the earlier offsets as they were.
  for (let i = theirs.length - 1; i >= 0; i--) {
    const slot = theirs[i].token.value;
    if ((slot !== "$C" && slot !== "$CS") || pair[i] !== -1) continue;
    // A Korean ending is part of the corpus's word, so the word replaces both.
    const endings = pair[i + 1] === -1 ? theirs[i + 1].token.endings : undefined;
    const last = endings ? i + 1 : i;
    const before = i === 0 ? -1 : pair[i - 1];
    const after = last === theirs.length - 1 ? ours.length : pair[last + 1];
    if ((i > 0 && before === -1) || after === -1) continue;
    const gap = ours.slice(before + 1, after);
    if (gap.length === 0 || gap.length > SLOT_WORDS || gap.some((token) => token.kind !== "word")) continue;
    const ends = gap[gap.length - 1].value;
    if (!endsRun(ends, slot) || (endings && !hasEnding(ends, endings))) continue;
    const word = gap.map((token) => token.value).join(" ");
    out = out.slice(0, theirs[i].start) + word + out.slice(theirs[last].end);
  }
  return out;
}
