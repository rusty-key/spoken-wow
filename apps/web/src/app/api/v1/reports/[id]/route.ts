import { queuesOf } from "@/lib/reports/reports";
import { withToken } from "@/lib/text-api/guard";
import { noQueue, reportIn, reportItem, reportText, unknownReport } from "@/lib/text-api/reports";
import { idOf } from "@/lib/text-api/triage";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withToken(request, { noQuery: true }, async ({ lang }, viewer) => {
    if (queuesOf(viewer, lang).length === 0) return noQueue(lang);
    const { id: raw } = await params;
    const id = idOf(raw);
    const report = id === null ? null : await reportIn(lang, viewer, id);
    if (!report) return unknownReport(raw);
    return Response.json({ lang, report: reportItem(report), text: await reportText(lang, report) });
  });
}
