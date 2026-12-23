/**
 * The bodies an NPC is voiced as, against the body a player saw it drawn as: another sex, or
 * another race (an Ironforge Reveler drawn as a gnome). Seeing one writes nothing: it is suggested
 * to the site admin (suggestions.ts), and splitNpc runs on their word alone.
 */
import { defaultFlavorFor } from "@/lib/quests/catalogue";

import { voiceFromDisplays } from "./display-voices";
import { raceOfModel } from "./models";
import type { Observed } from "./resolve";
import { isSex, SEX_GENDER, sexOf, type Sex } from "./npc";
import { getBodies, upsertBody, type NpcBodyAnswer, type NpcResolution } from "./store";

export type BodyInput = Omit<NpcBodyAnswer, "gender" | "updatedAt">;

/** The race a player saw: the model's where the map knows it, else the NPC's own. */
function seenRace(observed: Observed, sex: Sex, race: string): string {
  return raceOfModel(observed.modelFileId, SEX_GENDER[sex]) ?? race;
}

/**
 * The body the player saw, answered from what the client reported. May read the whole catalogue
 * for the flavor, so never call it while holding a transaction.
 */
export async function answerFor(
  observed: Pick<Observed, "npcId" | "modelFileId" | "displayIds">,
  sex: Sex,
  race: string,
): Promise<BodyInput> {
  const gender = SEX_GENDER[sex];
  const displays = observed.displayIds.length
    ? await voiceFromDisplays(observed.displayIds, observed.modelFileId)
    : null;
  const exact = displays?.exact && displays.voice.gender === gender && displays.voice.race === race
    ? displays.voice : null;
  const offered = displays && !displays.exact && displays.gender === gender && displays.race === race ? displays.flavors : [];
  const fallback = exact ? null : await defaultFlavorFor(race, gender);
  return {
    npcKind: "creature",
    npcId: observed.npcId as number,
    race,
    sex,
    weight: null,
    flavor: exact ? exact.flavor : offered.length && !offered.includes(fallback ?? "") ? offered[0] : fallback,
    provenance: exact ? "display" : "client",
    confirmed: Boolean(exact),
    doubtful: false,
    note: null,
    resolvedBy: null,
  };
}

/**
 * Split `npc` into its own body and `other`: its own answer, as `own` restamps it, for the body
 * it is -- unless that body is answered already. Every split goes through here, so a split NPC
 * always has its own body's row.
 */
export async function splitNpc(
  npc: NpcResolution,
  other: BodyInput,
  own: Partial<BodyInput> = {},
  bodies?: NpcBodyAnswer[],
): Promise<void> {
  const sex = sexOf(npc.gender);
  if (sex === null || !npc.race || (other.sex === sex && other.race === npc.race)) {
    throw new Error(`splitNpc: ${npc.npcKind}/${npc.npcId} is not another body`);
  }
  const race = npc.race;
  if (!(bodies ?? (await getBodies(npc.npcKind, npc.npcId))).some((row) => row.sex === sex && row.race === race)) {
    await upsertBody({
      npcKind: npc.npcKind,
      npcId: npc.npcId,
      race,
      sex,
      weight: null,
      flavor: npc.flavor,
      provenance: npc.provenance === "none" ? "client" : npc.provenance,
      confirmed: npc.confirmed,
      doubtful: npc.doubtful,
      note: null,
      resolvedBy: npc.resolvedBy,
      ...own,
    });
  }
  await upsertBody(other);
}

type Body = { race: string; sex: Sex };

/** The body the player saw `npc` drawn as; null where either has no race and sex to compare. */
function bodySeen(observed: Observed, npc: NpcResolution | null): Body | null {
  const sex = observed.sex;
  if (observed.npcKind !== "creature" || observed.npcId === null || !isSex(sex) || !npc?.race) return null;
  if (sexOf(npc.gender) === null || npc.provenance === "none") return null;
  return { race: seenRace(observed, sex, npc.race), sex };
}

function isOwnBody(npc: NpcResolution, body: Body): boolean {
  return body.race === npc.race && body.sex === sexOf(npc.gender);
}

/** Whether `npc` is voiced as `body`. One npc_body row alone splits nothing: the npc row answers. */
export function isVoicedAs(npc: NpcResolution, bodies: readonly NpcBodyAnswer[], body: Body): boolean {
  if (bodies.length < 2) return isOwnBody(npc, body);
  return bodies.some((row) => row.race === body.race && row.sex === body.sex);
}

/**
 * Whether what the player saw says nothing about the NPC's one answer: it was drawn as another
 * body, or its bodies are answered one by one.
 */
export async function answersAnotherBody(observed: Observed, npc: NpcResolution | null): Promise<boolean> {
  const seen = bodySeen(observed, npc);
  if (!npc || !seen) return false;
  return !isOwnBody(npc, seen) || (await getBodies(npc.npcKind, npc.npcId)).length >= 2;
}

/** The body the player saw that the NPC is not voiced as; null where it is, or none can be told. */
export async function bodyToSuggest(observed: Observed, npc: NpcResolution | null): Promise<Body | null> {
  const seen = bodySeen(observed, npc);
  if (!npc || !seen || isVoicedAs(npc, await getBodies(npc.npcKind, npc.npcId), seen)) return null;
  return seen;
}
