/**
 * Which game clients players have sent each quest and greeting from (migration 0180). Recorded at
 * intake for every line, because most of what arrives is a line the corpus has, which is dropped,
 * and a copy of a waiting contribution only raises its count.
 */
import { clientOf } from "@/lib/contributions/client";
import type { Submission } from "@/lib/contributions/contributions";
import { questIdOf, type LineState } from "@/lib/contributions/known";
import { momentOf } from "@/lib/contributions/naming";
import { db } from "@/lib/db";
import { DEFAULT_GAME, type Game } from "@/lib/game";

/** Intake is public, and a made-up version would be a row for good. */
const VERSION = /^\d(\.\d{1,3}){2}$/;

/**
 * What line_client files a submission under: its quest, or the greeting the corpus knows it as.
 * Null for a greeting the corpus lacks, whose id is not known until it is accepted.
 */
function subjectOf(submission: Submission, state: LineState | undefined): string | null {
  if (submission.source !== "quests") return null;
  const questId = questIdOf(submission);
  if (questId !== null) return `q:${questId}`;
  // Its player-gender forms are one greeting, and a reader only ever sees one of them.
  return state?.kind === "known" ? momentOf(state.lineId) : null;
}

/** Records the client each submission came from; `states` is lineStates' answer for each. */
export async function recordLineClients(
  game: Game,
  submissions: readonly Submission[],
  states: readonly LineState[],
): Promise<void> {
  // Retail is one client, with nothing to tell apart.
  if (game !== DEFAULT_GAME) return;
  const seen = new Map<string, { subject: string; version: string }>();
  for (const [index, submission] of submissions.entries()) {
    const subject = subjectOf(submission, states[index]);
    const { version } = clientOf(submission.build);
    if (subject && version && VERSION.test(version)) seen.set(`${subject}|${version}`, { subject, version });
  }
  if (seen.size === 0) return;
  // Sorted because two players' files hold the same quests in different orders, and would deadlock.
  const rows = [...seen].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row);
  await db().query(
    `insert into "line_client" as c ("subject", "version")
     select * from unnest($1::text[], $2::text[])
     on conflict ("subject", "version") do update set "seeded" = false where c."seeded"`,
    [rows.map((row) => row.subject), rows.map((row) => row.version)],
  );
}
