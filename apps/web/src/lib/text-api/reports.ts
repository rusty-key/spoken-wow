import "server-only";

import { keepClassWords } from "@/lib/contributions/class-words";
import type { Submission } from "@/lib/contributions/contributions";
import type { Lang } from "@/lib/lang";
import type { Viewer } from "@/lib/permissions";
import type { HeardVariants } from "@/lib/reports/context";
import { reportContribution, reportSubmission, type ReportContribution } from "@/lib/reports/contribute";
import { queuesOf, type Category, type Queue, type Report, type Status } from "@/lib/reports/reports";
import { reportById, reportPlace } from "@/lib/reports/store";
import type { Source } from "@/lib/sections";
import { gameOf } from "@/lib/teams/store";

import { KINDS, type ContributionKind } from "./contributions";

/** Built field by field: the stored row also holds the reporter's name, email and account. */
export type ReportItem = {
  id: number;
  section: Source;
  lineId: string | null;
  target: string | null;
  category: Category;
  queue: Queue;
  status: Status;
  /** What the player wrote. */
  comment: string;
  /** What the player's addon said it saw: its fields, and the text the game showed. */
  game: { fields: Record<string, string>; text: string | null; heard: HeardVariants | null } | null;
  createdAt: string;
  resolvedAt: string | null;
};

export function reportItem(report: Report): ReportItem {
  const { context } = report;
  return {
    id: Number(report.id),
    section: report.source,
    lineId: report.lineId,
    target: report.target,
    category: report.category,
    queue: report.queue,
    status: report.status,
    comment: report.body,
    game: context && { fields: context.fields, text: context.text, heard: context.heard ?? null },
    createdAt: report.createdAt,
    resolvedAt: report.resolvedAt,
  };
}

/** The report's text against the corpus, as a contribution's is, or why it cannot be accepted here. */
export type ReportText =
  | {
      kind: ContributionKind;
      text: string;
      wordings: { lineId: string; variant: number; text: string }[];
      closest: number | null;
      contribution: ReportContribution["stored"];
    }
  | { kind: "none"; reason: string };

/** The submission a report's text makes in the token's language, or why it makes none. */
export async function submissionIn(lang: Lang, report: Report): Promise<Submission | string> {
  const sent = reportSubmission(report);
  if (typeof sent === "string") return sent;
  // Accepting writes the client's language, which this token may have no say in.
  if (sent.locale !== lang) return `The text is in ${sent.locale}, which this token does not cover.`;
  const [submission] = await keepClassWords(await gameOf(lang), [sent]);
  return submission;
}

export async function reportText(lang: Lang, report: Report): Promise<ReportText> {
  const submission = await submissionIn(lang, report);
  if (typeof submission === "string") return { kind: "none", reason: submission };
  const { text, state, stored } = await reportContribution(await gameOf(lang), submission);
  return {
    kind: KINDS[state.kind],
    text,
    wordings: state.kind === "changed" ? state.wordings.map(({ before, ...line }) => ({ ...line, text: before })) : [],
    closest: state.kind === "changed" ? state.closest : null,
    contribution: stored,
  };
}

export const unknownReport = (id: string) => Response.json({ error: `unknown report ${id}` }, { status: 404 });

export function noQueue(lang: Lang): Response {
  return Response.json({ error: `this token's owner holds neither text nor edit in ${lang}` }, { status: 403 });
}

/** The report, where the token's owner works its queue: any other reads as one that does not exist. */
export async function reportIn(lang: Lang, viewer: Viewer | null, id: number): Promise<Report | null> {
  // reportById cuts by team and game, not by language: a text report of any language passes it.
  if ((await reportPlace(id))?.lang !== lang) return null;
  const report = await reportById(id, lang);
  return report && queuesOf(viewer, lang).includes(report.queue) ? report : null;
}
