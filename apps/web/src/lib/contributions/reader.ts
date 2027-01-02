/**
 * The reader taken back out of a line the addon sent as the client showed it.
 *
 * The client writes the reader's name, class and race into a line where the template has `$N`,
 * `$C` and `$R`, and a line voiced from that would greet every player by one player's name. An
 * addon that marks its envelope `shown=1` sends the text as shown, with the reader's facts beside
 * it (Spoken's Contribute.lua, ReaderFields), and the tokens go back here, where a better rule
 * reaches every row without waiting on players to update. An envelope without the mark comes from
 * an older addon, which put the tokens back itself, and is read as it is.
 *
 * The name is the one fact the site does not keep. `nameless` swaps it for `$N` and drops it from
 * the fields, and is what is stored as a contribution's `raw` and a report's context. Class and
 * race stay as shown there, so the rule for them can be run again; `detemplated` swaps them too,
 * for the row's text.
 *
 * Node-free: a report's context is read in the browser too.
 */
import type { Envelope } from "./envelope";

const NAME = "reader";

function isShown(envelope: Envelope): boolean {
  return envelope.fields.shown === "1";
}

type Swap = { word: string; token: string; kind: "name" | "class" | "race"; strict?: boolean };

type Range = readonly [number, number];

const HANGUL: readonly Range[] = [[0x1100, 0x11ff], [0x3130, 0x318f], [0xac00, 0xd7af]];

const HAN: readonly Range[] = [[0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff]];

/**
 * The code points past ASCII that end a word, as Spoken's Contribute.lua lists them: Latin-1 and
 * general punctuation, symbols, emoji, and Hangul, kana and Han, which put no space between a name
 * and the next word ("홍길동님"). Hangul ends one only on the right.
 */
const SEPARATORS: readonly Range[] = [
  [0x80, 0xa9], [0xab, 0xb4], [0xb6, 0xb9], [0xbb, 0xbf], [0xd7, 0xd7], [0xf7, 0xf7],
  [0x2000, 0x206f], [0x20a0, 0x20cf], [0x2190, 0x23ff], [0x2500, 0x27bf], [0x2e00, 0x2e7f],
  [0x3000, 0x3004], [0x3008, 0x3020], [0x3030, 0x3030], [0x303d, 0x303f],
  [0xfe30, 0xfe6f], [0xff00, 0xff0f], [0xff1a, 0xff20], [0xff3b, 0xff40], [0xff5b, 0xff65],
  [0xffe0, 0xffee], [0x1f000, 0x1faff],
  [0x3040, 0x30ff],
  ...HAN,
  ...HANGUL,
];

function inRanges(point: number, ranges: readonly Range[]): boolean {
  return ranges.some(([first, last]) => point >= first && point <= last);
}

/**
 * ASCII letters and digits only, so "Tester's" and "Tester-like" still hold the name. `strict`
 * makes Han part of the word, so only punctuation ends it. A name written in Han takes it, so a
 * one-character Forever main name ("风 木") does not take 风 out of 暴风城.
 */
function isWordPoint(point: number | undefined, strict = false): boolean {
  if (point === undefined) return false;
  if (point < 0x80) return /[0-9A-Za-z]/.test(String.fromCodePoint(point));
  if (strict && inRanges(point, HAN)) return true;
  return !inRanges(point, SEPARATORS);
}

function isHangul(point: number | undefined): boolean {
  return point !== undefined && inRanges(point, HANGUL);
}

function hasHan(word: string): boolean {
  return [...word].some((ch) => inRanges(ch.codePointAt(0) as number, HAN));
}

/**
 * Hangul ends a word on the right, where a particle follows a name with no space, but not on the
 * left: nothing comes straight before a Korean name, and a reader named "서" would otherwise take "어서".
 */
function isWholeWord(before: number | undefined, after: number | undefined, strict = false): boolean {
  return !isWordPoint(before, strict) && !isHangul(before) && !isWordPoint(after, strict);
}

/**
 * What Chinese joins to a class or race word to make a name that is not the reader: 亡灵天灾 (the
 * Scourge), 黑铁矮人 (a Dark Iron dwarf), 法师区 (the Mage Quarter). Spoken's Contribute.lua holds the
 * same lists, for a gossip line's key. An entry must never stand beside `$C` or `$R` in the game's own
 * zhCN and zhTW text: 大 alone is not one, because ogres say 大$R.
 */
