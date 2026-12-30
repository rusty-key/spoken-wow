/**
 * Filing a report.
 *
 * POST IS THE ONLY UNAUTHENTICATED WRITE IN THIS APP. Anyone on the internet can reach it,
 * because the person best placed to report a bad line is a player who has just heard one and
 * has no account here. Every defence below exists because of that, and any verb added to this
 * path inherits the exposure - put it in a sibling route instead, as /resolve is.
 *
 * A report never becomes a regeneration job. Regenerating spends ElevenLabs credits, so a
 * public write that could start one would be a public write that spends money. A collaborator
 * reads the report and queues the file through the existing flow.
 */
import { headers } from "next/headers";

import { audioRelPath } from "@/lib/audio";
import { auth } from "@/lib/auth";
import { clientIp } from "@/lib/reports/client-ip";
import { validateSubmission } from "@/lib/reports/reports";
import { heardVariants } from "@/lib/infill/variants";
import { BASE_LANG } from "@/lib/lang";
import { langParam } from "@/lib/lang-server";
import { countRecent, createReport, reportGame } from "@/lib/reports/store";
import { envelopeFor } from "@/lib/reports/context";
import { isContributionEnvelope, type Envelope } from "@/lib/contributions/envelope";
import { keepClassWords } from "@/lib/contributions/class-words";
import { dedupFor } from "@/lib/contributions/readers";
import { submissionFrom } from "@/lib/contributions/submission";
import {
  CONTRIBUTION_WINDOW_MS,
  CONTRIBUTIONS_PER_HOUR,
  type Identity,
  intakeStates,
  storeSubmission,
} from "@/lib/contributions/intake";
import { countRecentContributions, recordContributionHit } from "@/lib/contributions/store";
import { addressCorpus, formatTarget, parseTarget, resolveTarget } from "@/lib/reports/target";
import { pageById } from "@/lib/readables/catalogue";
import { lineByPath } from "@/lib/places/catalogue";
import { lineByPath as bossByPath } from "@/lib/bosses/catalogue";
import { gameOfBuild, GAME_LABELS, type Game } from "@/lib/game";
import { gameParam } from "@/lib/reports/reading";
import { NoTeamError } from "@/lib/teams/store";
import { type LineSource, isLineSource, isSource } from "@/lib/sections";

export const dynamic = "force-dynamic";

/** `file` only for a quests line: nothing else can have an override. */
type Address = { lineId: string | null; target: string; file?: string | null };

/**
 * Deliberately not configurable: a knob nobody turns is a knob set wrong. A short window
 * because reports come in bursts, one quest chain's bad lines at a time: a burst gets through,
 * and someone who hits the limit waits minutes, not an hour.
 */
const PER_WINDOW = 10;
const WINDOW_MS = 10 * 60 * 1000;

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  // A hidden field a human never fills. 200 and not 400: an error response teaches the script
  // to stop sending the field, and a bot that believes it succeeded stops adapting.
  if (typeof body.website === "string" && body.website.trim()) {
    return Response.json({ ok: true });
  }

  // Which language's line is being reported. Absent is English, which is every report an
  // addon has ever filed; the target is resolved the same way in any language, since a
  // quest, a zone and a page are the same thing whatever it is read in.
  const { lang, denied } = await langParam(request);
  if (denied) return denied;

  if (isSource(body.source) && !isLineSource(body.source)) {
    return Response.json({ error: `${body.source} takes no reports` }, { status: 400 });
  }
  // Absent means quests, so a client that predates the second section keeps working.
  const source: LineSource = isLineSource(body.source) ? body.source : "quests";

  // parseEnvelope refuses anything past its own MAX_BYTES before reading it.
  const envelope = envelopeFor(body.context, source);
  const context = envelope && { fields: envelope.fields, text: envelope.text };
  const game = await reportGame(lang, gameParam(body.game as string | undefined), context);

  /**
   * What the address resolves to, which the three sections answer differently.
   *
   * A quests address is one the addon built out of a quest id and an event, or out of a
   * unit GUID, and it can legitimately resolve to nothing -- when the data module failed to
   * load there is no sound data at all, and that is the failure most worth reporting. So it
   * is validated for shape and the lineId is filled in only if it resolves.
   *
   * A places address is the line's own audio path, because that is what the report link is,
   * and it either names a line or it does not. Accepting one that names nothing would put a
   * row in triage that nobody can act on -- there is no equivalent of a data module having
   * failed to load, since the address came from a page this site rendered.
   *
   * A readables address is the page id the addon built its link from, and is resolved as strictly
   * as a places one for the same reason: the reporter got here from a page this site rendered,
   * so an id naming nothing is a typo in the URL bar rather than a corpus that failed to load.
   *
   * A bosses address is the boss's audio path, resolved as strictly as a places one.
   */
  const raw = typeof body.target === "string" ? body.target : null;
  const addressed =
    source === "places"
      ? await placesTarget(game, raw)
      : source === "readables"
        ? await readablesTarget(game, raw)
        : source === "bosses"
          ? await bossesTarget(game, raw)
          : await questsTarget(game, raw, body.lineId);

  if (!addressed) {
    return Response.json({ error: "unknown target" }, { status: 400 });
  }

  const validated = validateSubmission(body);
  if (!validated.ok) {
    return Response.json({ error: validated.error }, { status: 400 });
  }

  // A signed-in reporter's identity comes from the session, and any name or email in the body
  // is dropped rather than merged: letting someone sign in and then type a different name is a
  // way to put words in another person's mouth.
  const session = await auth.api.getSession({ headers: await headers() });

  const ip = clientIp(request);
  const reporter = session ? { userId: session.user.id } : { ip };
  const recent = await countRecent(reporter, WINDOW_MS);
  if (recent >= PER_WINDOW) {
    // The only record of a refusal: pm2's log, which is how a shared bucket shows up.
    console.warn("report rate-limited", { ...reporter, recent });
    return Response.json({ error: "too many reports" }, { status: 429 });
  }

  const identity = {
    userId: session?.user.id ?? null,
    name: session ? null : validated.value.name,
    email: session ? null : validated.value.email,
    ip,
  };

  // The variants are looked up, not taken at their word: a link can name any id.
  const heard = addressed.file ? await heardVariants(addressed.file, body.variants) : null;

  let filed = true;
  await createReport({
    source,
    game,
    lang,
    lineId: addressed.lineId,
    target: addressed.target,
    file: addressed.file,
    category: validated.value.category,
    body: validated.value.body,
    ...identity,
    context: heard ? { fields: {}, text: null, ...context, heard } : context,
  }).catch((error) => {
    // Retail in a language no Retail team voices yet: there is nobody to read the report, but the
    // text it may carry is still worth keeping.
    if (!(error instanceof NoTeamError)) throw error;
    filed = false;
  });

  // The report is filed by now: a failure here must not answer 500 and invite a second one.
  // A boss's context is never a contribution: there are none for bosses.
  const contributing = envelope && isContributionEnvelope(envelope) ? envelope : null;
  if (contributing && validated.value.category === "missing") {
    await contributeMissing(contributing, validated.value.body, identity).catch((error) =>
      console.error("filing a missing report as a contribution failed", error),
    );
  }

  if (!filed) {
    return Response.json({ error: `no team voices ${lang} on ${GAME_LABELS[game]}` }, { status: 404 });
  }
  return Response.json({ ok: true });
}

