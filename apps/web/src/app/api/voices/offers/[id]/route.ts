/** Dismisses a player's offered voice: it leaves /voices/design, and its row stays. */
import { failed, requireDesigner } from "@/lib/voice-design/access";
import { dismissOffer } from "@/lib/voice-offers/store";

export const dynamic = "force-dynamic";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const { session, lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const id = Number((await context.params).id);
  if (!Number.isSafeInteger(id) || id < 1) return Response.json({ error: "no such offer" }, { status: 404 });
  try {
    // One already gone is what was asked for.
    await dismissOffer(lang, id, session.user.id);
    return Response.json({ ok: true });
  } catch (error) {
    return failed(error);
  }
}
