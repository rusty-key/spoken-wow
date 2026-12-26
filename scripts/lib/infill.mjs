// Race and class variants as a quests pack carries them. The addon reads both the file names and the
// rows written here (addons/Spoken_Quests/Variants.lua), so they are made here and nowhere else.

/** The client's own ids (UnitRace, UnitClass), which do not change with its language. */
export const RACE_IDS = {
  human: 1, dwarf: 3, "night elf": 4, gnome: 7, "high order skyborne": 95,
  orc: 2, undead: 5, tauren: 6, troll: 8, "windshaper skyborne": 96,
};
export const CLASS_IDS = {
  warrior: 1, paladin: 2, hunter: 3, rogue: 4, priest: 5, shaman: 7, mage: 8, warlock: 9, druid: 11,
};

function idIn(ids, name) {
  if (!Object.hasOwn(ids, name)) throw new Error(`no client id for ${name}`);
  return ids[name];
}

/** Who a variant is said for: "r5", "c1" or "r5c1". */
export const readerKey = ({ race, class: own }) =>
  `${race ? `r${idIn(RACE_IDS, race)}` : ""}${own ? `c${idIn(CLASS_IDS, own)}` : ""}`;

/** The variant's file in its line's folder, without the extension. `piece` counts from 0. */
export const variantFile = (piece, reader) => `${String(piece + 1).padStart(2, "0")}-${readerKey(reader)}`;

const short = (seconds) => String(Number(seconds.toFixed(3)));

/**
 * A line's row in SoundVariantsByFileName. `joined` are the pieces, from 0, that carry on the sentence
 * before. Each variant has the `piece` it replaces, its `id`, `length` and `spans`: the take's words
 * `from` up to `to`, said from `start` to `end`, and the `words` in their place, `seconds` long.
 */
export function packVariants(joined, variants) {
  const phrases = new Map();
  for (const { piece, id, length, spans, ...reader } of variants) {
    // "an orc" also replaces the article that "a troll" keeps, so one phrase can need two of these.
    const phrase = ["p", piece + 1, ...spans.flatMap(({ from, to, start, end }) => [from + 1, to - from, short(start), short(end)])].join("\t");
    const said = ["v", readerKey(reader), id, short(length), ...spans.flatMap(({ seconds, words }) => [short(seconds), words])].join("\t");
    phrases.set(phrase, [...(phrases.get(phrase) ?? []), said]);
  }
  return [joined.map((piece) => piece + 1).join("\t"), ...[...phrases].flatMap(([phrase, said]) => [phrase, ...said])].join("\n");
}

/**
 * Each phrase and reader's newest decision: what the site encodes, and what a pack ships. An attempt
 * still open or unheard changes nothing.
 */
export const DECIDED_VARIANTS_SQL = `select distinct on ("planId", "phrase", "race", "class") *
    from "infill_variant" where "decidedAt" is not null
   order by "planId", "phrase", "race", "class", "decidedAt" desc, "id" desc`;
