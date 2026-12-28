import type { Game } from "@/lib/game";
import type { Lang } from "@/lib/lang";
import { branchesOnPlayerGender, playerTokenCounts } from "@/lib/player-words";

import type { ReaderGender } from "./gender";

/** A stored line a text would replace, and whose words it is on a moment split by player gender. */
export type ReadLine = { text: string; playerGender: ReaderGender | null };

/**
 * The player tokens (`$N`, `$C`, `$R`, `$G`) `text` has fewer of than a line it replaces, on the
 * sides that line's readers take. The client fills each in for its own reader, so a text without
 * them would greet every player as that one. The stored line can be the wrong one, with a token
 * where the game prints a name of its own, and only a moderator can tell.
 */
export function droppedTokens(replaced: readonly ReadLine[], text: string, lang: Lang, game: Game): string[] {
  const after = playerTokenCounts(text, lang, game);
  const dropped = new Set<string>();
  for (const line of replaced) {
    const before = playerTokenCounts(line.text, lang, game);
    const sides = line.playerGender ? [line.playerGender] : (["m", "f"] as const);
    for (const token of ["N", "C", "R"] as const) {
      if (sides.some((side) => after[side][token] < before[side][token])) dropped.add(`$${token}`);
    }
    // A side line's branch is only ever read one way, so losing it there loses nothing.
    if (!line.playerGender && after.G < before.G) dropped.add("$G");
  }
  // Both sides replaced by one text: their difference is the branch it would lose.
  const [male, female] = (["m", "f"] as const).map((side) => replaced.find((line) => line.playerGender === side)?.text);
  if (male !== undefined && female !== undefined && !branchesOnPlayerGender(text)
      && (male !== female || branchesOnPlayerGender(male))) {
    dropped.add("$G");
  }
  return [...dropped];
}
