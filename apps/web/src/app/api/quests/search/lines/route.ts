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
import { requireCapability } from "@/lib/generation/authz";
import { missingVoiceFor, voicesFor, voicesUnreadResponse } from "@/lib/generation/voice-ready";
import { langParam, worksHere } from "@/lib/lang-server";
import { corpus } from "@/lib/quests/catalogue";
import { searchContext } from "@/lib/quests/context";
import { broadcastStatuses } from "@/lib/broadcast/store";
import { recordingsFor } from "@/lib/recordings/store";
import { filtersFromParams, needsDirty, needsLevels, needsStale, withoutMadeBy } from "@/lib/search-request";
import { batchPlan, matchingLines } from "@/lib/search";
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
  // Whoever cannot generate has no voices to ask about, so the filter is dropped, as the page hides it.
  let hasVoices;
  if (filters.voiceReady) {
    const { session } = await requireCapability("regenerate", lang);
    if (session) {
      const read = await voicesFor(session.user.id, lang).catch(voicesUnreadResponse);
      if (read instanceof Response) return read;
      hasVoices = read;
    } else {
      filters = { ...filters, voiceReady: false };
    }
  }
  const [catalogue, { voiced, context }, recordings, broadcast, missingVoice] = await Promise.all([
    corpus(lang),
    searchContext(needsStale(filters), needsDirty(filters), lang, seesMadeBy, needsLevels(filters)),
    // So "regenerate everything not yet recorded" means what the page showed. Only asked
    // when filtering on it; recordingsFor is undefined for anybody who may not see them, and
    // the filter then matches on nothing -- recordedMatches without the recordings.
    filters.recorded ? recordingsFor("quests", lang) : undefined,
    filters.broadcast ? gameOf(lang).then(broadcastStatuses) : undefined,
    // The voice-ready filter has already left out every line this would.
    filters.voiceReady ? undefined : currentSession().then((viewer) => viewer ? missingVoiceFor(viewer.user.id, lang) : undefined),
  ]);
  if (!recordings) filters = { ...filters, recorded: undefined };
  const lines = matchingLines(catalogue, voiced, filters, { ...context, recordings, broadcast, hasVoices });
  // The same overrides and voices the queue plans with, so the quote prices the text that will
  // actually be sent rather than the text the corpus happens to hold.
  // `matched` and `skipped` account for the gap between the button's count and the jobs.
  const { jobs, skipped } = batchPlan(lines, context.overrides, missingVoice);
  return NextResponse.json({ jobs, matched: lines.length, skipped });
}
