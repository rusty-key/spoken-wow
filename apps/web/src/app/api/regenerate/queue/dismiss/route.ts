/**
 * Wave away the finished work the panel is still reporting.
 *
 * The X used to set React state, which meant a run stayed dismissed until the next reload and
 * then came back - with its credit total - on every navigation. Dismissal belongs on the
 * server for the same reason the panel does: it is a statement about the queue, not about one
 * tab's opinion of it.
 *
 * It never touches pending or running work. Stopping a queue is /stop's job: the same X asks
 * for it on a live queue, but only after a confirmation, and never through this route.
 *
 * Anybody who regenerates in any language may press it: it hides news, it never stops or
 * undoes work. It marks only the teams the caller works as, the ones their panel shows.
 */
import { NextRequest, NextResponse } from "next/server";

import { requireAnyRegenerate } from "@/lib/generation/authz";
import { dismissThrough } from "@/lib/generation/queue";
import { byTeam } from "@/lib/teams/store";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const { session, langs, denied } = await requireAnyRegenerate();
  if (denied) return denied;

  const body = (await request.json().catch(() => ({}))) as { through?: unknown };
  // The panel sends the cursor it was showing, so a job that finished between the render and
  // the click stays news rather than being dismissed unseen.
  const through = typeof body.through === "string" ? body.through : null;
  if (!through || !/^\d+$/.test(through)) {
    return NextResponse.json({ error: "through is required" }, { status: 400 });
  }

  // Every team the caller works in across their languages: a language with several teams cuts
  // its finished lines at its own team's mark.
  for (const own of (await byTeam(langs)).values()) {
    await dismissThrough(through, session.user.id, own[0]);
  }
  return NextResponse.json({ ok: true });
}
