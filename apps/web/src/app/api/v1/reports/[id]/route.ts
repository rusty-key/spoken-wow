import { queuesOf } from "@/lib/reports/reports";
import { withToken } from "@/lib/text-api/guard";
import { noQueue, reportIn, reportItem, reportText, unknownReport } from "@/lib/text-api/reports";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withToken(request, { noQuery: true }, async ({ lang }, viewer) => {
    if (queuesOf(viewer, lang).length === 0) return noQueue(lang);
    const { id: raw } = await params;
    const report = await reportIn(lang, viewer, raw);
    if (!report) return unknownReport(raw);
    return Response.json({ lang, report: reportItem(report), text: await reportText(lang, report) });
  });
}
