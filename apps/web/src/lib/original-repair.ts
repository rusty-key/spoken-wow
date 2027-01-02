/**
 * Moving the directions an original holds into overrides: what a line's new original, its teams'
 * overrides and its recordings' saved words become. Plans only; nothing here writes.
 */
import { spokenHash } from "@/lib/generation/spoken-hash";
import { directions } from "../../../../pipelines/lib/original-text.mjs";
import { withoutDirections } from "@/lib/original-text";
import { playerGenderSides } from "@/lib/player-words";

export type TeamOnLine = {
  team: string;
  override: { text: string; originalHash: string | null } | null;
};

export type OverrideStep = {
  team: string;
  /** "write" a new override, "mark" the one there as seen, or "leave" it. */
  step: "write" | "mark" | "leave";
  text: string;
  originalHash: string | null;
};

/**
 * @param text the original as it is, which every team with no override speaks
 * @param teams those to keep speaking it: who voiced the line, who has an override on it, and the
 *   language's other teams that voice with cues, or a line nobody voiced yet would lose them
 */
export function planMove(
  text: string,
  playerGender: "m" | "f" | null,
  game: readonly string[],
  teams: readonly TeamOnLine[],
): { words: string; overrides: OverrideStep[] } {
  const words = withoutDirections(text, game);
  const originalHash = spokenHash(words);
  // An override says one file, so it holds its reader's side of a `$g`, which is what is sent now.
  const sides = playerGenderSides(text);
  const spoken = (playerGender === "f" ? sides[1] : sides[0]) ?? text;
  return {
    words,
    overrides: teams.map(({ team, override }) => {
      if (!override) return { team, step: "write", text: spoken, originalHash };
      // One already flagged, or from before the hash, keeps its state: only this move is no change.
      if (override.originalHash !== spokenHash(text)) return { team, step: "leave", ...override };
      return { team, step: "mark", text: override.text, originalHash };
    }),
  };
}

/**
 * A recording's saved words without their directions, and the times of the words that stay. Both or
 * neither: the captions drop every time when the counts differ. Times that do not fit the words
 * already stay as they are, unused.
 */
export function repairShown(
  text: string,
  times: readonly number[] | null,
  game: readonly string[],
): { text: string; times: number[] | null } {
  const cues = directions(text, game as string[]);
  if (cues.length === 0) return { text, times: times && [...times] };
  const shown = withoutDirections(text, game);
  const before = [...text.matchAll(/\S+/g)];
  if (!times || times.length !== before.length) return { text: shown, times: null };

  // Only spaces change besides the cues, so the letters left are the new words' letters in order.
  const wordOfLetter: number[] = [];
  before.forEach((word, index) => {
    for (let at = word.index; at < word.index + word[0].length; at++) {
      if (!cues.some((cue) => at >= cue.start && at < cue.end)) wordOfLetter.push(index);
    }
  });
  let letters = 0;
  const kept = (shown.match(/\S+/g) ?? []).map((word) => {
    letters += word.length;
    // The last letter's word: an opening quote parted from its word by a cue has the cue's time.
    return times[wordOfLetter[letters - 1]];
  });
  return { text: shown, times: kept };
}
