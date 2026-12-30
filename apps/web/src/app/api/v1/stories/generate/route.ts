/** Queue the audio of stories through a token, on the token owner's own key. */
import { ensureQueueRunning } from "@/lib/generation/boot";
import { withStoriesToken } from "@/lib/stories/api";
import { planStories } from "@/lib/stories/plan";
import { selectionOf } from "@/lib/stories/selection";
import { generateAnswer, isLabel, LABEL_ERROR } from "@/lib/text-api/generate";
import { invalid } from "@/lib/text-api/respond";
import { fieldsOf } from "@/lib/text-api/triage";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return withStoriesToken(request, "generate", async (context) => {
    if (new URL(request.url).search) return invalid("this takes a JSON body and no query string");
    const body = await fieldsOf(request, ["items", "tellers", "only", "label", "dryRun"]);
    if (body instanceof Response) return body;
    const { items, tellers, only, label, dryRun = false } = body;
    if (!Array.isArray(items)) return invalid("items must be an array");
    const odd = items.find((item) => typeof item !== "object" || item === null || Object.keys(item).join() !== "id");
    if (odd !== undefined) return invalid("an item is {id}: a story's, a line's or a clip's");
    if (typeof dryRun !== "boolean") return invalid("dryRun must be true or false");
    if (!isLabel(label)) return invalid(LABEL_ERROR);
    const selection = selectionOf({ ids: items.map((item) => item.id), tellers, only });
    if ("error" in selection) return invalid(selection.error);

    ensureQueueRunning();
    return generateAnswer({
      context,
      section: "stories",
      label,
      dryRun,
      derive: (provider) => planStories(selection, context.lang, provider, context.userId),
    });
  });
}
