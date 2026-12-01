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
import { askedPath, pagePlace, requireSeenTeam } from "@/lib/lang-server";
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
    const own = (await ownPlace(lang)) ?? { lang: viewer.grants[0].lang as Lang, team: null };
    redirect(localeHref(own, await askedPath()));
  }
  await requireSeenTeam(lang);
}

/** The 401 or 403 an explorer's route returns instead of `lang`'s rows, or null to go on. */
export async function backstageDenied(lang: Lang): Promise<Response | null> {
  const session = await currentSession();
  if (!session) return Response.json({ error: "sign in" }, { status: 401 });
  const viewer = await viewerOf(session);
  if (!seesBackstage(viewer) || !worksIn(viewer, lang)) return Response.json({ error: "not allowed" }, { status: 403 });
  return null;
}
