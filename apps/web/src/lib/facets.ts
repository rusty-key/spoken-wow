/**
 * The values the filter dropdowns can offer.
 *
 * The roster (migration 0071, roster-store.ts), so a type or voice an admin adds is filterable
 * before any line uses it, and the filters, /voices and the triage selects offer the same set.
 *
 * Being closed sets also makes them a whitelist, which is what lets /api/search take these
 * straight from a query string.
 *
 * The zones are the ones players' sightings name (lib/quests/sightings.ts), asked
 * on every call rather than kept with the roster, since sightings arrive between roster moves.
 *
 * `source` and `npcType` are absent on purpose: they are closed unions on CorpusLine, so
 * their lists live next to the type in lib/search.ts.
 */
import type { Game } from "./game";
import type { Lang } from "./lang";
import { offeredZones, type QuestZone } from "./quests/sightings";
import type { Roster } from "./voices/roster";
import { gameOf } from "./teams/store";
import { loadRoster } from "./voices/roster-store";
import { GENDERS } from "./voices/voices";

export type Facets = {
  races: string[];
  genders: string[];
  flavors: string[];
  voices: string[];
  /**
   * Every race/gender/flavor the roster pairs.
   *
   * A flavor belongs to a race-gender - only tauren, troll and orc have a shaman voice, and
   * only night elves a priestess - so offering all fifty against a chosen race would mostly
   * offer ways to select nothing. Carried as triples rather than a map keyed by race-gender
   * so a partial selection (a race with no gender) narrows by the same filter.
   */
  flavorScopes: { race: string; gender: string; flavor: string }[];
  zones: readonly QuestZone[];
  game: Game;
};

const sorted = (values: Iterable<string>) => [...new Set(values)].sort((a, b) => a.localeCompare(b));

/** Per roster: /api/search asks on every request, and the roster is one instance until it moves. */
const built = new WeakMap<Roster, Omit<Facets, "zones" | "game">>();

export async function facets(lang: Lang): Promise<Facets> {
  const roster = await loadRoster(lang);
  let value = built.get(roster);
  if (!value) {
    value = {
      races: roster.races,
      genders: [...GENDERS],
      flavors: sorted(roster.data.flavors.map((flavor) => flavor.flavor)),
      voices: roster.voiceNames,
      // A genderless type's flavors match a race with no gender chosen.
      flavorScopes: roster.flavorScopes().map((scope) => ({ ...scope, gender: scope.gender ?? "" })),
    };
    built.set(roster, value);
  }
  const game = await gameOf(lang);
  return { ...value, game, zones: await offeredZones(game) };
}
