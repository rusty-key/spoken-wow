/** A player's offered sample, for whoever may see /voices/design. Never public. */
import { servePrivate } from "@/lib/blobs/serve";
import { designClip } from "@/lib/voice-design/audio";
import { isOfferAudio } from "@/lib/voice-offers/store";
import { requireVoiceViewer } from "@/lib/voices/authz";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ sha: string }> }) {
  const { sha } = await context.params;
  const { lang, denied } = await requireVoiceViewer(request);
  if (denied) return denied;
  if (!/^[0-9a-f]{64}$/.test(sha) || !(await isOfferAudio(lang, sha))) return new Response("no such clip", { status: 404 });
  return servePrivate(request, designClip(sha, lang), {
    cacheControl: "max-age=31536000, immutable",
    contentType: "audio/mpeg",
    etag: `"${sha}"`,
    missing: "no such clip",
  });
}
