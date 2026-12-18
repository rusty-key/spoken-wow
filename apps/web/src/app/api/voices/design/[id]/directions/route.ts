/**
 * POST `{ target, take? }`: Gemini's stage directions for a line of the version, written from the
 * line's original, on the caller's own Gemini key. Nothing is kept; asking again asks again.
 * PUT `{ target, text }`: the line voiced with directions, kept beside its plain take, on the
 * holder's own ElevenLabs key.
 */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import { requireApiKey } from "@/lib/generation/authz";
import { heldOpen } from "@/lib/held-open";
import { failed, requireDesigner } from "@/lib/voice-design/access";
import { directionsFor, voiceDirected } from "@/lib/voice-design/directions";
import { isTakeVersion, type DirectionTarget } from "@/lib/voice-design/types";

export const dynamic = "force-dynamic";
// Gemini listening to a clip, or ElevenLabs voicing a line.
export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };

function targetOf(body: Record<string, unknown> | null): DirectionTarget | null {
  const target = body?.target;
  if (target === "reference") return target;
  return typeof target === "number" && Number.isInteger(target) && target >= 0 ? target : null;
}

export async function POST(request: Request, context: Context) {
  const { id } = await context.params;
  const { session, lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const body = objectOf(await bodyOf(request));
  const target = targetOf(body);
  if (target === null) return bad(`target is "reference" or a sample line's position`);
  const take = body?.take;
  if (take !== undefined && !isTakeVersion(take)) return bad("take must be a take's version");
  const { key, denied: noKey } = await requireApiKey(session.user.id, "gemini");
  if (noKey) return noKey;
  return heldOpen(async () => {
    try {
      return Response.json({ directions: await directionsFor({ lang, id, target, take, apiKey: key }) });
    } catch (error) {
      return failed(error);
    }
  });
}

export async function PUT(request: Request, context: Context) {
  const { id } = await context.params;
  const { session, lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const body = objectOf(await bodyOf(request));
  const target = targetOf(body);
  if (target === null) return bad(`target is "reference" or a sample line's position`);
  if (typeof body?.text !== "string" || !body.text.trim()) return bad("text is the directed line");
  const { key, denied: noKey } = await requireApiKey(session.user.id, "elevenlabs");
  if (noKey) return noKey;
  const text = body.text;
  return heldOpen(async () => {
    try {
      return Response.json({ design: await voiceDirected({ lang, id, target, text, userId: session.user.id, apiKey: key }) });
    } catch (error) {
      return failed(error);
    }
  });
}
