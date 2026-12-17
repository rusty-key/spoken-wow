/** DELETE removes a pending character at once, and asks a team admin to remove an approved one. */
import { removeCharacter } from "@/lib/developer-characters/store";
import { currentSession } from "@/lib/session";
import { isUuid } from "@/lib/uuid";

export const dynamic = "force-dynamic";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await currentSession();
  if (!session) return Response.json({ error: "not signed in" }, { status: 401 });

  const { id } = await params;
  const result = isUuid(id) ? await removeCharacter(session.user.id, id) : null;
  if (!result) return Response.json({ error: "no such character" }, { status: 404 });
  return Response.json({ result });
}
