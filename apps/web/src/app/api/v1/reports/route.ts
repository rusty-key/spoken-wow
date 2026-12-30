import { isCategory, isStatus, queuesOf, type Category, type Status } from "@/lib/reports/reports";
import { reportPage } from "@/lib/reports/store";
import { isLineSource, type LineSource } from "@/lib/sections";
import { withToken } from "@/lib/text-api/guard";
import { noQueue, reportItem } from "@/lib/text-api/reports";
import { cut, parsePage } from "@/lib/text-api/triage";
import { hasNul } from "@/lib/text-api/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withToken(request, {}, async ({ lang }, viewer) => {
    const queues = queuesOf(viewer, lang);
    if (queues.length === 0) return noQueue(lang);
    const page = parsePage(request, {
      status: { test: isStatus },
      section: { test: isLineSource },
      category: { test: isCategory },
      lineId: { test: (value) => value !== "" && !hasNul(value) },
    });
    if (page instanceof Response) return page;
    const { filter, after, limit } = page;
    const found = await reportPage(
      lang,
      queues,
      {
        status: filter.status as Status | undefined,
        source: filter.section as LineSource | undefined,
        category: filter.category as Category | undefined,
        lineId: filter.lineId,
      },
      after,
      limit + 1,
    );
    const { rows, nextCursor } = cut(found, limit);
    return Response.json({ lang, queues, items: rows.map(reportItem), nextCursor });
  });
}
