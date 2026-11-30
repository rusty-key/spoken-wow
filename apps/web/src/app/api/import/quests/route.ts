/** One clip of a quests pack, made its file's live take for the team (lib/pack-import/store.ts). */
import { withTeamAdmin } from "@/app/api/storage/guard";
import { bad } from "@/lib/api-body";
import { storageRefusalResponse } from "@/lib/blobs/keep";
import { importClip } from "@/lib/pack-import/store";
import { isUuid } from "@/lib/uuid";

/** A pack's longest line is well under this; nginx allows the route a little more. */
const MAX_CLIP_BYTES = 10 * 1024 * 1024;

export const POST = withTeamAdmin(async (request, { lang, userId }) => {
  const refused = await storageRefusalResponse(lang);
  if (refused) return refused;
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const importId = form?.get("importId");
  const modifiedAt = Number(form?.get("modifiedAt"));
  const audio = form?.get("audio");
  if (typeof file !== "string" || !file) return bad("file must name the take file.");
  if (typeof importId !== "string" || !isUuid(importId)) return bad("importId must be the id the import started with.");
  if (!Number.isFinite(modifiedAt)) return bad("modifiedAt must be the clip's modified time.");
  if (!(audio instanceof File)) return bad("audio must be the clip.");
  if (audio.size > MAX_CLIP_BYTES) return bad("The clip is over 10 MB.");

  const result = await importClip(lang, {
    file,
    data: Buffer.from(await audio.arrayBuffer()),
    modifiedAt,
    importId,
    actorId: userId,
  });
  return result.error ? bad(result.error) : Response.json(result);
});
