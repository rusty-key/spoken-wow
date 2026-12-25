/**
 * What an address with `?game=` reads. Spoken on Retail puts it in its report links, which name no
 * team, and an address naming no team is Classic's.
 */
import "server-only";

import { isGame, type Game } from "@/lib/game";
import type { Lang } from "@/lib/lang";
import { asTeam } from "@/lib/teams/acting";
import { gameOf, teamsOf } from "@/lib/teams/store";

/** The `game` parameter, null where the address names no game. */
export function gameParam(value: string | string[] | null | undefined): Game | null {
  return isGame(value) ? value : null;
}

/**
 * `work` reading `lang` in the game the address names: as the reader's own team where that is of
 * the game, else as the language's first team of it, the one its players hear. Null where the
 * game has no team in the language.
 */
export async function readingGame<T>(lang: Lang, game: Game | null, work: () => Promise<T>): Promise<T | null> {
  if (game === null || (await gameOf(lang)) === game) return work();
  const team = (await teamsOf(lang)).find((each) => each.game === game);
  return team ? asTeam(lang, team.id, work) : null;
}
