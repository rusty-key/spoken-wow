/**
 * Answering one report: a status, or its text accepted into the corpus, which answers it Fixed.
 * Accepting writes original text, so it takes `text` even for a report in the audio queue.
 */
import { can } from "@/lib/permissions";
import { contributeReport, reportContribution } from "@/lib/reports/contribute";
import { isStatus, queuesOf, STATUSES } from "@/lib/reports/reports";
import { setStatus } from "@/lib/reports/store";
import { gameOf } from "@/lib/teams/store";
import { withToken } from "@/lib/text-api/guard";
import { noQueue, reportIn, reportItem, submissionIn, unknownReport } from "@/lib/text-api/reports";
import { invalid } from "@/lib/text-api/respond";
import { acceptOptions, fieldsOf, idOf, mismatch } from "@/lib/text-api/triage";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withToken(request, { need: "write", noQuery: true }, async ({ lang, userId }, viewer) => {
    if (queuesOf(viewer, lang).length === 0) return noQueue(lang);
    const { id: raw } = await params;
    const id = idOf(raw);
    const report = id === null ? null : await reportIn(lang, viewer, id);
    if (id === null || !report) return unknownReport(raw);

    const body = await fieldsOf(request, ["status", "as", "lineId", "variant", "drops"]);
    if (body instanceof Response) return body;
    const options = acceptOptions(body);
    if (options instanceof Response) return options;
    const { as, pick, drops } = options;
    if ((body.status === undefined) === (as === undefined)) {
      return invalid("send a status, or as to accept the report's text, and not both");
    }

    if (as === undefined) {
      if (!isStatus(body.status)) return invalid(`status must be ${STATUSES.join(", ")}`);
      const changed = await setStatus(id, body.status, userId, lang);
      return changed ? Response.json({ lang, report: reportItem(changed) }) : unknownReport(raw);
    }

    if (!can(viewer, "text", lang)) {
      return Response.json({ error: `this token's owner does not hold text in ${lang}` }, { status: 403 });
    }
    const submission = await submissionIn(lang, report);
    if (typeof submission === "string") return Response.json({ error: submission }, { status: 409 });
    const { state, stored } = await reportContribution(await gameOf(lang), submission);
    // Accepting it twice would put its text back over any edit made since.
    if (stored?.status === "accepted") {
      return Response.json({ error: `this text is already accepted, as contribution ${stored.id}`, kind: "changed" }, { status: 409 });
    }
    // contributeReport writes a missing line whatever it is asked for, so "wording" is held to the corpus here.
    const refused =
      as === "wording" && state.kind === "missing"
        ? Response.json({ error: 'the corpus has no line for this yet: send "as": "new"', kind: "not-a-correction" }, { status: 409 })
        : mismatch(as, state.kind === "changed");
    if (refused) return refused;

    const outcome = await contributeReport(report, lang, submission, userId, as === "wording" ? { as } : { pick, drops });
    if (!outcome.ok) {
      if (outcome.reason === "not-found") return unknownReport(raw);
      return Response.json({ error: outcome.message, dropped: outcome.dropped }, { status: 409 });
    }
    return Response.json({
      lang,
      report: reportItem(outcome.report),
      contribution: { id: Number(outcome.contribution.id), status: outcome.contribution.status },
    });
  });
}
