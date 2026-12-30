/**
 * A report's text as a contribution: what the reporter's addon sent with the report (its
 * context), handled as the same text sent from /contribute would be.
 *
 * The context is the contribute envelope with its checksum and fences dropped, and goes through
 * the contribute route's own submission, which writes it back out, and the contributions page's
 * own accepts. Which accept is the corpus's answer, as it is for a stored
 * row (known.ts): a moment or greeting the corpus lacks is a contribution, accepted as the
 * contributions tab accepts one (accept.ts); a moment it has with other text is a correction,
 * accepted as the corrections tab does (correction.ts) -- as a fix of one of the moment's
 * wordings, or beside them as another; text it already has is neither, and intake would have
 * dropped it.
 *
 * A quest moment is compared on what its wordings speak, not on the printed text a stored row is
 * compared on: a report is about what was heard, and a line whose printed text is the game's can
 * still speak an old rewrite (an override) or an extract with its narration dropped. So text the
 * printed line already has is still a correction when the line speaks otherwise.
 *
 * Nothing is stored until an accept is pressed. The contribution then keeps the reporter's
 * identity and complaint, and the report is answered Fixed once its text is written. A refused
 * accept leaves the contribution stored and new, on the contributions page, where whatever
 * refused it -- a speaker to pick, a side for each player gender -- is answered.
 */
import "server-only";

import { resolveContribution } from "@/lib/contributions/accept";
import { readable } from "@/lib/contributions/compare";
import type { ContributionStatus, Submission } from "@/lib/contributions/contributions";
import { acceptAsWording, acceptCorrection, type WordingPick } from "@/lib/contributions/correction";
import { isEnvelopeSource } from "@/lib/contributions/envelope";
import { storeSubmission } from "@/lib/contributions/intake";
import { lineStates, stateOfMoment, type LineState } from "@/lib/contributions/known";
import { wordingsOfMomentSql } from "@/lib/contributions/naming";
import { dedupFor, readerGenderOf } from "@/lib/contributions/readers";
import { contributionByDedup, type Contribution } from "@/lib/contributions/store";
import { submissionFrom } from "@/lib/contributions/submission";
import { query } from "@/lib/db";
import type { Game } from "@/lib/game";
import type { Lang } from "@/lib/lang";
import { tableOf } from "@/lib/tables";
import { gameOf } from "@/lib/teams/store";

import type { Report } from "./reports";
import { setStatus } from "./store";

/** Which tab the text would be on, as known.ts's LineState names it. */
export type ReportContribution = {
  /** The language the text is written into: the reporter's client's, which may not be the report's. */
  locale: string;
  text: string;
  state:
    | { kind: "missing" }
    | { kind: "known" }
    /**
     * Each wording's `before` is what it speaks now, or a book page's text, its `$B` breaks made
     * line breaks. `closest` indexes the one nearest the report's text.
     */
    | { kind: "changed"; wordings: { lineId: string; variant: number; before: string }[]; closest: number };
  /** The contribution this text is already stored as, from this report or sent on its own. */
  stored: { id: number; status: ContributionStatus } | null;
};

/**
 * How a correction is accepted: as a fix of a wording (the closest, unless one is picked), or as
 * another wording. `drops` are the player tokens a refusal named and the moderator says the line
 * has wrongly, as on the corrections tab.
 */
export type CorrectionAccept = { as: "wording" } | { pick?: WordingPick; drops?: string[] };

export type ContributeOutcome =
  | { ok: true; report: Report; contribution: Contribution }
  | { ok: false; reason: "not-found" }
  /** `dropped`: the player tokens the line would lose, where that alone refused it. */
  | { ok: false; reason: "refused"; message: string; dropped?: string[] };

/** The submission a report's context makes, or why it makes none. */
export function reportSubmission(report: Report): Submission | string {
  const { context } = report;
  const { source } = report;
  if (source === "places" || !isEnvelopeSource(source) || !context?.text?.trim()) {
    return "This report carries no text from the game.";
  }
  const envelope = { source, fields: context.fields, text: context.text };
  return (
    submissionFrom(envelope, report.body) ??
    "The addon did not say which line this text is."
  );
}

/** What the report's text is to the corpus, and whether it is stored yet. */
export async function reportContribution(game: Game, submission: Submission): Promise<ReportContribution> {
  const state = await reportState(game, submission);
  const stored = await contributionByDedup(game, dedupFor(submission, state));
  return {
    locale: submission.locale,
    text: submission.text ?? "",
    state:
      state.kind === "changed"
        ? {
            kind: "changed",
            wordings: state.wordings.map(({ lineId, variant, text }) => ({ lineId, variant, before: readable(text) })),
            closest: state.closest,
          }
        : state,
    stored,
  };
}

/**
 * Store the report's text and accept it as the corpus's answer says: a correction where the
 * moment has other text, the contributions tab's accept where the corpus lacks it.
 */
export async function contributeReport(
  report: Report,
  // The report's own, from reportPlace: the submission's locale may be another.
  lang: Lang,
  submission: Submission,
  userId: string,
  accept: CorrectionAccept = {},
): Promise<ContributeOutcome> {
  const game = await gameOf(lang);
  const state = await reportState(game, submission);
  if (state.kind === "known") {
    return { ok: false, reason: "refused", message: "The line already speaks this text, so it is not a contribution." };
  }

  const dedup = dedupFor(submission, state);
  // A refused accept already stored it, and storing again would count the player twice.
  if (!(await contributionByDedup(game, dedup))) {
    await storeSubmission(game, { ...submission, dedup }, {
      body: report.body,
      name: report.name,
      email: report.email,
      userId: report.userId,
      ip: null,
    });
  }
  const stored = await contributionByDedup(game, dedup);
  if (!stored) return { ok: false, reason: "not-found" };

  const outcome =
    state.kind === "missing"
      ? await resolveContribution(game, stored.id, "accepted", userId)
      : "as" in accept
        ? await acceptAsWording(game, stored.id, userId)
        : await acceptCorrection(game, stored.id, userId, accept.pick, state, undefined, accept.drops);
  if (!outcome.ok) {
    if (outcome.reason === "not-found") return outcome;
    return {
      ok: false,
      reason: "refused",
      message: `${outcome.message} It is stored as contribution #${stored.id}, waiting on the contributions page.`,
      ...("dropped" in outcome && outcome.dropped ? { dropped: outcome.dropped } : {}),
    };
  }

  const fixed = await setStatus(report.id, "fixed", userId, lang);
  if (!fixed) return { ok: false, reason: "not-found" };
  return { ok: true, report: fixed, contribution: outcome.contribution };
}

/**
 * The report's text against the corpus: known.ts's answer, except that a quest moment's wordings
 * are compared on their text rather than what they print. Never on a team's override: a correction
 * changes the original, which the override sits above.
 */
async function reportState(game: Game, submission: Submission): Promise<LineState> {
  const [state] = await lineStates(game, [submission]);
  const { quest, event } = submission.meta;
  if (state.kind === "missing" || submission.source !== "quests" || !quest || !event || !submission.text) return state;

  const rows = await query<{ lineId: string; variant: number; text: string }>(
    `select "lineId", "variant", "text"
       from ${tableOf(game, "quest_line")}
      where "lang" = $2 and "isCurrent" and ${wordingsOfMomentSql(`"questId"`, `"source"`, "$1")}
      order by "lineId" ~ ':w[0-9]+(:[mf])?$', "lineId", "variant"`,
    [`q:${quest}:${event}`, submission.locale],
  );
  return rows.length === 0 ? state : stateOfMoment(rows, submission.text, submission.locale, readerGenderOf(submission.meta));
}
