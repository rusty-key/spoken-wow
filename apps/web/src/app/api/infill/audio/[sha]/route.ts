/** An infilled clip's audio. Only bytes a clip names are served: its folder holds voice designs too. */
import { servePrivate } from "@/lib/blobs/serve";
import { requireInfill } from "@/lib/infill/guard";
import { isInfillAudio } from "@/lib/infill/store";
import { designClip } from "@/lib/voice-design/audio";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ sha: string }> }) {
  const { sha } = await context.params;
  const { lang, denied } = await requireInfill(request);
  if (denied) return denied;
  if (!/^[0-9a-f]{64}$/.test(sha) || !(await isInfillAudio(sha))) return new Response("no such clip", { status: 404 });
  return servePrivate(request, designClip(sha, lang), {
    cacheControl: "max-age=31536000, immutable",
    contentType: "audio/mpeg",
    etag: `"${sha}"`,
    missing: "no such clip",
  });
}