const NAME_PREFIXES = [
  "黑铁", "黑鐵", "黑石", "黑岩", "暗炉", "暗爐", "炉堡", "爐堡", "暴风城",
  "暴風城", "达拉然", "達拉然", "枯木", "邪枝", "冰斧", "沙怒", "血顶", "血頂",
  "劈颅", "劈顱", "霜鬃", "暗矛", "赞达拉", "贊達拉", "阿塔莱", "阿塔萊", "戈杜尼",
  "龙喉", "龍喉", "蛮锤", "蠻錘", "铜须", "銅鬚", "雷矛", "麻风", "麻瘋",
  "高阶", "高階", "暗影", "黑暗", "骷髅", "骷髏", "食人魔", "死灵", "死靈",
  "迪菲亚", "迪菲亞", "十字军", "十字軍", "利爪", "猛禽", "尖牙",
];
const NAME_SUFFIXES = [
  "天灾", "天災", "壁垒", "壁壘", "卫兵", "衛兵", "哨兵", "飞艇", "飛艇",
  "工程学", "工程學", "祭司", "大厅", "大廳", "高地", "区", "區", "塔",
  "语", "語",
];
const WHOLE_NAMES = ["大法师", "大法師", "大德鲁伊", "大德魯伊", "暗夜精靈"];

function isInsideName(text: string, start: number, end: number): boolean {
  return (
    NAME_SUFFIXES.some((suffix) => text.startsWith(suffix, end)) ||
    NAME_PREFIXES.some((prefix) => text.endsWith(prefix, start)) ||
    WHOLE_NAMES.some((name) => name.length > end - start && text.endsWith(name, end))
  );
}

function pointBefore(text: string, index: number): number | undefined {
  if (index === 0) return undefined;
  const unit = text.charCodeAt(index - 1);
  return unit >= 0xdc00 && unit <= 0xdfff && index >= 2 ? text.codePointAt(index - 2) : unit;
}

type Found = Swap & { start: number; end: number };

/**
 * One pass, longest word first at each place, so a part of the name inside a longer class
 * ("Hunter" in "Demon Hunter") cannot take it before the class does.
 */
function findWords(text: string, swaps: readonly Swap[]): Found[] {
  // Most lines hold none of the reader's words, and a batch upload is hundreds of lines.
  const present = swaps.filter(({ word }) => text.includes(word));
  const found: Found[] = [];
  let index = 0;
  next: while (present.length > 0 && index < text.length) {
    for (const swap of present) {
      const end = index + swap.word.length;
      if (text.startsWith(swap.word, index) && isWholeWord(pointBefore(text, index), text.codePointAt(end), swap.strict)) {
        // Kept as a find, so a shorter word inside this one ("天裔") cannot take its place.
        const token = swap.kind !== "name" && isInsideName(text, index, end) ? swap.word : swap.token;
        found.push({ ...swap, token, start: index, end });
        index = end;
        continue next;
      }
    }
    index += 1;
  }
  return found;
}

function replaced(text: string, found: readonly Found[], tokenOf: (word: Found, at: number) => string): string {
  let out = "";
  let kept = 0;
  found.forEach((word, at) => {
    out += text.slice(kept, word.start) + tokenOf(word, at);
    kept = word.end;
  });
  return out + text.slice(kept);
}

function swapWords(text: string, swaps: readonly Swap[]): string {
  return replaced(text, findWords(text, swaps), (word) => word.token);
}

/**
 * Longer than any name, class or race the game has: the envelope is a public paste, and a field of
 * thousands of words would be thousands of swaps tried at every letter of the text.
 */
const READER_MAX = 64;

/** A reader fact `fields` holds, or nothing for one too long to be what the game says. */
function readerFact(fields: Record<string, string>, key: string): string | undefined {
  const value = fields[key];
  return value && value.length <= READER_MAX ? value : undefined;
}

/**
 * The name whole and by any one part ("Valaas Dawnsight" is greeted "Valaas"), as written and in
 * capitals. A name in Han is Forever's "main sub": a line writes the main name, a page may write
 * it whole, and the sub name alone would only take itself out of ordinary text.
 */
