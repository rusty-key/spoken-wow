/**
 * A slot's own model and voice settings for its sample lines. Without one, each voicer's own
 * settings for the language apply, as a regeneration would use them.
 */
import "server-only";

import type { Lang } from "@/lib/lang";
import { PreferenceError, validateElevenLabs, type ElevenLabsSettings } from "@/lib/generation/preference";
import { asTeamOf, readAs } from "@/lib/teams/store";

import { DesignError } from "./access";

export type SampleSettings = Pick<ElevenLabsSettings, "modelId" | "voiceSettings">;

/** Checked as /voices checks the voicer's own, so the two can never disagree on what is valid. */
export function parseSampleSettings(input: unknown): SampleSettings {
  const raw = (input ?? {}) as Record<string, unknown>;
  try {
    const { modelId, voiceSettings } = validateElevenLabs({ modelId: raw.modelId, voiceSettings: raw.voiceSettings, seedStrategy: "none" });
    return { modelId, voiceSettings };
  } catch (error) {
    if (error instanceof PreferenceError) throw new DesignError(error.message, 400);
    throw error;
  }
}

export async function listSampleSettings(lang: Lang): Promise<Record<string, SampleSettings>> {
  const rows = await readAs<SampleSettings & { slot: string }>(
    lang,
    `select "slot", "modelId", "voiceSettings" from "voice_design_setting" where "lang" = $1`,
    [lang],
  );
  return Object.fromEntries(rows.map(({ slot, ...settings }) => [slot, settings]));
}

export async function readSampleSettings(lang: Lang, slot: string): Promise<SampleSettings | null> {
  const rows = await readAs<SampleSettings>(
    lang,
    `select "modelId", "voiceSettings" from "voice_design_setting" where "lang" = $1 and "slot" = $2`,
    [lang, slot],
  );
  return rows[0] ?? null;
}

export async function writeSampleSettings(lang: Lang, slot: string, settings: SampleSettings, userId: string): Promise<void> {
  await asTeamOf(lang, (client) =>
    client.query(
      `insert into "voice_design_setting" ("lang", "slot", "modelId", "voiceSettings", "updatedBy")
       values ($1, $2, $3, $4, $5)
       on conflict ("teamId", "lang", "slot") do update set
         "modelId" = excluded."modelId", "voiceSettings" = excluded."voiceSettings",
         "updatedBy" = excluded."updatedBy", "updatedAt" = now()`,
      [lang, slot, settings.modelId, JSON.stringify(settings.voiceSettings), userId],
    ),
  );
}

export async function clearSampleSettings(lang: Lang, slot: string): Promise<void> {
  await asTeamOf(lang, (client) => client.query(`delete from "voice_design_setting" where "lang" = $1 and "slot" = $2`, [lang, slot]));
}

export const withOverride = (own: ElevenLabsSettings, override: SampleSettings | null): ElevenLabsSettings =>
  override ? { ...own, modelId: override.modelId, voiceSettings: override.voiceSettings } : own;
