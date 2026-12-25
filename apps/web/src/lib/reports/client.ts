/**
 * Changing a report's status from the browser.
 *
 * One request per report: each row keeps its own resolvedAt and resolvedBy, and a report that
 * fails to resolve stays open rather than taking the rest of its line down with it. Each names
 * the page's team, which decides the team and game a site owner acts in.
 */
import { withLang, type Place } from "@/lib/lang";
import type { ContributionStatus } from "@/lib/contributions/contributions";

import type { CorrectionAccept, ReportContribution } from "./contribute";
import type { Queue, Report, Status } from "./reports";

/** The report as it now stands, or null when the change did not go through. */
async function changeReport(place: Place, path: string, change: Record<string, unknown>): Promise<Report | null> {
  const response = await fetch(withLang(place, path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(change),
  }).catch(() => null);
  if (!response?.ok) return null;
  const body = (await response.json().catch(() => null)) as { report?: Report } | null;
  return body?.report ?? null;
}

export const resolveReport = (place: Place, id: number, status: Status) => changeReport(place, "/api/reports/resolve", { id, status });

export const passReport = (place: Place, id: number, to: Queue) => changeReport(place, "/api/reports/pass", { id, to });

/** What the corpus makes of a report's text (lib/reports/contribute.ts), or why it has none. */
export async function reportContribution(place: Place, id: number): Promise<ReportContribution | { error: string }> {
  const response = await fetch(withLang(place, `/api/reports/contribute?id=${id}`)).catch(() => null);
  const body = (await response?.json().catch(() => null)) as (ReportContribution & { error?: string }) | null;
  if (response?.ok && body) return body;
  return { error: body?.error ?? "Could not read what the corpus has for this text." };
}

/**
 * The report answered Fixed by its text accepted as a contribution, or why it was not, with the
 * player tokens the line would lose where that alone refused it.
 */
export async function contributeReport(
  place: Place,
  id: number,
  accept: CorrectionAccept = {},
): Promise<
  { report: Report; contribution: { id: number; status: ContributionStatus } } | { error: string; dropped: string[] }
> {
  const response = await fetch(withLang(place, "/api/reports/contribute"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, ...("as" in accept ? accept : { ...accept.pick, drops: accept.drops }) }),
  }).catch(() => null);
  const body = (await response?.json().catch(() => null)) as
    | { report?: Report; contribution?: { id: number; status: ContributionStatus }; error?: string; dropped?: unknown }
    | null;
  if (response?.ok && body?.report && body.contribution) return { report: body.report, contribution: body.contribution };
  const dropped = Array.isArray(body?.dropped) ? body.dropped.filter((token) => typeof token === "string") : [];
  return { error: body?.error ?? "That didn't go through -- try again.", dropped };
}
