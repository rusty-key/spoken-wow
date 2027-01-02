/**
 * Many contributions at once: what a player's background gathering collected, uploaded as
 * the saved variables file the game wrote (the page pulls the envelopes out of it first --
 * lib/contributions/saved-variables.ts -- so only they are sent).
 *
 * A sibling of ../route.ts rather than a mode of it, as that file asks of any new verb on this
 * unauthenticated path. Every envelope is checked exactly as a single one is -- parseEnvelope,
 * then submissionFrom -- and one that fails is counted and skipped rather than failing the
 * rest: a file gathered over an evening should not be refused whole for one bad line.
 *
 * A file the Spoken Manager sends carries the install id it made when its player turned
 * Sharing on. Then a line the corpus already knows is counted as a missing-audio hit
 * (lib/contributions/missing-audio.ts) rather than dropped, and the install has an allowance of
 * its own beside the IP's. Without one, as from a file uploaded on /contribute, known lines are
 * dropped as before.
 *
 * A manager also sends the BroadcastText rows of the game's cache, as `broadcast`. They are
 * refused without an install id, which is the only record of who sent a row.
 *
 * A `seen` envelope is no contribution: it says which zones the player met an NPC in
 * (lib/contributions/sighting.ts), and goes to npc_sighting under who sent it (lib/quests/sightings.ts).
 * The name it carries is offered to the language's translators where the addon shows another.
 *
 * Places are refused here. A places contribution is the description the player writes on the
 * page, and a file has none; the addon never gathers them, so one arriving is a hand-built file.
 */
import { headers } from "next/headers";
import { after } from "next/server";

