/** The voices a rewrite's marker (`_goblin-male-zany_`) can hand a line to: the team's slots, by name. */
import { requireOverride } from "@/lib/generation/authz";
import { loadRoster } from "@/lib/voices/roster-store";
import { usedVoices } from "@/lib/voices/slots";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { lang, denied } = await requireOverride(request);
  if (denied) return denied;
  return Response.json({ voices: [...usedVoices(await loadRoster(lang))] });
}
