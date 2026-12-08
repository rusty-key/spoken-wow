/**
 * Whether the team being worked in may use AI tools. `can()` merges a person's grants across a
 * language's teams and passes a site owner everywhere, so without this a site owner working in a
 * voice actor team would reach every AI page and route.
 */
import "server-only";

import { allLangs, type Lang } from "@/lib/lang";
import { AI_CAPABILITIES, can, type Capability, type Viewer } from "@/lib/permissions";

import { freshOwners, teamKinds, voiceActorLangs } from "./store";

/** False in a voice actor team; true in an AI team and where there is no team. */
export async function aiAllowedIn(lang: Lang): Promise<boolean> {
  return (await aiLangs([lang])).length === 1;
}

/** Asks who is acting only in a language a voice actor team voices: the queue polls this for every language. */
export async function aiLangs(langs: readonly Lang[]): Promise<Lang[]> {
  const voiced = await voiceActorLangs();
  const asked = langs.filter((lang) => voiced.has(lang));
  if (asked.length === 0) return [...langs];
  const owners = await freshOwners(asked);
  // After the owners, so a team their read had to fetch again is in the kinds too.
  const kinds = await teamKinds();
  return langs.filter((lang) => {
    const team = owners.get(lang);
    return !team || kinds.get(team) !== "va";
  });
}

/** `can`, and for an AI capability also that the team worked in `lang` may use AI. */
export async function canHere(viewer: Viewer | null, capability: Capability, lang: Lang): Promise<boolean> {
  if (!can(viewer, capability, lang)) return false;
  return !AI_CAPABILITIES.includes(capability) || (await aiAllowedIn(lang));
}

/** spendsCredits, counting only the languages worked in an AI team. */
export async function spendsHere(viewer: Viewer | null): Promise<boolean> {
  const langs = allLangs().filter((lang) => can(viewer, "regenerate", lang) || can(viewer, "configure", lang));
  return (await aiLangs(langs)).length > 0;
}

/**
 * What a text override takes in `lang`. A voice actor team has no `regenerate`, and the person who
 * hears the result there is the one recording it.
 */
export async function overrideCapability(lang: Lang): Promise<"regenerate" | "record"> {
  return (await aiAllowedIn(lang)) ? "regenerate" : "record";
}

/** Whether `viewer` may write text overrides in `lang`, under the capability the team worked in grants. */
export async function canOverride(viewer: Viewer | null, lang: Lang): Promise<boolean> {
  return can(viewer, await overrideCapability(lang), lang);
}
