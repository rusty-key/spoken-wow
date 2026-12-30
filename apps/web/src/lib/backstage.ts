/**
 * Who may reach Backstage's explorers and the routes they read from: seesBackstage.
 *
 * Each page and route asks for itself rather than the layout asking once, because a client
 * navigation renders the page without its layout.
 */
import "server-only";

import { notFound, redirect } from "next/navigation";

import { featureOf, seesFeature, type Feature } from "@/lib/features";
import { viewerOf } from "@/lib/grants/store";
import { localeHref, type Lang } from "@/lib/lang";
import { pagePlace, redirectToSignIn, requireSeenTeam } from "@/lib/lang-server";
import { seesBackstage } from "@/lib/permissions";
import type { Source } from "@/lib/sections";
import { currentSession } from "@/lib/session";
import { mayWorkOnStories } from "@/lib/stories/access";

/**
 * Sends somebody signed out to sign in, and a member without a grant to their profile. Checks
 * the address's team too: a client navigation between teams of one language skips the layout. A
 * maintainer of other languages only is sent to theirs, since the front page's button names none.
 */
export async function requireBackstage(lang: Lang): Promise<void> {
  const place = await pagePlace(lang);
  const session = await currentSession();
  if (!session) await redirectToSignIn(place);
  const viewer = await viewerOf(session);
  if (!seesBackstage(viewer)) redirect(localeHref(place, "/profile"));
  await requireSeenTeam(lang, viewer);
}

/** The 401 or 403 an explorer's route returns instead of its rows, or null to go on. */
export async function backstageDenied(): Promise<Response | null> {
  const session = await currentSession();
  if (!session) return Response.json({ error: "sign in" }, { status: 401 });
  if (!seesBackstage(await viewerOf(session))) return Response.json({ error: "not allowed" }, { status: 403 });
  return null;
}

/** A 404 for a page whose feature this viewer does not see yet. */
export async function requireFeature(feature: Feature): Promise<void> {
  if (!seesFeature((await currentSession())?.user.role, feature)) notFound();
}

/** The 403 a route returns to a viewer who does not see its feature yet, or null to go on. */
export async function featureDenied(feature: Feature): Promise<Response | null> {
  if (seesFeature((await currentSession())?.user.role, feature)) return null;
  return Response.json({ error: "not allowed" }, { status: 403 });
}

/** The 401 or 403 a route returns to somebody who does not work on stories in `lang`, or null to go on. */
export async function storiesDenied(lang: Lang): Promise<Response | null> {
  const session = await currentSession();
  if (!session) return Response.json({ error: "sign in" }, { status: 401 });
  if (mayWorkOnStories(await viewerOf(session), lang)) return null;
  return Response.json({ error: "not allowed" }, { status: 403 });
}

/** A 404 for a story page, to somebody who does not work on stories in `lang`. */
export async function requireStories(lang: Lang): Promise<void> {
  if (!mayWorkOnStories(await viewerOf(await currentSession()), lang)) notFound();
}

/** The refusal of a route that takes any section, null for one open to everybody in Backstage. */
export async function sourceDenied(source: Source, lang: Lang): Promise<Response | null> {
  if (source === "stories") return storiesDenied(lang);
  const feature = featureOf(source);
  return feature ? featureDenied(feature) : null;
}
