/**
 * Voice effects: each language's post-processing settings string (scripts/lib/voice-effects.mjs)
 * per race, race and gender, or voice slot, applied when its pack's clips are encoded.
 */
import "server-only";

import { recordActivity } from "@/lib/activity/store";
import { queryIn, TEAM_ROWS, type TeamId } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { asTeamOf, readAsActing } from "@/lib/teams/store";

import { EffectsError, formatEffects, parseEffects } from "../../../../../scripts/lib/voice-effects.mjs";
import { effectKeyProblem, type EffectsMap } from "./effects-keys";

export { effectFor, effectKeyProblem, type EffectsMap } from "./effects-keys";

export class EffectsInputError extends Error {}

/** Every key checked and every string in its one spelling; an empty string drops its key. */
export function validateEffects(raw: unknown): EffectsMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new EffectsInputError("effects must be an object of key to settings string");
  const out: EffectsMap = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const problem = effectKeyProblem(key);
    if (problem) throw new EffectsInputError(problem);
    if (typeof value !== "string") throw new EffectsInputError(`${key}: the settings must be a string`);
    let canonical: string;
    try {
      canonical = formatEffects(parseEffects(value));
    } catch (error) {
      if (error instanceof EffectsError) throw new EffectsInputError(`${key}: ${error.message}`);
      throw error;
    }
    if (canonical) out[key] = canonical;
  }
  return out;
}

/** The map of the team a save writes to, so the editor never shows one team and saves another. */
export async function readEffects(lang: Lang): Promise<EffectsMap> {
  const rows = await readAsActing<{ key: string; effects: string }>(lang, `select "key", "effects" from "voice_effect" where "lang" = $1 order by "key"`, [lang]);
  return Object.fromEntries(rows.map((row) => [row.key, row.effects]));
}

/** The map a team's pack in `lang` is encoded with. */
export async function effectsOf(team: TeamId, lang: Lang): Promise<EffectsMap> {
  const rows = await queryIn<{ key: string; effects: string }>(
    team,
    `select "key", "effects" from "voice_effect" where ${TEAM_ROWS} and "lang" = $1`,
    [lang],
  );
  return Object.fromEntries(rows.map((row) => [row.key, row.effects]));
}

/** The whole map at once: removing an entry is as much an edit as adding one, and a merge could not say it. */
export async function writeEffects(lang: Lang, effects: EffectsMap, userId: string): Promise<void> {
  await asTeamOf(lang, async (client) => {
    await client.query(`delete from "voice_effect" where "lang" = $1`, [lang]);
    for (const [key, value] of Object.entries(effects)) {
      await client.query(`insert into "voice_effect" ("lang", "key", "effects", "updatedBy") values ($1, $2, $3, $4)`, [lang, key, value, userId]);
    }
  });
  await recordActivity({ kind: "setting.changed", lang, actorId: userId, detail: { setting: "voiceEffects" } });
}
