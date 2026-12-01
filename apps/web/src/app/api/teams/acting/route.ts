/**
 * The team a visitor picks in a language with several teams, kept in the acting cookie. A site
 * owner then acts inside it; anybody else only listens to it, read-only, since actingTeams reads
 * the cookie for site owners alone.
 *
 * No origin check, as on the site's other session routes: the session cookie is SameSite=Lax,
 * so a POST from another site arrives signed out. JSON only (415 otherwise), so a plain HTML
 * form cannot post here.
 */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import type { Lang } from "@/lib/lang";
import { currentSession } from "@/lib/session";
import { teamIn } from "@/lib/teams/acting";
import { actingCookie, currentChoice } from "@/lib/teams/acting-cookie";
import { teamsVoicing, unknownTeam } from "@/lib/teams/viewing";

export const dynamic = "force-dynamic";

/**
 * `{ lang, team }`: `team` a slug of a team voicing `lang`, or null for the team the visitor
 * has without a choice: their own, else the first teamsOf lists. An entry is kept only where it
 * changes that, so the choice wins over their membership. Answers the slug kept, and `home`:
 * the team now picked, which an explorer names by leaving `team` out of the address.
 */
export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "send application/json" }, { status: 415 });
  }
  const body = objectOf(await bodyOf(request));
  const lang = body?.lang;
  const slug = body?.team;
  if (typeof lang !== "string" || (slug !== null && typeof slug !== "string")) {
    return bad("expected { lang, team: slug or null }");
  }

  // Empty for a language with one team: there is no other team to pick.
  const teams = await teamsVoicing(lang as Lang);
  const picked = slug === null ? null : teams.find((team) => team.slug === slug);
  if (picked === undefined) return unknownTeam(slug as string, lang as Lang);

  const session = await currentSession();
  const member = session ? await teamIn(session.user.id, lang) : null;
  const unchosen = teams.find((team) => team.id === member) ?? teams[0];
  const kept = picked && picked.id !== unchosen?.id ? picked : null;
  const choice = await currentChoice();
  if (kept) choice[lang] = kept.slug;
  else delete choice[lang];

  return Response.json(
    { team: kept?.slug ?? null, home: (picked ?? unchosen)?.slug ?? null },
    { headers: { "Set-Cookie": actingCookie(choice) } },
  );
}
