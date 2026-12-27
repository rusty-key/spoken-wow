import { contributionIn, contributionItems, unknownContribution } from "@/lib/text-api/contributions";
import { withToken } from "@/lib/text-api/guard";
import { idOf } from "@/lib/text-api/triage";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withToken(request, { also: "text", noQuery: true }, async ({ lang }) => {
    const { id: raw } = await params;
    const id = idOf(raw);
    const row = id === null ? null : await contributionIn(lang, id);
    if (!row) return unknownContribution(raw);
    const [contribution] = await contributionItems(lang, [row]);
    return Response.json({ lang, contribution });
  });
}
