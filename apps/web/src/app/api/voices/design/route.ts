/** Design a new version of a slot: three Voice Design previews, spent from the caller's ElevenLabs key. */
import { requireApiKey } from "@/lib/generation/authz";
import { viewerOf } from "@/lib/grants/store";
import { heldOpen } from "@/lib/held-open";
import { can } from "@/lib/permissions";
import { failed, requireDesigner } from "@/lib/voice-design/access";
import { designVersion } from "@/lib/voice-design/design";
import { forViewer } from "@/lib/voice-design/sent";
import { listDesigns } from "@/lib/voice-design/store";
import { requireVoiceViewer } from "@/lib/voices/authz";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** One slot's versions in full: the page sends a folded slot in part and fetches the rest when it opens. */
export async function GET(request: Request) {
  const slot = new URL(request.url).searchParams.get("slot") ?? "";
  const { session, lang, denied } = await requireVoiceViewer(request, slot);
  if (denied) return denied;
  const [viewer, designs] = await Promise.all([viewerOf(session), listDesigns(lang, slot)]);
  const designer = can(viewer, "configure", lang);
  return Response.json({ designs: designs.map((design) => forViewer(design, designer)) });
}

export async function POST(request: Request) {
  const { session, lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const text = (key: string) => (typeof body[key] === "string" ? (body[key] as string) : "");

  const { key, denied: noKey } = await requireApiKey(session.user.id, "elevenlabs");
  if (noKey) return noKey;
  return heldOpen(async () => {
    try {
      const made = await designVersion({
        lang,
        slot: text("slot"),
        prompt: text("prompt"),
        previewText: text("previewText"),
        analysisId: text("analysisId") || null,
        revisionHeard: text("revisionHeard") || null,
        archetype: text("archetype") || null,
        userId: session.user.id,
        apiKey: key,
      });
      return Response.json(made);
    } catch (error) {
      return failed(error);
    }
  });
}