/**
 * "Nothing played" with the text attached is also a contribution: the player's client holds a
 * line the corpus may not. Filed through the contribute route's own checks and allowance, and
 * dropped as that route drops it when the corpus already has the line -- then the audio, not
 * the text, is what is missing, and the report says so. Places never: a places report is about
 * lore that exists, and a places contribution is a description someone wrote. Readables never
 * in practice: a readables report names a corpus page by `id`, so submissionFrom finds no `page`.
 */
async function contributeMissing(
  envelope: Envelope,
  complaint: string,
  identity: Omit<Identity, "body"> & { ip: string },
): Promise<void> {
  if (envelope.source === "places") return;
  const sent = submissionFrom(envelope);
  if (!sent) return;
  const game = gameOfBuild(sent.build);
  const [recent, [submission]] = await Promise.all([
    countRecentContributions(identity.ip, CONTRIBUTION_WINDOW_MS),
    keepClassWords(game, [sent]),
  ]);
  if (recent >= CONTRIBUTIONS_PER_HOUR) return;
  const [state] = await intakeStates(game, [submission]);
  if (state?.kind !== "known") {
    await storeSubmission(game, { ...submission, dedup: dedupFor(submission, state) }, { ...identity, body: complaint });
  }
  await recordContributionHit(identity.ip);
}

/**
 * A quests address: validated for shape, resolved where it can be.
 *
 * Only a lineId the address actually resolves to is stored, so the browser cannot attach a
 * report to a line the reporter never saw.
 */
async function questsTarget(
  game: Game,
  raw: string | null,
  claimed: unknown,
): Promise<Address | null> {
  const target = raw ? parseTarget(raw.split("/")) : null;
  if (!target) return null;

  const wanted = typeof claimed === "string" ? claimed : null;
  const lines = await resolveTarget(target, await addressCorpus(target, BASE_LANG, game));
  const line = lines.find((each) => each.lineId === wanted);
  return { lineId: line?.lineId ?? null, target: formatTarget(target), file: line ? audioRelPath(line) : null };
}

/**
 * A readables address: the page id, '261'.
 *
 * The lineId is taken from the page the id resolves to rather than from the body, as the
 * places branch does. Nothing the reporter can edit decides which row triage sees.
 */
async function readablesTarget(
  game: Game,
  raw: string | null,
): Promise<Address | null> {
  if (!raw) return null;

  const page = await pageById(game, raw);
  if (!page) return null;

  return { lineId: page.id, target: page.file };
}

/** A places address: the line's own audio path, '1411/razor-hill'. */
async function placesTarget(
  game: Game,
  raw: string | null,
): Promise<Address | null> {
  if (!raw) return null;

  const [mapID, slug] = raw.split("/");
  const entry = await lineByPath(game, Number(mapID), slug ?? "");
  if (!entry) return null;

  return { lineId: entry.id, target: entry.file };
}

/** A bosses address: the boss's own audio path, '36/edwin-vancleef'. */
async function bossesTarget(
  game: Game,
  raw: string | null,
): Promise<Address | null> {
  if (!raw) return null;

  // Exactly '<map>/<slug>', as targetExplorerHref reads it: a trailing segment is no address.
  const segments = raw.split("/");
  if (segments.length !== 2) return null;
  const [map, slug] = segments;
  const entry = await bossByPath(game, Number(map), slug);
  if (!entry) return null;

  return { lineId: entry.id, target: entry.file };
}
