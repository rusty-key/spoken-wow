/** pipelines/lib/original-text.mjs, typed. Every save of an original goes through assertOriginal. CLIENT-SAFE. */
import * as rule from "../../../../pipelines/lib/original-text.mjs";
import type { Game } from "./game";
import type { Lang } from "./lang";

type Faults = { directions: string[]; tokens: string[] };

export const voiceMarker = rule.voiceMarker as (slot: string) => string;

export const originalFaults = rule.originalFaults as (
  text: string,
  lang: Lang,
  options?: { game?: readonly string[]; of?: Game; sent?: boolean },
) => Faults | null;

/** An original refused for what it holds. The message is the editor's to read. */
export class OriginalTextError extends Error {}

const SHOWN = 3;

function quoted(found: readonly string[]): string {
  const different = [...new Set(found)];
  const more = different.length - SHOWN;
  return different.slice(0, SHOWN).join(" ") + (more > 0 ? ` and ${more} more` : "");
}

export function refusalOf({ directions, tokens }: Faults): string {
  const reasons: string[] = [];
  if (directions.length > 0) {
    reasons.push(
      `${quoted(directions)} tells the voice how to speak, and players read this text as it is written. ` +
        `Save the words alone here and put the direction in the line's override, which is spoken and never shown ` +
        `("layer": "override" in the Text API). Without the regenerate grant, ask the audio team to add it.`,
    );
  }
  if (tokens.length > 0) {
    reasons.push(
      `${quoted(tokens)} is not a token the game can fill in, so players would read it raw. ` +
        `Write $N, $C or $R for the player's name, class or race, and $gmale:female; for their gender.`,
    );
  }
  return reasons.join(" ");
}

/**
 * @param options.game what the game itself says on this line, whose own brackets and tokens stay
 * @param options.sent the text is what a player's client showed, so its tokens are the game's
 */
export function assertOriginal(
  text: string,
  lang: Lang,
  { game, of, sent = false }: { game: readonly string[]; of?: Game; sent?: boolean },
): void {
  const faults = originalFaults(text, lang, { game, of, sent });
  if (faults) throw new OriginalTextError(refusalOf(faults));
}
