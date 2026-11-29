/**
 * Slots voiced by a voice chosen by its id rather than found by its name. A pointer is its
 * setter's own: it voices their lines only, as the same id can sit in several accounts (premade
 * and library voices do).
 */
import { ALL_TEAMS, queryIn } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { asTeamOf, readAs } from "@/lib/teams/store";

/** One member's pointers in `lang`, by slot. */
export async function pointersOf(lang: Lang, userId: string): Promise<Map<string, string>> {
  const rows = await readAs<{ slot: string; voiceId: string }>(
    lang,
    `select "slot", "voiceId" from "voice_pointer" where "lang" = $1 and "userId" = $2`,
    [lang, userId],
  );
  return new Map(rows.map((row) => [row.slot, row.voiceId]));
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

export async function clearPointer(input: { lang: Lang; slot: string; userId: string }): Promise<void> {
  await asTeamOf(input.lang, (client) =>
    client.query(`delete from "voice_pointer" where "lang" = $1 and "slot" = $2 and "userId" = $3`, [input.lang, input.slot, input.userId]),
  );
}

/**
 * A slot the member points at the voice, in any language or team, as "lang slot": deleting the
 * voice would silence it, wherever it was picked.
 */
export async function pointedSlot(voiceId: string, userId: string): Promise<string | null> {
  const rows = await queryIn<{ lang: string; slot: string }>(
    ALL_TEAMS,
    `select "lang", "slot" from "voice_pointer" where "voiceId" = $1 and "userId" = $2 limit 1`,
    [voiceId, userId],
  );
  return rows[0] ? `${rows[0].lang} ${rows[0].slot}` : null;
}

/** The slots' voices: a pointer at a voice the account holds wins over the voice named for the slot. */
export function withPointers(named: Map<string, string>, pointers: Map<string, string>, account: ReadonlySet<string>): Map<string, string> {
  const voices = new Map(named);
  for (const [slot, voiceId] of pointers) if (account.has(voiceId)) voices.set(slot, voiceId);
  return voices;
}
