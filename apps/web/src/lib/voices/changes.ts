/**
 * When a slot last got a new voice its old takes should give way to. A language admin can make
 * the change silently, leaving the old takes current.
 */
import type { Lang } from "@/lib/lang";
import { queryAs, readAs } from "@/lib/teams/store";

export type VoiceChange = { voiceId: string; changedAt: Date };

export async function recordVoiceChange(input: { lang: Lang; slot: string; voiceId: string; userId: string | null }): Promise<void> {
  await queryAs(
    input.lang,
    `insert into "voice_change" ("lang", "slot", "voiceId", "changedBy") values ($1, $2, $3, $4)
     on conflict ("teamId", "lang", "slot") do update
       set "voiceId" = excluded."voiceId", "changedAt" = now(), "changedBy" = excluded."changedBy"`,
    [input.lang, input.slot, input.voiceId, input.userId],
  );
}

export async function voiceChanges(lang: Lang): Promise<Map<string, VoiceChange>> {
  const rows = await readAs<VoiceChange & { slot: string }>(
    lang,
    `select "slot", "voiceId", "changedAt" from "voice_change" where "lang" = $1`,
    [lang],
  );
  return new Map(rows.map((row) => [row.slot, { voiceId: row.voiceId, changedAt: row.changedAt }]));
}

/**
 * Whether an ElevenLabs take predates its slot's voice change. A take in the new voice stays
 * current, so going back to an earlier voice brings its takes back. A take's narrator voice id is
 * not kept, so a narrator change outdates every earlier take it read a direction in.
 */
export function voicedBeforeChange(
  take: { voice: string | null; narratorVoice: string | null; voiceId: string | null; createdAt: Date },
  changes: ReadonlyMap<string, VoiceChange>,
): boolean {
  const own = take.voice ? changes.get(take.voice) : undefined;
  if (own && take.createdAt < own.changedAt && take.voiceId !== own.voiceId) return true;
  const narrator = take.narratorVoice ? changes.get(take.narratorVoice) : undefined;
  return narrator !== undefined && take.createdAt < narrator.changedAt;
}