import { auth } from "@/lib/auth";
import { relinkGossip } from "@/lib/broadcast/relink";
import { acceptSharedCaches } from "@/lib/broadcast/shared-cache";
import { clientIp } from "@/lib/reports/client-ip";
import { parseGatheredEnvelope, type Envelope } from "@/lib/contributions/envelope";
import {
  CONTRIBUTION_WINDOW_MS,
  CONTRIBUTIONS_PER_HOUR,
  intakeStates,
  resolveSpeakers,
  speakersOf,
  stringOrNull,
} from "@/lib/contributions/intake";
import {
  INSTALL_UPLOADS_PER_HOUR,
  hitFrom,
  installIdFrom,
  recordMissingAudio,
  type MissingAudioHit,
} from "@/lib/contributions/missing-audio";
import { MAX_ENVELOPES } from "@/lib/contributions/saved-variables";
import {
  countRecentContributions,
  countRecentInstallUploads,
  createContributions,
  recordContributionHit,
} from "@/lib/contributions/store";
import { keepClassWords } from "@/lib/contributions/class-words";
import { dedupFor } from "@/lib/contributions/readers";
import { sightingFrom, type Sighting } from "@/lib/contributions/sighting";
import { submissionFrom } from "@/lib/contributions/submission";
import { recordSightings, uploaderOf } from "@/lib/quests/sightings";
import { recordObservedNames } from "@/lib/names/observed";
import type { Submission } from "@/lib/contributions/contributions";
import { GAMES, gameOfBuild, type Game } from "@/lib/game";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;

  // 200 and not 400, as on the single route: a bot that believes it succeeded stops adapting.
  if (typeof body.website === "string" && body.website.trim()) {
    return Response.json({ ok: true, accepted: 0, known: 0, counted: 0, seen: 0, refused: {} });
  }

  const envelopes = body.envelopes ?? [];
  const broadcast = body.broadcast ?? [];
  if (!Array.isArray(envelopes) || !Array.isArray(broadcast) || (!envelopes.length && !broadcast.length)) {
    return Response.json({ error: "missing" }, { status: 400 });
  }
  if (envelopes.length > MAX_ENVELOPES || broadcast.length > MAX_ENVELOPES) {
    return Response.json({ error: "too many" }, { status: 413 });
  }

  const ip = clientIp(request);
  const installId = installIdFrom(body.installId);
  if (broadcast.length && !installId) {
    return Response.json({ error: "game caches require an install id" }, { status: 400 });
  }
  // One hit per upload against the single route's allowance -- see intake.ts.
  const [recent, installRecent, session] = await Promise.all([
    countRecentContributions(ip, CONTRIBUTION_WINDOW_MS),
    installId ? countRecentInstallUploads(installId, CONTRIBUTION_WINDOW_MS) : 0,
    envelopes.length ? auth.api.getSession({ headers: await headers() }) : null,
  ]);
  if (recent >= CONTRIBUTIONS_PER_HOUR || installRecent >= INSTALL_UPLOADS_PER_HOUR) {
    return Response.json({ error: "too many contributions" }, { status: 429 });
  }

  const identity = {
    body: null,
    userId: session?.user.id ?? null,
    name: session ? null : stringOrNull(body.name, 200),
    email: session ? null : stringOrNull(body.email, 320),
    ip,
  };

  // By the game whose client wrote each envelope: a player's file may hold more than one's.
  const sent: Record<Game, Submission[]> = { classic: [], retail: [] };
  const sightings: Record<Game, Sighting[]> = { classic: [], retail: [] };
  const refused: Record<string, number> = {};
  const refuse = (reason: string) => {
    refused[reason] = (refused[reason] ?? 0) + 1;
  };

  for (const raw of envelopes) {
    if (typeof raw !== "string") {
      refuse("malformed");
      continue;
    }
    // Parsing refuses an oversized one itself; the single route measures first only because it
    // answers that case with its own status code.
    const parsed = parseGatheredEnvelope(raw);
    if (!parsed.ok) {
      refuse(parsed.error);
      continue;
    }
    if (parsed.value.source === "seen") {
      const sighting = sightingFrom(parsed.value as Envelope<"seen">);
      if (sighting) sightings[gameOfBuild(parsed.value.fields.build)].push(sighting);
      else refuse("incomplete");
      continue;
    }
    if (parsed.value.source === "places") {
      refuse("describe");
      continue;
    }
    const submission = submissionFrom(parsed.value as Envelope, null);
    if (!submission) {
      refuse("incomplete");
      continue;
    }
    sent[gameOfBuild(submission.build)].push(submission);
  }

  const uploader = uploaderOf({ userId: identity.userId, installId });
  const speakers: { game: Game; speakers: ReturnType<typeof speakersOf> }[] = [];
  const counts = { accepted: 0, known: 0, counted: 0, seen: 0 };
  for (const game of GAMES) {
    const submissions = await keepClassWords(game, sent[game]);
    // Lines the corpus already has are counted as accepted -- the player sent nothing wrong --
    // and not stored as contributions: intakeStates, asked once for the file. With an install id
    // each is a line that player heard in silence, and is counted as one.
    const states = await intakeStates(game, submissions);
    const hits: MissingAudioHit[] = [];
    const unknown: Submission[] = [];
    for (const [index, submission] of submissions.entries()) {
      const state = states[index];
      if (state?.kind !== "known") {
        unknown.push({ ...submission, dedup: dedupFor(submission, state) });
        continue;
      }
      counts.known++;
      const hit = installId && !state.misfiled ? await hitFrom(submission, state.lineId) : null;
      if (hit) hits.push(hit);
    }
    await createContributions(game, unknown, identity);
    if (installId) await recordMissingAudio(game, installId, hits);
    const met = sightings[game];
    if (met.length > 0) {
      await Promise.all([recordSightings(game, met, uploader), recordObservedNames(game, met, uploader)]);
    }
    counts.accepted += submissions.length;
    counts.counted += hits.length;
    counts.seen += met.length;
    speakers.push({ game, speakers: speakersOf(unknown) });
  }

  const caches = installId && broadcast.length ? await acceptSharedCaches(installId, broadcast) : null;
  await recordContributionHit(ip, installId);

  // After the response: Cloudflare gives up on an origin at 100 seconds, and the lines are stored
  // by now. Worked out first so the file's text is not held in memory for the whole run.
  after(async () => {
    for (const each of speakers) await resolveSpeakers(each.game, each.speakers);
    for (const { game, lang, ids } of caches?.changed ?? []) {
      await relinkGossip(game, { lang, ids }).catch((error) => console.error("relink after a cache share failed", error));
    }
  });

  return Response.json({
    ok: true,
    ...counts,
    refused,
    ...(caches ? { broadcast: caches.accepted } : {}),
  });
}
