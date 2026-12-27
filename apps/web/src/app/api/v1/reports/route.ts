import { isCategory, isStatus, queuesOf } from "@/lib/reports/reports";
import { reportPage } from "@/lib/reports/store";
import { isSource } from "@/lib/sections";
import { withToken } from "@/lib/text-api/guard";
import { noQueue, reportItem } from "@/lib/text-api/reports";
import { cut, parsePage } from "@/lib/text-api/triage";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withToken(request, {}, async ({ lang }, viewer) => {
    const queues = queuesOf(viewer, lang);
    if (queues.length === 0) return noQueue(lang);
    const page = parsePage(request, {
      status: isStatus,
      section: isSource,
      category: isCategory,
      lineId: (value) => value !== "",
    });
    if (page instanceof Response) return page;
    const { filter, after, limit } = page;
    const { status, section, category, lineId } = filter;
    const found = await reportPage(
      lang,
      queues,
      {
        status: isStatus(status) ? status : undefined,
        source: isSource(section) ? section : undefined,
        category: isCategory(category) ? category : undefined,
        lineId,
      },
      after,
      limit + 1,
    );
    const { rows, nextCursor } = cut(found, limit);
    return Response.json({ lang, queues, items: rows.map(reportItem), nextCursor });
  });
}
