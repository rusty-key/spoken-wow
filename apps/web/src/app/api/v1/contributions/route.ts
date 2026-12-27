import { isStatus, type ContributionStatus } from "@/lib/contributions/contributions";
import { isSection, type Section } from "@/lib/contributions/query";
import { contributionPage } from "@/lib/contributions/store";
import { gameOf } from "@/lib/teams/store";
import { contributionItems } from "@/lib/text-api/contributions";
import { withToken } from "@/lib/text-api/guard";
import { cut, parsePage } from "@/lib/text-api/triage";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withToken(request, { also: "text" }, async ({ lang }) => {
    const page = parsePage(request, { status: { test: isStatus }, section: { test: isSection } });
    if (page instanceof Response) return page;
    const { filter, after, limit } = page;
    const found = await contributionPage(await gameOf(lang), lang, {
      status: (filter.status as ContributionStatus | undefined) ?? null,
      source: (filter.section as Section | undefined) ?? null,
      after,
      limit: limit + 1,
    });
    const { rows, nextCursor } = cut(found, limit);
    return Response.json({ lang, items: await contributionItems(lang, rows), nextCursor });
  });
}
