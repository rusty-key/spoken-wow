/**
 * How the workbench arranges slots: by race-gender, or the bare type for one with no gender, the
 * unit Gemini compares blind; and by how far each slot's newest design has got.
 */
import { newVoiceName } from "@/lib/voices/roster";

type Family = { race: string; gender: string | null };

/** `group` is `race-gender`, or the bare race for a type with no gender. */
export type SlotGroup = Family & { group: string };

export function groupOf({ race, gender }: Family): string {
  return newVoiceName(race, gender, null);
}

/** `orc-male-shady` in `orc-male` → `shady`; the group's own voice has no flavor. */
export function flavorOf(slot: string, group: string): string | null {
  return slot.startsWith(`${group}-`) ? slot.slice(group.length + 1) : null;
}

/** The slots' groups, in the order their first slot comes. */
export function slotGroups<S extends Family>(slots: readonly S[]): (SlotGroup & { slots: S[] })[] {
  const groups = new Map<string, SlotGroup & { slots: S[] }>();
  for (const slot of slots) {
    const key = groupOf(slot);
    const group = groups.get(key);
    if (group) group.slots.push(slot);
    else groups.set(key, { group: key, race: slot.race, gender: slot.gender, slots: [slot] });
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
 * Whether Draft next version from review applies: needs work, or not reviewed yet (a sibling's notes may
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

/**
 * Where a slot's newest version is in the work, so the page can make that one step the loud one.
 * Needs work goes back to the start: the fix is a new version.
 */
export type NextStep = "design" | "save" | "sample" | "verdict" | "revise" | "show" | "adopt" | "done";

/** The steps a version goes through, in order; "revise" starts the next version, so it counts as the first. */
export const STEPS: readonly NextStep[] = ["design", "save", "sample", "verdict", "show", "adopt"];

export function nextStep(
  newest: {
    voiceId: string | null;
    voiceDeletedAt: string | null;
    samples: readonly unknown[];
    reviews: readonly { status: ReviewStatus }[];
    isPublic: boolean;
    playersHearOlderLines: boolean;
  } | null,
  pointedVoiceId: string | null,
): NextStep {
  if (!newest) return "design";
  if (newest.voiceId === null || newest.voiceDeletedAt !== null) return "save";
  if (newest.samples.length === 0) return "sample";
  const doneness = donenessOf(newest);
  if (doneness === "pending") return "verdict";
  if (doneness === "needs-work") return "revise";
  if (!newest.isPublic || newest.playersHearOlderLines) return "show";
  if (pointedVoiceId !== newest.voiceId) return "adopt";
  return "done";
}

/** The step's place in STEPS, from 1. */
export const stepNumber = (step: NextStep): number => (step === "revise" ? 1 : STEPS.indexOf(step) + 1);
