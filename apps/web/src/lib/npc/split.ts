/**
 * The bodies an NPC is voiced as, against the body a player saw it drawn as: another sex, or
 * another race (an Ironforge Reveler drawn as a gnome). Seeing one writes nothing: it is suggested
 * to the site admin (suggestions.ts), and addBody runs on their word alone.
 */
import type { Game } from "@/lib/game";
import { defaultFlavorFor } from "@/lib/quests/catalogue";

import { voiceFromDisplays } from "./display-voices";
import { raceOfModel } from "./models";
import type { Observed } from "./resolve";
import { isSex, SEX_GENDER, sexOf, type Sex } from "./npc";
import { getBodies, upsertBody, type NpcBodyAnswer, type NpcResolution } from "./store";

type Body = { race: string; sex: Sex };

/** The race a player saw: the model's where the map knows it, else the NPC's own. */
function seenRace(observed: Observed, sex: Sex, race: string): string {
  return raceOfModel(observed.modelFileId, SEX_GENDER[sex]) ?? race;
}

/**
 * The flavor to offer for a body the player saw. May read the whole catalogue, so never call it
 * while holding a transaction.
 */
export async function flavorSeen(
  observed: Pick<Observed, "modelFileId" | "displayIds">,
  sex: Sex,
  race: string,
): Promise<{ flavor: string | null; provenance: "display" | "client" }> {
  const gender = SEX_GENDER[sex];
  const displays = observed.displayIds.length
    ? await voiceFromDisplays(observed.displayIds, observed.modelFileId)
    : null;
  if (displays?.exact && displays.voice.gender === gender && displays.voice.race === race) {
    return { flavor: displays.voice.flavor, provenance: "display" };
  }
  const offered = displays && !displays.exact && displays.gender === gender && displays.race === race ? displays.flavors : [];
  const fallback = await defaultFlavorFor(race, gender);
  return { flavor: offered.length && !offered.includes(fallback ?? "") ? offered[0] : fallback, provenance: "client" };
}

/** Whether the NPC can have several bodies: a beast's type has no gender to split by. */
export function canHaveBodies(npc: NpcResolution): boolean {
  return Boolean(npc.race) && sexOf(npc.gender) !== null;
}

/**
 * Splitting keeps the NPC's present answer as its own body's. `body` may itself be the NPC's own:
 * an import can split an NPC without it.
 */
export async function addBody(
  game: Game,
  npc: NpcResolution,
  body: Body & { flavor: string | null; doubtful: boolean },
  resolvedBy: string,
  bodies: readonly NpcBodyAnswer[],
): Promise<void> {
  const sex = sexOf(npc.gender);
  if (sex === null || !npc.race) throw new Error(`addBody: ${npc.npcKind}/${npc.npcId} has no body of its own`);
  const own = { race: npc.race, sex, flavor: npc.flavor, doubtful: false };
  const answered = bodies.some((row) => row.race === own.race && row.sex === own.sex);
  for (const row of answered || isOwnBody(npc, body) ? [body] : [own, body]) {
    await upsertBody(game, {
      ...row, npcKind: npc.npcKind, npcId: npc.npcId, weight: null, provenance: "moderator",
      confirmed: true, note: null, resolvedBy,
    });
  }
}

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

/** Whether what the player saw says nothing about the NPC's one answer. */
export async function answersAnotherBody(
  game: Game,
  observed: Observed,
  npc: NpcResolution | null,
): Promise<boolean> {
  const seen = bodySeen(observed, npc);
  if (!npc || !seen) return false;
  return !isOwnBody(npc, seen) || (await getBodies(game, npc.npcKind, npc.npcId)).length >= 2;
}

export async function bodyToSuggest(
  game: Game,
  observed: Observed,
  npc: NpcResolution | null,
): Promise<Body | null> {
  const seen = bodySeen(observed, npc);
  if (!npc || !seen || isVoicedAs(npc, await getBodies(game, npc.npcKind, npc.npcId), seen)) return null;
  return seen;
}
