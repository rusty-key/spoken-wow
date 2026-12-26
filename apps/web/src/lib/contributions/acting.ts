/**
 * The contributions a request may act on: those of the game it acts in for their language. What
 * accepting writes goes to the acting team's game, so a row of another game would be half written
 * into the wrong one. Such a row is answered as one that does not exist.
 */
import "server-only";

import { BASE_LANG } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";
import { gameOf } from "@/lib/teams/store";

import { contributionPlaces, type ContributionPlace } from "./store";

export async function actingContributions(ids: readonly number[]): Promise<Map<number, ContributionPlace>> {
  const places = await contributionPlaces(ids);
  const acting = await Promise.all(
    [...places].map(async ([id, place]) => {
      const lang = (await knownLang(place.locale)) ?? BASE_LANG;
      return (await gameOf(lang)) === place.game ? ([[id, place]] as const) : [];
    }),
  );
  return new Map(acting.flat());
}

export async function actingContribution(id: number): Promise<ContributionPlace | null> {
  return (await actingContributions([id])).get(id) ?? null;
}
