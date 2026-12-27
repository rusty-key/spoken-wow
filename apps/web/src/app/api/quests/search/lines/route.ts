/**
 * Every line a set of filters matches, as batch jobs.
 *
 * Separate from /api/search because the two answer different questions: that one answers
 * "what is on this page", this one answers "what would regenerating all of this do". Paging
 * the second would be meaningless - a cost estimate for 50 of 3,000 lines is worse than no
 * estimate at all.
 */
import { NextRequest, NextResponse } from "next/server";

import { backstageDenied } from "@/lib/backstage";
import { readPreference } from "@/lib/generation/preference";
import { pinnedFor, rostersFor } from "@/lib/generation/speakable";
import type { Lang } from "@/lib/lang";
import { langParam, worksHere } from "@/lib/lang-server";
import { corpus } from "@/lib/quests/catalogue";
import { searchContext } from "@/lib/quests/context";
import { broadcastStatuses } from "@/lib/broadcast/store";
import { recordingsFor } from "@/lib/recordings/store";
import { filtersFromParams, needsDirty, needsLevels, needsStale, withoutMadeBy } from "@/lib/search-request";
import { batchPlan, matchingLines, type Rosters } from "@/lib/search";
import { currentSession } from "@/lib/session";
import { gameOf } from "@/lib/teams/store";
import { refuseUnseenTeam } from "@/lib/teams/viewing";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const closed = await backstageDenied();
  if (closed) return closed;
  const { lang, denied } = await langParam(request);
  if (denied) return denied;
  const refused = await refuseUnseenTeam(request.nextUrl.searchParams, lang);
  if (refused) return refused;
  // Gated like the search itself, or narrowing by author here would say whose lines are whose.
  const seesMadeBy = await worksHere(lang);
  let filters = await filtersFromParams(request.nextUrl.searchParams, lang);
  if (!seesMadeBy) filters = withoutMadeBy(filters);
  const [catalogue, { voiced, context }, recordings, broadcast, rosters] = await Promise.all([
    corpus(lang),
    searchContext(needsStale(filters), needsDirty(filters), lang, seesMadeBy, needsLevels(filters)),
    // So "regenerate everything not yet recorded" means what the page showed. Only asked
    // when filtering on it; recordingsFor is undefined for anybody who may not see them, and
    // the filter then matches on nothing -- recordedMatches without the recordings.
    filters.recorded ? recordingsFor("quests", lang) : undefined,
    filters.broadcast ? gameOf(lang).then(broadcastStatuses) : undefined,
    viewerRosters(lang),
  ]);
  if (!recordings) filters = { ...filters, recorded: undefined };
  const lines = matchingLines(catalogue, voiced, filters, { ...context, recordings, broadcast });
  // The same overrides and voices the queue plans with, so the quote prices the text that will
  // actually be sent rather than the text the corpus happens to hold.
  // `matched` and `skipped` account for the gap between the button's count and the jobs.
  const { jobs, skipped } = batchPlan(lines, context.overrides, rosters);
  return NextResponse.json({ jobs, matched: lines.length, skipped });
}

/** What the viewer's own generator can speak in `lang`, as queueing asks it. */
async function viewerRosters(lang: Lang): Promise<Rosters | undefined> {
  const session = await currentSession();
  if (!session) return undefined;
  const userId = session.user.id;
  const { provider } = await readPreference(userId, lang);
  return rostersFor({ userId, provider }, lang, await pinnedFor(lang, provider));
}