function nameWords(name: string | undefined): string[] {
  if (!name) return [];
  if (hasHan(name)) {
    const whole = name.trim();
    const main = whole.split(/\s+/)[0];
    return main === whole ? [whole] : [whole, main];
  }
  return [name, name.toUpperCase()].flatMap((form) => {
    const parts = form.split(/\s+/).filter((part) => part && part !== form);
    return [form, ...parts];
  });
}

/** Whether the quest is one only the reader's class can take: there the class is the quest's own word. */
function isClassQuest(fields: Record<string, string>): boolean {
  const id = Number(fields.readerClassID);
  return Number.isInteger(id) && id > 0 && Number(fields.questClasses) === 2 ** (id - 1);
}

/** The reader's class where the quest is one only that class can take, null elsewhere. */
export function classQuestOf(envelope: Envelope): string | null {
  return isClassQuest(envelope.fields) ? (readerFact(envelope.fields, "readerClass") ?? null) : null;
}

/**
 * Whether a class or race word takes the strict boundary: a Chinese page. Chinese writes one word
 * for a noun and an address (德鲁伊咒语, 你好，德鲁伊。), and English pages almost never carry a
 * class token, so there a word against Han is a noun. Quest text and gossip stay loose: Blizzard's
 * Chinese puts the address straight after an adjective in a quarter of its class lines (尊贵的$c).
 */
function strictClass(envelope: Envelope): boolean {
  if (envelope.source !== "readables") return false;
  const locale = envelope.fields.locale ?? "";
  return locale === "zhCN" || locale === "zhTW";
}

/**
 * The word Blizzard's own lines use for a race, where `UnitRace` answers the race's full name. For
 * a Skyborne a client answers the race and the branch of it the character took (zhCN 高阶会天裔 or
 * 塑风者天裔, koKR 고등 마법원 스카이본 or 바람구체자 스카이본), and the dialogue says 天裔 or
 * 스카이본; without this, that word stays in the text and every player hears it. Keyed on the
 * client's own answer, so only the client that says the long name takes it. A Map, not an object:
 * `readerRace` is a public paste, and "constructor" would reach the prototype.
 */
const RACE_WORDS = new Map<string, string>([
  ["高阶会天裔", "天裔"],
  ["塑风者天裔", "天裔"],
  ["高天盟天裔精靈", "天裔精靈"],
  ["塑風者天裔精靈", "天裔精靈"],
  ["고등 마법원 스카이본", "스카이본"],
  ["바람구체자 스카이본", "스카이본"],
  ["Cielonato Formavientos", "Cielonato"],
  ["Cielonata Formavientos", "Cielonata"],
  ["Cielonato de la Orden Eminente", "Cielonato"],
  ["Cielonata de la Orden Eminente", "Cielonata"],
  ["Cielonato de la Suma Orden", "Cielonato"],
  ["Cielonata de la Suma Orden", "Cielonata"],
  ["Celonato Moldavento", "Celonato"],
  ["Celonata Moldavento", "Celonata"],
  ["Celonato da Alta Ordem", "Celonato"],
  ["Celonata da Alta Ordem", "Celonata"],
  ["Éolide sculpte-vents", "Éolide"],
  ["Éolide de l’Ordre suprême", "Éolide"],
  ["Небеснорожденный из Ваятелей ветра", "Небеснорожденный"],
  ["Небеснорожденный из Высшего ордена", "Небеснорожденный"],
]);

/**
 * Whether a race's short word may be the reader. On a page, only in Chinese, whose strict boundary
 * tells an address from the word in prose: elsewhere a page writes it as its own word (스카이본 군도,
 * the Skyborne Isles) with the same particle or space after it.
 */
function takesShortRace(envelope: Envelope): boolean {
  return envelope.source !== "readables" || strictClass(envelope);
}

/**
 * The swaps for the reader `fields` describe, longest first; class and race kept as written unless
 * `tokens`. A word kept as written is still a swap, so a part of the name inside it ("Hunter" in
 * "Demon Hunter") cannot take it.
 */
