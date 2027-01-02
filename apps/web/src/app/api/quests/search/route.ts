import { NextRequest, NextResponse } from "next/server";

import { fileIndexOf } from "@/lib/audio";
import { BROADCAST_STATUSES } from "@/lib/broadcast/status";
import {
  broadcastIdsFor,
  broadcastStatuses,
  mergedInto,
  momentSiblingsFor,
  type LineBroadcast,
} from "@/lib/broadcast/store";
import { backstageDenied } from "@/lib/backstage";
import { requireCapability } from "@/lib/generation/authz";
import { npcKey } from "@/lib/corpus";
import { voicesFor, voicesUnreadResponse } from "@/lib/generation/voice-ready";
import { langParam, worksHere } from "@/lib/lang-server";
import { directionsIn } from "@/lib/npc/store";
import { corpus, isCorpusEmpty } from "@/lib/quests/catalogue";
import { searchContext } from "@/lib/quests/context";
import { dirtyQuestFiles } from "@/lib/quests/dirtiness";
import { staleFiles } from "@/lib/quests/staleness";
import { recordingsFor } from "@/lib/recordings/store";
import { filtersFromParams, needsDirty, needsLevels, withoutMadeBy } from "@/lib/search-request";
import { PAGE_SIZE } from "@/lib/page-size";
import { search } from "@/lib/search";
import { gameOf } from "@/lib/teams/store";
import { refuseUnseenTeam } from "@/lib/teams/viewing";

export const dynamic = "force-dynamic";

/**
 * One page of quests lines, each carrying everything its row shows.
 *
 * Every row says whether its audio is stale and whether it is dirty, the way the places and
 * readables rows always have. Quests used to leave both out and have the explorer ask a second
 * route for them per page, holding the answers in state beside the rows -- a second source
 * for the same facts, which the explorer then had to reconcile after every regeneration.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const closed = await backstageDenied();
  if (closed) return closed;
  const { lang, denied } = await langParam(request);
  if (denied) return denied;
  const limit = Number(params.get("limit")) || PAGE_SIZE;
  // The page number is what the URL carries, so a link stays meaningful if the page size
  // ever changes; the offset is arithmetic and belongs on this side of it.
  const page = Math.max(1, Math.floor(Number(params.get("page")) || 1));
  const refused = await refuseUnseenTeam(params, lang);
  if (refused) return refused;

  // Only the context depends on the filters, so the corpus is fetched alongside them.
  let filters, lines, seesMadeBy, recordings, broadcastStatus;
  try {
    [filters, lines, seesMadeBy, recordings, broadcastStatus] = await Promise.all([
      filtersFromParams(params, lang),
      corpus(lang),
      worksHere(lang),
      recordingsFor("quests", lang),
      // The value filtersFromParams keeps, not just any `bt`: an invalid one filters nothing.
      (BROADCAST_STATUSES as readonly string[]).includes(params.get("bt") ?? "")
        ? gameOf(lang).then(broadcastStatuses)
        : undefined,
    ]);
  } catch (error) {
    // The places and readables searches answer an empty table the same way: a page can say "no
    // lines yet" where an unexplained 500 says nothing.
    if (!isCorpusEmpty(error)) throw error;
    return NextResponse.json({ error: (error as Error).message, code: "corpus_empty" }, { status: 503 });
  }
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
  // A link to a gossip or follow-up line merged into another (lib/broadcast/relink.ts) shows the line it went into.
  const game = await gameOf(lang);
  if (filters.line?.startsWith("g:") || filters.line?.startsWith("f:")) filters = { ...filters, line: (await mergedInto(game, filters.line)) ?? filters.line };
  if (!recordings) filters = { ...filters, recorded: undefined };
  const index = fileIndexOf(lines);
  // Staleness for the whole corpus on every search, not only under an outdated filter: the
  // Outdated button counts it. Kept between searches (lib/quests/live-takes.ts).
  const { voiced, context: base } = await searchContext(true, needsDirty(filters), lang, seesMadeBy, needsLevels(filters), index);
  const context = { ...base, recordings, broadcast: broadcastStatus, hasVoices };

  // "Clear all" needs every dirty file the filter matches, not a page of rows. The same
  // shape the places search route answers for its own explorer.
  if (params.get("ids") === "1") {
    const all = search(lines, voiced, { ...filters, offset: 0, limit: Number.MAX_SAFE_INTEGER }, context);
    // The whole dirty set, intersected here, rather than the match set sent to Postgres as a
    // parameter: unfiltered, that is eleven thousand paths in an `= any($1)`, and several
    // times slower than asking for every dirty file.
    const dirty = context.dirty ?? (await dirtyQuestFiles(undefined, lang, context.overrides, index));
    const files = new Set(all.lines.map((line) => line.audioPath));
    return NextResponse.json({ dirtyFiles: [...dirty].filter((file) => files.has(file)) });
  }

  const result = search(lines, voiced, { ...filters, offset: (page - 1) * limit, limit }, context);

  // For the page only, when no filter already computed the whole set: the two questions
  // cost a query each over the files asked about, and fifty is what a page holds.
  const files = [...new Set(result.lines.map((line) => line.audioPath))];
  const gossip = [...new Set(result.lines.filter((line) => line.source === "gossip").map((line) => line.lineId))];
  const [stale, dirty, broadcast, siblings, directions] = await Promise.all([
    context.stale ?? staleFiles(files, lang, context.overrides, index),
    context.dirty ?? dirtyQuestFiles(files, lang, context.overrides, index),
    gossip.length > 0 ? broadcastIdsFor(game, gossip) : new Map<string, LineBroadcast[]>(),
    gossip.length > 0 ? momentSiblingsFor(game, gossip) : new Map<string, string[]>(),
    seesMadeBy ? directionsIn(lang) : new Map<string, string>(),
  ]);
  for (const line of result.lines) {
    line.stale = stale.has(line.audioPath);
    line.dirty = dirty.has(line.audioPath);
    line.npcDirection = directions.get(npcKey(line));
    if (line.source === "gossip") {
      line.broadcast = broadcast.get(line.lineId) ?? [];
      line.moment = siblings.get(line.lineId) ?? [];
    }
  }

  return NextResponse.json(result);
}
