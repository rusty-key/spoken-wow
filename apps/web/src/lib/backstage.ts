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
import { pagePlace, redirectToSignIn, requireSeenTeam } from "@/lib/lang-server";
import { seesBackstage } from "@/lib/permissions";
import { currentSession } from "@/lib/session";

/**
 * Sends somebody signed out to sign in, and a member without a grant to their profile. Checks
 * the address's team too: a client navigation between teams of one language skips the layout.
 */
export async function requireBackstage(lang: Lang): Promise<void> {
  const place = await pagePlace(lang);
  const session = await currentSession();
  if (!session) await redirectToSignIn(place);
  if (!seesBackstage(await viewerOf(session))) redirect(localeHref(place, "/profile"));
  await requireSeenTeam(lang);
}

/** The 401 or 403 an explorer's route returns instead of its rows, or null to go on. */
export async function backstageDenied(): Promise<Response | null> {
  const session = await currentSession();
  if (!session) return Response.json({ error: "sign in" }, { status: 401 });
  if (!seesBackstage(await viewerOf(session))) return Response.json({ error: "not allowed" }, { status: 403 });
  return null;
}
