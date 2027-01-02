/**
 * Undoes a delete by the `undoId` it answered with: a line's (api/lines) or a speaker's
 * (api/quests/lines/speakers). A global admin's alone, as both deletes are.
 */
import { requireAdminSession } from "@/lib/generation/authz";
import { undoDeletion } from "@/lib/lines/undo";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const { session, denied } = await requireAdminSession();
  if (denied) return denied;

  const { id } = (await request.json().catch(() => ({}))) as { id?: unknown };
  if (typeof id !== "string" || !UUID.test(id)) return Response.json({ error: "unknown delete" }, { status: 404 });

  const outcome = await undoDeletion(id, session.user.id);
  if (!outcome.ok) {
    return Response.json({ error: outcome.message, reason: outcome.reason }, { status: outcome.reason === "unknown" ? 404 : 409 });
  }
  return Response.json({ undone: true });
}