function swapsOf(fields: Record<string, string>, tokens: boolean, strict = false, shortRace = true): Swap[] {
  const swaps: Swap[] = [];
  const addCased = (word: string | undefined, kind: "class" | "race", upper: string, lower: string, swapped: boolean) => {
    if (!word) return;
    const glued = swapped && strict;
    swaps.push({ word, token: swapped ? upper : word, kind, strict: glued });
    const lowered = word.toLowerCase();
    if (lowered !== word) swaps.push({ word: lowered, token: swapped ? lower : lowered, kind, strict: glued });
  };
  const name = readerFact(fields, NAME);
  const hanName = name !== undefined && hasHan(name);
  for (const word of nameWords(name)) swaps.push({ word, token: "$N", kind: "name", strict: hanName });
  // A locale that names a class by gender ("Kriegerin") may write the other form.
  const classSwapped = tokens && !isClassQuest(fields);
  for (const key of ["readerClass", "readerClassMale", "readerClassFemale"]) {
    addCased(readerFact(fields, key), "class", "$C", "$c", classSwapped);
  }
  addCased(readerFact(fields, "readerRace"), "race", "$R", "$r", tokens);
  // The word the game's own lines say for that race, only where this client answers the long name.
  // Boundary as the class word takes it: a page is prose where 天裔精灵 is the race's own people,
  // and quest text and gossip are where Blizzard glues the address to a modifier.
  const race = readerFact(fields, "readerRace");
  const word = tokens && shortRace ? RACE_WORDS.get(race ?? "") : undefined;
  if (word) {
    addCased(word, "race", "$R", "$r", true);
    // The other branch's name holds one of these words too, and the loose boundary would take the
    // rest of it as the reader: 塑风者天裔的长老 is one name, not 塑风者$R的长老.
    for (const name of RACE_WORDS.keys()) {
      if (name === race) continue;
      for (const kept of [name, name.toLowerCase()]) swaps.push({ word: kept, token: kept, kind: "race", strict });
    }
  }
  // Each word once, the first swap given for it kept: a name part said twice is one swap.
  const seen = new Set<string>();
  const unique = swaps.filter(({ word }) => !seen.has(word) && Boolean(seen.add(word)));
  return unique.sort((a, b) => b.word.length - a.word.length);
}

/**
 * The envelope with the reader's name out of its text and fields; any other envelope as it is. Taken
 * out wherever a name is given, whether or not the text is marked as shown.
 */
export function nameless<S extends string>(envelope: Envelope<S>): Envelope<S> {
  if (!(NAME in envelope.fields)) return envelope;
  const { [NAME]: _name, ...fields } = envelope.fields;
  const text = envelope.text === null ? null : swapWords(envelope.text, swapsOf(envelope.fields, false));
  return { ...envelope, fields, text };
}

/** The swaps that put the tokens back in a text sent as shown. */
function intakeSwaps(envelope: Envelope): Swap[] {
  return swapsOf(envelope.fields, true, strictClass(envelope), takesShortRace(envelope));
}

/** The envelope's text with the reader's name, class and race as `$N`, `$C` and `$R`. */
export function detemplated(envelope: Envelope): string | null {
  if (!isShown(envelope) || envelope.text === null) return envelope.text;
  return swapWords(envelope.text, intakeSwaps(envelope));
}

export type ReaderWord = { kind: "class" | "race"; word: string; token: string; start: number; end: number };

/**
 * None for an envelope that is not `shown`. A word intake keeps as written (the class on a quest
 * only that class can take) is left out: there is nothing to decide.
 */
export function readerWords(envelope: Envelope): ReaderWord[] {
  if (!isShown(envelope) || envelope.text === null) return [];
  return findWords(envelope.text, intakeSwaps(envelope))
    .filter((found) => found.kind !== "name" && found.token !== found.word)
    .map(({ kind, word, token, start, end }) => ({ kind: kind as ReaderWord["kind"], word, token, start, end }));
}

/** `kept` holds indexes into `readerWords`. */
export function detemplatedKeeping(envelope: Envelope, kept: ReadonlySet<number>): string | null {
  if (!isShown(envelope) || envelope.text === null) return envelope.text;
  const found = findWords(envelope.text, intakeSwaps(envelope));
  let at = -1;
  return replaced(envelope.text, found, (word) => {
    if (word.kind === "name" || word.token === word.word) return word.token;
    at += 1;
    return kept.has(at) ? word.word : word.token;
  });
}

/** The words a client answering `race` shows for it: the answer, and the shorter word the game's own lines use. */
export function raceWordsOf(race: string): string[] {
  const word = RACE_WORDS.get(race);
  return word ? [race, word] : [race];
}
