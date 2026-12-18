/**
 * `?line=<lineId>`: every take of a sample line, newest first, for picking which one a version is
 * compared with. Behind `configure` rather than /api/takes' `regenerate`, which a designer may not hold.
 */
import { audioRelPath } from "@/lib/audio";
import { listTakes } from "@/lib/takes/store";
import { requireDesigner } from "@/lib/voice-design/access";
import { corpusLine } from "@/lib/voice-design/sources";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const lineId = new URL(request.url).searchParams.get("line");
  // Through the corpus, so only a file some line owns is ever named.
  const line = lineId ? await corpusLine(lang, lineId) : null;
  if (!line) return Response.json({ error: "unknown line" }, { status: 404 });
  // Only what the menu shows: costs and archive names stay behind /api/takes' `regenerate`.
  const takes = await listTakes("quests", audioRelPath(line), lang);
  return Response.json({ takes: takes.map(({ version, isCurrent, createdAt, createdByName }) => ({ version, isCurrent, createdAt, createdByName })) });
}
