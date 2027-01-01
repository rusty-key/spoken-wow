// Publishing to the channel with what the environment holds: the keys, and the latest Spoken.
import { join } from "node:path";

import { MIN_SPOKEN, MIN_SPOKEN_TEAM } from "../lib/packs.mjs";
import { latestSpokenRelease, publish } from "./publish.mjs";
import { readQuestSides } from "./quests-pack.mjs";
import { ConflictError, r2Store } from "./store.mjs";

export function signingKeyFromEnv() {
  const key = process.env.SPOKEN_PACKS_SIGNING_KEY;
  if (!key) throw new Error("missing SPOKEN_PACKS_SIGNING_KEY");
  return key;
}

export async function publishFromEnv(options) {
  return publish({
    store: r2Store(process.env),
    signingKey: signingKeyFromEnv(),
    minSpoken: MIN_SPOKEN,
    minSpokenTeam: MIN_SPOKEN_TEAM,
    latestSpoken: await latestSpokenRelease(),
    archiveUrl: process.env.SPOKEN_ARCHIVE_URL,
    reportPath: join(options.distDir, "pack-diff.txt"),
    questSides: async () => {
      try {
        return await readQuestSides();
      } catch (error) {
        (options.log ?? console.log)(`quest faction data unavailable: ${error.message}`);
        return {};
      }
    },
    ...options,
  });
}

/** `fn` (promote, delist, gc, publishAddon) on the channel the environment names, signing with its key. */
export function fromEnv(fn, options) {
  return fn({ store: r2Store(process.env), signingKey: signingKeyFromEnv(), ...options });
}

// fetch says only "fetch failed" and keeps what went wrong in `cause`.
export const errorText = (err) => {
  if (err instanceof ConflictError) return `error: ${err.message} was written by another publish while this one ran; run it again`;
  return `error: ${err.message}${err.cause?.message ? `: ${err.cause.message}` : ""}`;
};
