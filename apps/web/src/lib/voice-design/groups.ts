/**
 * How the workbench arranges slots: by race-gender, or the bare type for one with no gender, the
 * unit Gemini compares blind; and by how far each slot's newest design has got.
 */
import { newVoiceName, type Roster } from "@/lib/voices/roster";

/** `group` is `race-gender`, or the bare race for a type with no gender. */
export type SlotGroup = { group: string; race: string; gender: string | null };

/**
 * From the roster's voice row, not the name: `elemental-earth` is a flavor of a type with no
 * gender, which a name read as race-gender-flavor would take for a gender.
 */
export function groupOf(roster: Roster, slot: string): SlotGroup | null {
  const family = roster.familyOf(slot);
  if (!family) return null;
  const gender = family.gender || null;
  return { group: newVoiceName(family.race, gender, null), race: family.race, gender };
}

/** `orc-male-shady` in `orc-male` → `shady`; the group's own voice has no flavor. */
export function flavorOf(slot: string, group: string): string | null {
  return slot.startsWith(`${group}-`) ? slot.slice(group.length + 1) : null;
}

/** The slots' groups, in the order their first slot comes. */
export function slotGroups(roster: Roster, slots: readonly string[]): (SlotGroup & { slots: string[] })[] {
  const groups = new Map<string, SlotGroup & { slots: string[] }>();
  for (const slot of slots) {
    const found = groupOf(roster, slot);
    if (!found) continue;
    const group = groups.get(found.group);
    if (group) group.slots.push(slot);
    else groups.set(found.group, { ...found, slots: [slot] });
  }
  return [...groups.values()];
}

/**
 * The newest version, and an older one players still hear: the players filter reads its votes, so
 * its card stays beside them.
 */
export function onPage<D extends { isPublic: boolean }>(designs: readonly D[]): D[] {
  const [newest, ...older] = designs;
  if (!newest) return [];
  const heard = newest.isPublic ? undefined : older.find((design) => design.isPublic);
  return heard ? [newest, heard] : [newest];
}

export type ReviewStatus = "good" | "needs-work";

/** "none": no design yet; "pending": designed, nobody has given a verdict. */
export type Doneness = "none" | "pending" | ReviewStatus;

export const DONENESS: readonly Doneness[] = ["none", "pending", "needs-work", "good"];

/**
 * A version voiced by a voice the holder already had in ElevenLabs, picked rather than designed
 * here: the site never deletes it from their account, and never remixes it.
 */
export function isPicked(design: { analysis: Record<string, unknown> | null }): boolean {
  return design.analysis?.picked === true;
}

/**
 * Whether Revise from review applies: needs work, or not reviewed yet (a sibling's notes may
 * already say what to change), and Gemini has a sample line to listen to.
 */
export function isRevisable(design: { reviews: readonly { status: ReviewStatus }[]; samples: readonly unknown[] }): boolean {
  return design.reviews.at(-1)?.status !== "good" && design.samples.length > 0;
}

/** The newest verdict on the newest version; `reviews` oldest first. */
export function donenessOf(latest: { reviews: readonly { status: ReviewStatus }[] } | null): Doneness {
  if (!latest) return "none";
  return latest.reviews.at(-1)?.status ?? "pending";
}

/** What players make of a slot: by majority of the answers given, so a few votes count like many. */
export type PlayersSay = "fits" | "mixed" | "off" | "no-votes";

export const PLAYERS_SAY: readonly PlayersSay[] = ["off", "mixed", "fits", "no-votes"];

/**
 * The round players vote in now: the public version's newest showing. Skips are no opinion, so
 * they count for nothing; null when players hear none of the slot's versions.
 */
export function playersSay(
  designs: readonly { isPublic: boolean; showings: readonly { counts: Record<"fits" | "close" | "off" | "skip", number> }[] }[],
): PlayersSay | null {
  const round = designs.find((design) => design.isPublic)?.showings[0];
  if (!round) return null;
  const { fits, close, off } = round.counts;
  const answered = fits + close + off;
  if (answered === 0) return "no-votes";
  if (fits * 2 > answered) return "fits";
  if (off * 2 > answered) return "off";
  return "mixed";
}

/** Whether two sets of lines are the same audio, by the takes' hashes in order. */
export function sameLines(a: readonly { sha256: string }[], b: readonly { sha256: string }[]): boolean {
  return a.length === b.length && a.every((line, i) => line.sha256 === b[i].sha256);
}
