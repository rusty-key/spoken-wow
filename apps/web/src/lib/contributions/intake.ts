/**
 * What both contribution routes do once an envelope has passed its checks: store it, and work
 * out who is speaking. Shared so that "a batch is checked and stored exactly as a single one
 * is" stays true by construction rather than by two copies kept in step.
 *
 * Server-side only: it writes.
 */
import { lineStates, type LineState } from "@/lib/contributions/known";
import { recordReaders } from "@/lib/contributions/readers";
import { createContribution } from "@/lib/contributions/store";
import type { Submission } from "@/lib/contributions/contributions";
import type { Game } from "@/lib/game";
import { isLang, type Lang } from "@/lib/lang";
import { recordNpcClients } from "@/lib/npc/clients";
import { type Observed, observedFrom, resolveNpc } from "@/lib/npc/resolve";
import { recordLineClients } from "@/lib/quests/record-line-clients";

/**
 * One allowance for both routes, counted in the same hits table: a batch is one deliberate
 * act, and a separate allowance would be a second way round the first. Deliberately not
 * configurable, as the reports limit is not: a knob nobody turns is set wrong.
 */
export const CONTRIBUTIONS_PER_HOUR = 10;
export const CONTRIBUTION_WINDOW_MS = 60 * 60 * 1000;

export type Identity = {
  body: string | null;
  name: string | null;
  email: string | null;
  userId: string | null;
  ip: string | null;
};

export function stringOrNull(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/**
 * What the corpus holds for each submission (known.ts), in the order given, with the reader's
 * gender recorded on each line a copy says the same as (readers.ts), and the client each line
 * (quests/record-line-clients.ts) and its NPC (npc/clients.ts) came from. The addon gathers every line
 * a player sees, so most of a gathered file is known: dropped rather than stored, and a row for
 * each would bury the lines that are missing.
 */
export async function intakeStates(game: Game, submissions: readonly Submission[]): Promise<LineState[]> {
  const states = await lineStates(game, submissions);
  try {
    await recordReaders(game, submissions, states);
  } catch (error) {
    // What the player sent is what matters; a confirmation is only evidence for later.
    console.error("recording the readers of known lines failed", error);
  }
  try {
    await recordLineClients(game, submissions, states);
  } catch (error) {
    console.error("recording the clients of sent lines failed", error);
  }
  try {
    await recordNpcClients(game, submissions.map((submission) => ({ ...submission.meta, build: submission.build })));
  } catch (error) {
    console.error("recording the clients of seen NPCs failed", error);
  }
  return states;
}


export async function storeSubmission(game: Game, submission: Submission, identity: Identity): Promise<void> {
  await createContribution(game, { ...submission, ...identity });
  await resolveSpeakers(game, speakersOf([submission]));
}

/** Each NPC once: a gathered file holds every stage and gossip line of each NPC it met. */
export function speakersOf(submissions: readonly Submission[]) {
  const speakers = new Map<string, { observed: Observed; lang: Lang | null }>();
  for (const submission of submissions) {
    // submissionFrom moves build out of meta, and observedFrom reads it from there.
    const observed = observedFrom({ ...submission.meta, build: submission.build });
    const key = JSON.stringify(observed);
    if (!speakers.has(key)) speakers.set(key, { observed, lang: isLang(submission.locale) ? submission.locale : null });
  }
  return [...speakers.values()];
}

export async function resolveSpeakers(game: Game, speakers: ReturnType<typeof speakersOf>): Promise<void> {
  for (const { observed, lang } of speakers) {
    try {
      await resolveNpc(game, observed, lang);
    } catch (error) {
      // The text is what is worth keeping, and an unresolved NPC is a row a moderator can fix.
      console.error("contribution stored but npc resolution failed", error);
    }
  }
}
