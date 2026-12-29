/**
 * Off the queue, whose unit is one file. A long book takes minutes to read, hence heldOpen: a
 * failure after the reading starts is the `error` in a 200's body.
 */
import { storageRefusalResponse } from "@/lib/blobs/keep";
import { requireIn, requireSpeaker } from "@/lib/generation/authz";
import { heldOpen } from "@/lib/held-open";
import { regenerateBook } from "@/lib/readables/regenerate";

export const dynamic = "force-dynamic";
export const maxDuration = 660;

export async function POST(request: Request) {
  const { session, lang, denied } = await requireIn(request, "regenerate");
  if (denied) return denied;

  const { speaker, denied: noKey } = await requireSpeaker(session.user.id, lang);
  if (noKey) return noKey;

  // Before the reading is paid for: a team with nowhere to keep it would lose it.
  const refused = await storageRefusalResponse(lang);
  if (refused) return refused;

  const body = (await request.json().catch(() => ({}))) as { bookId?: unknown };
  if (typeof body.bookId !== "string" || !body.bookId) {
    return Response.json({ error: "bookId is required", kind: "bad-request" }, { status: 400 });
  }
  const { bookId } = body;

  return heldOpen(
    async () => {
      const result = await regenerateBook(bookId, session.user.id, { speaker, lang });
      return result.ok ? result : { error: result.failure.message, kind: result.failure.kind };
    },
    (error) => Response.json({ error: error instanceof Error ? error.message : String(error) }),
  );
}
