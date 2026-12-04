import { knownLang } from "@/lib/languages/catalogue";
import { TeamError } from "@/lib/teams/admin";
import { splitVoiceActors } from "@/lib/teams/split";
import { plainTeamOf } from "@/lib/teams/store";

import { bad, withAdmin } from "../../guard";

export const dynamic = "force-dynamic";

/** `?lang=`: moves the language's voice actors from its plain team into this voice actor team. */
export const POST = withAdmin(async (request, actorId, team) => {
  const lang = await knownLang(new URL(request.url).searchParams.get("lang"));
  if (!lang) return bad("expected ?lang=");
  const from = await plainTeamOf(lang);
  if (!from) throw new TeamError(`${lang} has no plain team to move voice actors from.`, 409);
  return Response.json(await splitVoiceActors(lang, from, team, actorId));
}, "id");
