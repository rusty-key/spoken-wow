import { contributionIn, contributionItems, unknownContribution } from "@/lib/text-api/contributions";
import { withToken } from "@/lib/text-api/guard";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withToken(request, { also: "text", noQuery: true }, async ({ lang }) => {
    const { id: raw } = await params;
    const row = await contributionIn(lang, raw);
    if (!row) return unknownContribution(raw);
    const [contribution] = await contributionItems(lang, [row]);
    return Response.json({ lang, contribution });
  });
}
