/** Queue regeneration through a token, on the token owner's own key. */
import { bodyOf, objectOf } from "@/lib/api-body";
import {
  filterError,
  planCatalogue,
  planQuestsByFilters,
  planQuestsByItems,
  type Plan,
} from "@/lib/generation/batch-plan";
import { voicesUnreadResponse } from "@/lib/generation/voice-ready";
import { ensureQueueRunning } from "@/lib/generation/boot";
import type { Provider } from "@/lib/generation/speakers/speaker";
import type { LineFilters } from "@/lib/search";
import { MAX_ITEMS } from "@/lib/text-api/apply";
import { generateAnswer, LABEL_ERROR, isLabel } from "@/lib/text-api/generate";
import { withToken } from "@/lib/text-api/guard";
import { invalid, sectionOf } from "@/lib/text-api/respond";
import { BAD_VARIANT, isVariant } from "@/lib/text-api/types";

export const dynamic = "force-dynamic";

const KEYS = new Set(["items", "filters", "label", "dryRun"]);
const TOKEN = { need: "generate", noQuery: "this takes a JSON body and no query string" } as const;

export async function POST(request: Request, { params }: { params: Promise<{ section: string }> }) {
  // The language comes from the token, and nothing else here is read from the URL.
  return withToken(request, TOKEN, async (context) => {
    const found = sectionOf((await params).section);
    if (found instanceof Response) return found;
    const { section } = found;

    const body = objectOf(await bodyOf(request));
    if (!body) return invalid("send a JSON object");
    for (const key of Object.keys(body)) {
      if (!KEYS.has(key)) return invalid(`unknown key ${key}: this takes items, filters, label and dryRun`);
    }
    const hasItems = body.items !== undefined;
    const hasFilters = body.filters !== undefined;
    if (hasItems === hasFilters) return invalid("send either items or filters, not both and not neither");
    if (hasFilters && (section !== "quests" || typeof body.filters !== "string")) {
      return invalid("filters is an Explorer query string, and only quests take it");
    }
    let parsed: LineFilters | undefined;
    if (hasFilters) {
      const checked = await filterError(body.filters as string, context.lang);
      if (checked.error !== null) return invalid(checked.error);
      parsed = checked.filters;
    }
    if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") return invalid("dryRun must be true or false");
    if (!isLabel(body.label)) return invalid(LABEL_ERROR);
    const { label } = body;

    const items: { id: string; variant: number }[] = [];
    if (hasItems) {
      if (!Array.isArray(body.items)) return invalid("items must be an array");
      if (body.items.length === 0) return invalid("items is empty");
      if (body.items.length > MAX_ITEMS) return invalid(`at most ${MAX_ITEMS} items per request`);
      for (const raw of body.items as Record<string, unknown>[]) {
        if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || raw.id === "") {
          return invalid("every item needs a string id");
        }
        const extra = Object.keys(raw).find((key) => key !== "id" && key !== "variant");
        if (extra) return invalid(`unknown item key ${extra}: an item takes id and variant`);
        if (raw.variant !== undefined && (section !== "quests" || !isVariant(raw.variant))) {
          return invalid(section === "quests" ? BAD_VARIANT : "only quests take a variant");
        }
        items.push({ id: raw.id, variant: (raw.variant as number | undefined) ?? 0 });
      }
    }

    ensureQueueRunning();
    const { lang, userId } = context;

    const derive = (provider: Provider): Promise<Plan | Response> => {
      if (section !== "quests") return planCatalogue(section, items.map((item) => item.id), lang, provider, userId);
      return hasFilters
        ? planQuestsByFilters(body.filters as string, lang, provider, userId, parsed).catch(voicesUnreadResponse)
        : planQuestsByItems(items, lang, provider, userId);
    };

    return generateAnswer({ context, section, label, dryRun: body.dryRun === true, derive });
  });
}
