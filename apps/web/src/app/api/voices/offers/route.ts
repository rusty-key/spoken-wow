/**
 * A voice a player designed, offered from /listen: one voice per request, so a zip's bad file
 * fails alone. Open to any account. Under /api/voices/ because nginx takes audio-sized bodies there.
 */
import { langParam } from "@/lib/lang-server";
import { currentSession } from "@/lib/session";
import { UPSTREAM_FAILED } from "@/lib/upstream-failed";
import { DesignError } from "@/lib/voice-design/access";
import { MAX_OFFER_BYTES, MAX_OFFER_PROMPT, offerLink } from "@/lib/voice-offers/rules";
import { makeOffer } from "@/lib/voice-offers/store";

export const dynamic = "force-dynamic";

const refused = (error: string, status = 400) => Response.json({ error }, { status });

export async function POST(request: Request) {
  const session = await currentSession();
  if (!session) return refused("Sign in to send a voice.", 401);
  const { lang, denied } = await langParam(request);
  if (denied) return denied;

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return refused("could not read the upload");
  }
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const audio = form.get("audio");
  if (!(audio instanceof File) || audio.size === 0) return refused("no audio was uploaded");
  if (audio.size > MAX_OFFER_BYTES) return refused(`Keep the file under ${MAX_OFFER_BYTES / 1024 / 1024} MB.`, 413);
  if (text("original") !== "yes") return refused("Confirm that the voice is your own design.");
  const link = text("link") ? offerLink(text("link")) : null;
  if (text("link") && !link) return refused("The link must be an ElevenLabs share link.");
  // A form sends each line break as two characters; the page counts one.
  const prompt = text("prompt").replaceAll("\r\n", "\n");
  if (prompt.length > MAX_OFFER_PROMPT) return refused(`Keep the prompt under ${MAX_OFFER_PROMPT} characters.`);

  try {
    await makeOffer({ lang, slot: text("voice"), audio: Buffer.from(await audio.arrayBuffer()), link, prompt, userId: session.user.id });
    return Response.json({ ok: true }, { status: 201 });
  } catch (error) {
    if (error instanceof DesignError) return refused(error.message, error.status);
    // Any account can send here, so what failed on our side goes to the log and not to the page.
    console.error("[voice-offers]", error);
    return refused("Something went wrong on our side. Try again later.", UPSTREAM_FAILED);
  }
}
