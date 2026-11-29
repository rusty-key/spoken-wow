/**
 * A slot's own model and voice settings for its sample lines. PUT sets them for the team, DELETE
 * goes back to each voicer's own. Spends nothing.
 */
import { DesignError, failed, requireDesigner } from "@/lib/voice-design/access";
import { bodyOf } from "@/lib/api-body";
import { clearSampleSettings, parseSampleSettings, priced, writeSampleSettings } from "@/lib/voice-design/sample-settings";
import { isVoiceSlot } from "@/lib/voices/slots";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ slot: string }> };

export async function PUT(request: Request, context: Context) {
  const { slot } = await context.params;
  const { session, lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  try {
    if (!(await isVoiceSlot(slot, lang))) throw new DesignError(`no voice slot ${slot}`, 404);
    const settings = parseSampleSettings(await bodyOf(request));
    // Priced so the page's cost of voicing the lines stays right without a reload.
    const [, [withRate]] = await Promise.all([writeSampleSettings(lang, slot, settings, session.user.id), priced([settings])]);
    return Response.json({ settings: withRate });
  } catch (error) {
    return failed(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  const { slot } = await context.params;
  const { lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  try {
    await clearSampleSettings(lang, slot);
    return Response.json({ settings: null });
  } catch (error) {
    return failed(error);
  }
}
