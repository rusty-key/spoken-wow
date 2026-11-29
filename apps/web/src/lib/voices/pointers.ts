/**
 * Slots filled by a voice chosen by its id rather than by its name (migration 0145).
 *
 * An id lives in one ElevenLabs account, so a pointer counts only for an account that holds the
 * voice: everyone else's account keeps finding the slot's voice by name.
 */
import type { Lang } from "@/lib/lang";
import { asTeamOf, readAs } from "@/lib/teams/store";

export type VoicePointer = { slot: string; voiceId: string; userId: string; setAt: string };

export async function listPointers(lang: Lang): Promise<VoicePointer[]> {
  return readAs<VoicePointer>(
    lang,
    `select "slot", "voiceId", "userId", "setAt" from "voice_pointer" where "lang" = $1 order by "setAt" desc`,
    [lang],
  );
}

export async function pointVoice(input: { lang: Lang; slot: string; voiceId: string; userId: string }): Promise<void> {
  await asTeamOf(input.lang, (client) =>
    client.query(
      `insert into "voice_pointer" ("lang", "slot", "userId", "voiceId") values ($1, $2, $3, $4)
       on conflict ("teamId", "lang", "slot", "userId") do update set "voiceId" = excluded."voiceId", "setAt" = now()`,
      [input.lang, input.slot, input.userId, input.voiceId],
    ),
  );
}

/** Back to the voice named for the slot, as a clone made since would otherwise sit unused. */
export async function clearPointer(input: { lang: Lang; slot: string; userId: string }): Promise<void> {
  await asTeamOf(input.lang, (client) =>
    client.query(`delete from "voice_pointer" where "lang" = $1 and "slot" = $2 and "userId" = $3`, [input.lang, input.slot, input.userId]),
  );
}

/** The slot a voice is pointed at, if any: deleting that voice would silence the slot. */
export async function pointedSlot(lang: Lang, voiceId: string): Promise<string | null> {
  const rows = await readAs<{ slot: string }>(lang, `select "slot" from "voice_pointer" where "lang" = $1 and "voiceId" = $2 limit 1`, [lang, voiceId]);
  return rows[0]?.slot ?? null;
}

/**
 * The slots' voices for one account: a pointer at a voice the account holds wins over the voice
 * named for the slot. Pointers come newest first, so of two members sharing an account the
 * later choice holds.
 */
export function withPointers(named: Map<string, string>, pointers: readonly VoicePointer[], account: ReadonlySet<string>): Map<string, string> {
  const voices = new Map(named);
  const pointed = new Set<string>();
  for (const pointer of pointers) {
    if (pointed.has(pointer.slot) || !account.has(pointer.voiceId)) continue;
    pointed.add(pointer.slot);
    voices.set(pointer.slot, pointer.voiceId);
  }
  return voices;
}
