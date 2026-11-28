/** Summarise a version's players' notes with Claude, on the caller's own Anthropic key, and keep it. */
import { requireApiKey } from "@/lib/generation/authz";
import { DesignError, failed, requireDesigner } from "@/lib/voice-design/access";
import { CLAUDE_MODEL } from "@/lib/voice-design/claude";
import { notesOf, summariseFeedback } from "@/lib/voice-design/feedback-summary";
import { readDesign, saveFeedbackSummary } from "@/lib/voice-design/store";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  const { id } = await context.params;
  const { session, lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const { key, denied: noKey } = await requireApiKey(session.user.id, "anthropic");
  if (noKey) return noKey;
  try {
    const design = await readDesign(lang, id);
    if (!design) throw new DesignError("no such design", 404);
    const notes = notesOf(design.showings);
    if (notes.length === 0) throw new DesignError(`players have left no notes on v${design.version} to summarise`);
    const categories = await summariseFeedback({ apiKey: key, slot: design.slot, version: design.version, prompt: design.prompt, notes });
    await saveFeedbackSummary(lang, id, { categories, read: notes.map((note) => note.key), model: CLAUDE_MODEL, userId: session.user.id });
    return Response.json({ design: await readDesign(lang, id) });
  } catch (error) {
    return failed(error);
  }
}
