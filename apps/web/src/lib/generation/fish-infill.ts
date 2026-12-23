/**
 * One fish.audio infill request: a span of a recording spoken again, in the voice around it.
 *
 * Its positions are frames of 44100/2048 a second, and the transcript is the whole clip's with the
 * change made (docs.fish.audio, "Audio Infill API"). Only drama-3 serves it.
 */
import { encode } from "@msgpack/msgpack";

import { fishConfig, type FishOptions } from "@/lib/voices/fish";

import { classifyFish, failure, type Failure } from "./errors";

export const INFILL_MODEL = "drama-3";

/** Longer than any answer seen, so a request fish.audio never answers does not hold the page. */
const TIMEOUT_MS = 120_000;

export type InfillRequest = { audio: Buffer; transcript: string; prefix: number; suffix: number };

export async function infill(
  { audio, transcript, prefix, suffix }: InfillRequest,
  options: FishOptions,
): Promise<{ ok: true; audio: Buffer } | { ok: false; failure: Failure }> {
  const { apiKey, baseUrl, fetchImpl } = fishConfig(options);
  try {
    const response = await fetchImpl(`${baseUrl}/v1/audio/infill`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/msgpack", model: INFILL_MODEL },
      body: encode({ audio, transcript, prefix_frames: prefix, suffix_frames: suffix, format: "wav" }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      return { ok: false, failure: classifyFish(response.status, await response.text().catch(() => ""), "fish.audio infill") };
    }
    return { ok: true, audio: Buffer.from(await response.arrayBuffer()) };
  } catch (error) {
    return { ok: false, failure: failure("upstream", `fish.audio infill: ${error instanceof Error ? error.message : String(error)}`) };
  }
}
