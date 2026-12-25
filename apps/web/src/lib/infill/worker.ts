/**
 * Drains the infill run while this process leads the generation queue: measures its takes, then makes
 * its variants on the key of whoever started it. That person's own fish.audio lines go first, since
 * both share one key's limit. With no run going, it encodes the approved variants for the packs.
 */
import "server-only";

import { readApiKey } from "@/lib/api-key";
import { ownStorageRefusal, putArchived } from "@/lib/blobs/keep";
import { sha256Of } from "@/lib/blobs/store";
import { currentBudget, MAX_ATTEMPTS } from "@/lib/generation/worker";
import { INFILL_MODEL } from "@/lib/generation/fish-infill";
import { BASE_LANG } from "@/lib/lang";
import { asTeam } from "@/lib/teams/acting";
import { readDesignAudio } from "@/lib/voice-design/audio";
import { lineTake } from "@/lib/voice-design/sources";

import { encodePieces, encodeVariant, withTake, type Ogg, type Shipped } from "./encode";
import { infillTake } from "./store";
import * as store from "./variants";
import { makeVariant, measureTake } from "./voice";

/** Each one decodes and encodes audio on a server that also serves the site. */
const MOST_AT_ONCE = 8;
const MEASURE_AT_ONCE = 2;
const ENCODE_AT_ONCE = 2;
const IDLE_MS = 5_000;
const RATE_LIMIT_MS = 30_000;
/** Long enough for a bucket that is down to come back. */
const RETRY_MS = 10 * 60_000;
const REST_MS = 60_000;

export type InfillWorker = { stop(): Promise<void>; inFlight(): number };

