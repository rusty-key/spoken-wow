/** `?line=<lineId>&version=<n>`: one take of a sample line, for a designer comparing a version with it. */
import { audioRelPath } from "@/lib/audio";
import { serveTake } from "@/lib/takes/serve";
import { takePath } from "@/lib/takes/store";
import { requireDesigner } from "@/lib/voice-design/access";
import { corpusLine } from "@/lib/voice-design/sources";
import { isTakeVersion } from "@/lib/voice-design/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const lineId = params.get("line");
  const version = Number(params.get("version"));
  if (!lineId || !isTakeVersion(version)) return new Response("bad take", { status: 400 });
  const line = await corpusLine(lang, lineId);
  if (!line) return new Response("unknown line", { status: 404 });
  return serveTake(request, await takePath("quests", audioRelPath(line), version, lang), { immutable: true, lang });
}
