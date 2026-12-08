/** Which of a pack's clips an import would bring in, skip, or find no line for. */
import { withTeamAdmin } from "@/app/api/storage/guard";
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import { storageRefusalResponse } from "@/lib/blobs/keep";
import { verdicts, type CheckItem } from "@/lib/pack-import/store";

/** One query per batch; the page sends a pack's clips in batches of this many. */
const MAX_ITEMS = 1000;

const isItem = (value: unknown): value is CheckItem => {
  const item = objectOf(value);
  return (
    typeof item?.file === "string" &&
    typeof item.sha256 === "string" &&
    /^[0-9a-f]{64}$/.test(item.sha256) &&
    typeof item.modifiedAt === "number" &&
    Number.isFinite(item.modifiedAt)
  );
};

export const POST = withTeamAdmin(async (request, { lang }) => {
  const refused = await storageRefusalResponse(lang);
  if (refused) return refused;
  const items = objectOf(await bodyOf(request))?.items;
  if (!Array.isArray(items) || !items.every(isItem)) return bad("items must be a list of { file, sha256, modifiedAt }.");
  if (items.length > MAX_ITEMS) return bad(`At most ${MAX_ITEMS} items per check.`);
  return Response.json({ verdicts: await verdicts(lang, items) });
});