export type InfillWorkerOptions = {
  measure?: typeof measureTake;
  make?: typeof makeVariant;
  apiKeyFor?: typeof readApiKey;
  budget?: typeof currentBudget;
  encode?: typeof encodeForPack;
  idleMs?: number;
  retryMs?: number;
  restMs?: number;
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Keeps `plan`'s pieces and approved variants as Oggs. Stops between two when `going` says so. */
export async function encodeForPack(plan: store.ToEncode, going: () => boolean): Promise<void> {
  const take = await infillTake(plan.file);
  const master = take?.version === plan.takeVersion && (await lineTake(take.line, BASE_LANG, plan.takeVersion));
  if (!master) throw new Error("the take's audio is not there");
  const keep = async (ogg: Ogg | Shipped): Promise<Shipped> => {
    if (!("data" in ogg)) return ogg;
    const encodedSha256 = sha256Of(ogg.data);
    await putArchived("encodings", encodedSha256, ogg.data, "audio/ogg", BASE_LANG);
    return { encodedSha256, bytes: ogg.data.byteLength, lengthSec: ogg.lengthSec };
  };
  await withTake(master, plan.profile, async (prepared) => {
    if (plan.uncut) {
      const pieces: Shipped[] = [];
      for (const piece of await encodePieces(prepared, plan.cuts, plan.sentences)) pieces.push(await keep(piece));
      await store.savePieces(plan, pieces);
    }
    const queue = [...plan.variants];
    const next = async () => {
      for (let each = queue.shift(); each && going(); each = queue.shift()) {
        const patched = await readDesignAudio(each.masterSha256, BASE_LANG);
        if (!patched) throw new Error(`variant ${each.id}'s audio is not in the archive`);
        await store.saveEncoding(plan, each.id, await keep(await encodeVariant(prepared, patched, each.phrase, each.lengthSec)));
      }
    };
    await Promise.all(Array.from({ length: ENCODE_AT_ONCE }, next));
  });
}

export function startInfillWorker(isLeader: () => boolean, options: InfillWorkerOptions = {}): InfillWorker {
  const measure = options.measure ?? measureTake;
  const make = options.make ?? makeVariant;
  const apiKeyFor = options.apiKeyFor ?? readApiKey;
  const budget = options.budget ?? currentBudget;
  const encode = options.encode ?? encodeForPack;
  const running = new Set<Promise<void>>();
  /** Plans whose encoding failed, and when each is tried again: until then it stops no other. */
  const failedUntil = new Map<string, number>();
  let encodeAfter = 0;
  let stopped = false;
  let coolUntil = 0;
  let timer: NodeJS.Timeout | undefined;
  // Set by work that settles while the loop is busy, so its place is filled at once.
  let nudged = false;
  let wake = () => {};

  const going = () => !stopped && isLeader();

  function start(work: Promise<void>): void {
    const settled: Promise<void> = work
      .catch((error) => console.error("infill: work could not be recorded", error))
      .finally(() => {
        running.delete(settled);
        nudged = true;
        wake();
      });
    running.add(settled);
  }

  async function measureNext(run: store.OpenRun): Promise<boolean> {
    for (const each of await store.takesToMeasure(run.teamId, 20)) {
      if (!going()) break;
      start(measureOne(run, each));
      while (running.size >= MEASURE_AT_ONCE) await Promise.race(running);
    }
    // All of them settle before the next page is read, or it would list them again.
    await Promise.all(running);
    return going();
  }

  async function measureOne(run: store.OpenRun, each: store.ToMeasure): Promise<void> {
    await asTeam(BASE_LANG, run.teamId, async () => {
      const take = await infillTake(each.file);
      // Recorded either way: a take left without a plan would be tried for ever.
      if (!take) return store.savePlan(run.teamId, each, { version: 0, shown: "" }, { durationSec: 0, blocked: "The line is gone." });
      const measured = await measure(take, each.sentences).catch((error: unknown) => {
        console.error(`infill: ${each.file} could not be measured`, error);
        return { durationSec: 0, blocked: `It could not be measured: ${messageOf(error)}` };
      });
      await store.savePlan(run.teamId, each, take, measured);
    });
  }

  /** Fills the free places. What it starts wakes the loop as it settles. */
  async function makeNext(run: store.OpenRun): Promise<void> {
    if (Date.now() < coolUntil) return;
    const key = run.createdBy && (await apiKeyFor(run.createdBy, "fish").catch(() => null));
    if (!key) {
      await store.stopRun(run.teamId, "Whoever started this has no usable fish.audio key.");
      return;
    }
    const refused = await asTeam(BASE_LANG, run.teamId, () => ownStorageRefusal(BASE_LANG));
    if (refused) {
      await store.stopRun(run.teamId, refused);
      return;
    }
    const width = Math.min(MOST_AT_ONCE, (await budget(key, "fish", INFILL_MODEL)) - (await store.linesAhead(run.createdBy!)));
    while (running.size < width && going() && Date.now() >= coolUntil) {
      const claimed = await store.claimVariant(run.teamId);
      if (!claimed) return;
      if (!going()) {
        await store.releaseVariant(run.teamId, claimed.id, null);
        return;
      }
      start(makeOne(run, claimed, key));
    }
  }

  async function makeOne(run: store.OpenRun, claimed: store.Claimed, apiKey: string): Promise<void> {
    await asTeam(BASE_LANG, run.teamId, async () => {
      if (claimed.reclaimed) console.warn(`infill: variant ${claimed.id} was left unfinished, and may be paid for twice`);
      try {
        const take = await infillTake(claimed.file);
        // Failed, not put back in line: with the same audio still live it would be claimed again at once, for ever.
        if (!take || take.version !== claimed.takeVersion) {
          return await store.failVariant(run.teamId, claimed.id, "The line or its take changed. Measure again.");
        }
        const answer = await make(take, claimed.phrase, claimed, { apiKey });
        if (answer.ok) return await store.saveMade(run.teamId, claimed.id, answer.made);
        const { kind, message } = answer.failure;
        if (kind === "rate-limit" && claimed.attempts < MAX_ATTEMPTS) {
          coolUntil = Date.now() + RATE_LIMIT_MS;
          return await store.releaseVariant(run.teamId, claimed.id, message);
        }
        if (kind === "quota" || kind === "auth") {
          await store.stopRun(run.teamId, message);
          return await store.releaseVariant(run.teamId, claimed.id, message);
        }
        await store.failVariant(run.teamId, claimed.id, message);
      } catch (error) {
        console.error(`infill: variant ${claimed.id} failed`, error);
        await store.failVariant(run.teamId, claimed.id, messageOf(error));
      }
    });
  }

  async function encodeNext(): Promise<boolean> {
    if (Date.now() < encodeAfter) return false;
    for (const [planId, until] of failedUntil) if (until <= Date.now()) failedUntil.delete(planId);
    const next = await store.planToEncode(failedUntil.keys());
    if (!next) {
      // Finding nothing reads every decision ever made, too much for each idle turn.
      encodeAfter = Date.now() + (options.restMs ?? REST_MS);
      return false;
    }
    let failed: string | null = null;
    await asTeam(BASE_LANG, next.teamId, () => encode(next, going)).catch((error: unknown) => {
      console.error(`infill: ${next.file} could not be encoded for the packs`, error);
      failedUntil.set(next.planId, Date.now() + (options.retryMs ?? RETRY_MS));
      failed = messageOf(error);
    });
    await store.noteEncoding(next, failed);
    return true;
  }

  async function loop(): Promise<void> {
    while (!stopped) {
      let more = false;
      nudged = false;
      try {
        if (isLeader()) {
          // The oldest run first. One team has runs today, so none waits long behind another.
          const [run] = await store.openRuns();
          if (run?.state === "measuring") more = await measureNext(run);
          else if (run) await makeNext(run);
          else more = await encodeNext();
        }
      } catch (error) {
        console.error("infill: the run could not go on", error);
      }
      if (more || nudged || stopped) continue;
      await new Promise<void>((resolve) => {
        wake = resolve;
        timer = setTimeout(resolve, options.idleMs ?? IDLE_MS);
      });
      clearTimeout(timer);
    }
  }

  const looping = loop();

  return {
    inFlight: () => running.size,
    async stop() {
      stopped = true;
      wake();
      await looping;
      // Already at fish.audio and billed, so waited for rather than dropped.
      await Promise.all(running);
    },
  };
}
