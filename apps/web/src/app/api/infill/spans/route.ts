/** Where a line's `?file=` says the words to replace. Spends nothing. */
import { requireInfill } from "@/lib/infill/guard";
import { InfillError, suggestSpans } from "@/lib/infill/make";
import { infillTake } from "@/lib/infill/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { denied } = await requireInfill(request);
  if (denied) return denied;
  const file = new URL(request.url).searchParams.get("file") ?? "";
  const take = await infillTake(file);
  if (!take) return Response.json({ error: "No voiced line with $r or $c has this file." }, { status: 404 });
  try {
    return Response.json(await suggestSpans(file, take));
  } catch (error) {
    if (error instanceof InfillError) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
