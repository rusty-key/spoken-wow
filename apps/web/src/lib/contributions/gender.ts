/**
 * A player's gender as the corrections tab weighs it: the reader a client showed a line to, and
 * the side of a `$G` each text is. Node-free, for the tab's client component.
 */
import { BASE_LANG } from "@/lib/lang";
import { branchesOnPlayerGender } from "@/lib/player-words";
import { fill } from "@/lib/site-text/format";
import type { UiText } from "@/lib/ui-text/en";

/** As quest_line's playerGender and readerGenders write it. */
export type ReaderGender = "m" | "f";

export type ReaderText = string | Record<ReaderGender, string>;

export function textForReader(text: ReaderText, gender: ReaderGender | null): string {
  return typeof text === "string" ? text : text[gender ?? "m"];
}

export function otherGender(gender: ReaderGender): ReaderGender {
  return gender === "f" ? "m" : "f";
}

export function isReaderGender(value: unknown): value is ReaderGender {
  return value === "m" || value === "f";
}

/** The player gender a line is for, by its id's `:m`/`:f` suffix; null for a line every player hears. */
export function sideOf(lineId: string): ReaderGender | null {
  const suffix = /:([mf])$/.exec(lineId)?.[1];
  return isReaderGender(suffix) ? suffix : null;
}

/**
 * Whether only a moderator can say which side of a split wording `text` replaces. Both
 * sides are listed only where the reader's gender is unknown, and a `$G` text replaces both.
 */
export function needsSide(
  wordings: readonly { lineId: string; variant: number }[],
  index: number,
  text: string,
): boolean {
  const { lineId, variant } = wordings[index];
  const side = sideOf(lineId);
  if (!side || branchesOnPlayerGender(text)) return false;
  const other = `${lineId.slice(0, -1)}${otherGender(side)}`;
  return wordings.some((line) => line.lineId === other && line.variant === variant);
}

export function sexWord(t: UiText, gender: ReaderGender): string {
  return gender === "m" ? t.reports.landing.facts.sex.male : t.reports.landing.facts.sex.female;
}

/** The side a line is for, in words. An English correction writes both sides, so neither is named. */
export function sideWord(t: UiText, locale: string, lineId: string): string | null {
  const side = locale === BASE_LANG ? null : sideOf(lineId);
  return side && sexWord(t, side);
}

export function readingWord(t: UiText, genders: readonly ReaderGender[]): string {
  const [head, tail] = genders.map((gender) => sexWord(t, gender));
  return tail === undefined ? head : fill(t.teams.listJoin, { head, tail });
}
