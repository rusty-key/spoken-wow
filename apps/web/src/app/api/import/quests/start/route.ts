/** Starts a team admin's import of one quests pack: the activity row its clips fold under. */
import { withTeamAdmin } from "@/app/api/storage/guard";
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import { storageRefusalResponse } from "@/lib/blobs/keep";
import { startImport } from "@/lib/pack-import/store";

export const POST = withTeamAdmin(async (request, { lang, userId }) => {
  const refused = await storageRefusalResponse(lang);
  if (refused) return refused;
  const body = objectOf(await bodyOf(request));
  const pack = body?.pack;
  const clips = body?.clips;
  if (typeof pack !== "string" || !pack || pack.length > 100) return bad("pack must name the pack's folder.");
  if (!Number.isInteger(clips) || (clips as number) < 0) return bad("clips must be a count.");
  return Response.json({ importId: await startImport(lang, pack, clips as number, userId) });
});
