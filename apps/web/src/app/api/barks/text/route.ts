/**
 * A bark's text in one language, read, rewritten and restored. Guarded by `text` in `?lang=`;
 * editing never voices, so the row reads stale until somebody does.
 */
import { featureDenied } from "@/lib/backstage";
import { BarkConflict, BarkMissing, barkHistory, restoreBark, saveBark } from "@/lib/barks/text";
import { requireIn } from "@/lib/generation/authz";

export const dynamic = "force-dynamic";

function failed(error: unknown): Response {
  if (error instanceof BarkConflict) return Response.json({ error: error.message }, { status: 409 });
  if (error instanceof BarkMissing) return Response.json({ error: error.message }, { status: 404 });
  return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
}

export async function GET(request: Request) {
  const { lang, denied } = await requireIn(request, "text");
  if (denied) return denied;
  const hidden = await featureDenied("barks");
  if (hidden) return hidden;
  const lineId = new URL(request.url).searchParams.get("lineId");
  if (!lineId) return Response.json({ error: "lineId is required" }, { status: 400 });
  return Response.json({ lineId, versions: await barkHistory(lineId, lang) });
}

export async function PUT(request: Request) {
  const { session, lang, denied } = await requireIn(request, "text");
  if (denied) return denied;
  const hidden = await featureDenied("barks");
  if (hidden) return hidden;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  if (typeof body.lineId !== "string" || body.lineId === "") {
    return Response.json({ error: "lineId is required" }, { status: 400 });
  }
  if (typeof body.text !== "string" || body.text.trim() === "") {
    return Response.json({ error: "text is required" }, { status: 400 });
  }
  if (body.note != null && typeof body.note !== "string") {
    return Response.json({ error: "note must be a string or null" }, { status: 400 });
  }
  if (body.expectedVersion != null && !Number.isInteger(body.expectedVersion)) {
    return Response.json({ error: "expectedVersion must be an integer" }, { status: 400 });
  }
  try {
    const version = await saveBark({
      lang,
      lineId: body.lineId,
      text: body.text,
      note: (body.note as string | null | undefined) ?? null,
      editedBy: session.user.id,
      expectedVersion: (body.expectedVersion as number | null | undefined) ?? null,
    });
    return Response.json({ lineId: body.lineId, version });
  } catch (error) {
    return failed(error);
  }
}

export async function POST(request: Request) {
  const { session, lang, denied } = await requireIn(request, "text");
  if (denied) return denied;
  const hidden = await featureDenied("barks");
  if (hidden) return hidden;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  if (typeof body.lineId !== "string" || body.lineId === "") {
    return Response.json({ error: "lineId is required" }, { status: 400 });
  }
  if (!Number.isInteger(body.version)) {
    return Response.json({ error: "version must be an integer" }, { status: 400 });
  }
  try {
    return Response.json({ lineId: body.lineId, version: await restoreBark(body.lineId, body.version as number, lang, session.user.id) });
  } catch (error) {
    return failed(error);
  }
}
