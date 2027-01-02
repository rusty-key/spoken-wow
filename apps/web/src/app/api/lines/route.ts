/**
 * A global admin's alone, in any language, AI or not: a team's grants cover editing its words, not
 * erasing them. The answer's `undoId` undoes it, through undo/route.ts.
 */
import { requireAdminSession } from "@/lib/generation/authz";
import { langParam } from "@/lib/lang-server";
import { deleteLine } from "@/lib/lines/delete";
import { isLineSource } from "@/lib/sections";

export const dynamic = "force-dynamic";

export async function DELETE(request: Request) {
  const { lang, denied: badLang } = await langParam(request);
  if (badLang) return badLang;
  const { session, denied } = await requireAdminSession();
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  const source = params.get("source");
  const lineId = params.get("lineId");
  if (!isLineSource(source)) return Response.json({ error: "unknown source" }, { status: 400 });
  if (!lineId) return Response.json({ error: "unknown line" }, { status: 404 });

  const deleted = await deleteLine({ source, lineId, lang, by: session.user.id });
  if (!deleted) return Response.json({ error: "unknown line" }, { status: 404 });
  return Response.json(deleted);
}
