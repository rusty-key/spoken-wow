/**
 * The voices somebody always has spoken by fish.audio, in one language, whichever generator they
 * chose there. A pin is its owner's alone (voice_pin, migration 0183): it decides whose
 * fish.audio credits are spent, so one person's must never move another's lines.
 */
import "server-only";

import type { Lang } from "@/lib/lang";
import { queryAs, readAs } from "@/lib/teams/store";

/** Not memoised: it is asked once per line or batch, and the app runs as two processes. */
export async function pinnedVoices(lang: Lang, userId: string): Promise<Set<string>> {
  const rows = await readAs<{ voice: string }>(
    lang,
    `select "voice" from "voice_pin" where "lang" = $1 and "userId" = $2`,
    [lang, userId],
  );
  return new Set(rows.map((row) => row.voice));
}

/** Pin a voice for `userId`, or unpin it. False when there is no reference to pin it to. */
export async function savePin(voice: string, lang: Lang, userId: string, pinned: boolean): Promise<boolean> {
  if (!pinned) {
    await queryAs(lang, `delete from "voice_pin" where "voice" = $1 and "lang" = $2 and "userId" = $3`, [
      voice,
      lang,
      userId,
    ]);
    return true;
  }
  // Updates on conflict, so that a pin already there still counts as a row.
  const { rowCount } = await queryAs(
    lang,
    `insert into "voice_pin" ("teamId", "userId", "lang", "voice")
     select "teamId", $3, "lang", "voice" from "fish_reference" where "voice" = $1 and "lang" = $2
     on conflict ("teamId", "userId", "lang", "voice") do update set "voice" = excluded."voice"`,
    [voice, lang, userId],
  );
  return Boolean(rowCount);
}
