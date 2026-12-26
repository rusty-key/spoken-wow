/** The whole line with one variant in it, as a player hears it. */
import { requireInfill } from "@/lib/infill/guard";
import { infillTake } from "@/lib/infill/store";
import { madeVariant } from "@/lib/infill/variants";
import { inFullLine } from "@/lib/infill/voice";
import { readDesignAudio } from "@/lib/voice-design/audio";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const { lang, denied } = await requireInfill(request);
  if (denied) return denied;
  const missing = () => new Response("no such variant", { status: 404 });
  const variant = /^\d{1,18}$/.test(id) ? await madeVariant(id) : null;
  if (!variant) return missing();
  const [take, master] = await Promise.all([infillTake(variant.file), readDesignAudio(variant.masterSha256, lang)]);
  if (!master || take?.version !== variant.takeVersion) return missing();
  const audio = await inFullLine(take, variant.phrase, master);
  if (!audio) return missing();
  return new Response(new Uint8Array(audio), {
    headers: { "Content-Type": "audio/mpeg", "Content-Length": String(audio.length), "Cache-Control": "private, max-age=86400" },
  });
}
