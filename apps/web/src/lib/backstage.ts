/**
 * Who may reach Backstage's explorers and the routes they read from: seesBackstage.
 *
 * Each page and route asks for itself rather than the layout asking once, because a client
 * navigation renders the page without its layout.
 */
import "server-only";

import { redirect } from "next/navigation";

import { viewerOf } from "@/lib/grants/store";
import { localeHref, type Lang } from "@/lib/lang";
import { askedPath, langParam, pagePlace, requireSeenTeam } from "@/lib/lang-server";
import { seesBackstage, worksIn } from "@/lib/permissions";
import { currentSession } from "@/lib/session";

/**
 * Sends somebody signed out to sign in, a member without a grant to their profile, and somebody
 * with no grant in `lang` to the same page of a language they work in: a team sees only its own
 * languages. Checks the address's team too: a client navigation between teams of one language
 * skips the layout.
 */
export async function requireBackstage(lang: Lang): Promise<void> {
  const place = await pagePlace(lang);
  const session = await currentSession();
  if (!session) redirect(localeHref(place, "/login"));
  const viewer = await viewerOf(session);
  if (!viewer || !seesBackstage(viewer)) redirect(localeHref(place, "/profile"));
  if (!worksIn(viewer, lang)) {
    const { ownPlace } = await import("@/lib/teams/viewing");
    // Only to a language they hold a grant in: a team being deleted still lists them as a member,
    // and sending them there would send them back here, forever.
    const own = await ownPlace(lang);
    const to = own && worksIn(viewer, own.lang) ? own : { lang: viewer.grants[0].lang as Lang, team: null };
    redirect(localeHref(to, await askedPath()));
  }
  await requireSeenTeam(lang);
}

/**
 * The language an explorer's route reads, or the answer it gives instead: 401 signed out, 403
 * without a grant in it, and langParam's for a language the site does not serve. Sign-in is
 * asked first, so a caller signed out learns nothing of which languages exist.
 */
export async function explorerLang(
  request: Request,
): Promise<{ lang: Lang; denied: null } | { lang: null; denied: Response }> {
  const session = await currentSession();
  if (!session) return { lang: null, denied: Response.json({ error: "sign in" }, { status: 401 }) };
  const viewer = await viewerOf(session);
  const asked = seesBackstage(viewer) ? await langParam(request) : null;
  if (asked && (asked.denied || worksIn(viewer, asked.lang))) return asked;
  return { lang: null, denied: Response.json({ error: "not allowed" }, { status: 403 }) };
}
