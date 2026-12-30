/** `{ action: "approve" | "reject" | "again" }` for one variant. "again" buys another attempt. */
import { storageRefusalResponse } from "@/lib/blobs/keep";
import { requireApiKey } from "@/lib/generation/authz";
import { ensureQueueRunning } from "@/lib/generation/boot";
import { requireInfill } from "@/lib/infill/guard";
import { decideVariant, remakeVariant } from "@/lib/infill/variants";
import { getWallet } from "@/lib/voices/fish";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const { lang, session, denied } = await requireInfill(request);
  if (denied) return denied;
  const { action } = (await request.json().catch(() => null)) ?? {};
  const gone = () => Response.json({ error: "This variant is gone, or its line has a new take. Reload the page." }, { status: 404 });
  if (!/^\d{1,18}$/.test(id)) return gone();
  if (action === "approve" || action === "reject") {
    const decided = await decideVariant(id, action === "approve", session.user.id);
    return decided ? Response.json(decided) : gone();
  }
  if (action !== "again") return Response.json({ error: "Unknown action." }, { status: 400 });
  const refused = await storageRefusalResponse(lang);
  if (refused) return refused;
  const { key, denied: noKey } = await requireApiKey(session.user.id, "fish");
  if (noKey) return noKey;
  const wallet = await getWallet({ apiKey: key }).catch(() => null);
  const made = await remakeVariant(id, session.user.id, wallet?.credit ?? null);
  if (made === "busy") return Response.json({ error: "It is already being made, or the lines are being measured." }, { status: 409 });
  if (!made) return gone();
  ensureQueueRunning();
  return Response.json(made);
}
