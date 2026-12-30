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

export type InfillRequest = { audio: Buffer; transcript: string; prefix: number; suffix: number; signal: AbortSignal };

export async function infill(
  { audio, transcript, prefix, suffix, signal }: InfillRequest,
  options: FishOptions,
): Promise<{ ok: true; audio: Buffer } | { ok: false; failure: Failure }> {
  const { apiKey, baseUrl, fetchImpl } = fishConfig(options);
  try {
    const response = await fetchImpl(`${baseUrl}/v1/audio/infill`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/msgpack", model: INFILL_MODEL },
      body: encode({ audio, transcript, prefix_frames: prefix, suffix_frames: suffix, format: "wav" }),
      signal,
    });
    if (!response.ok) {
      return { ok: false, failure: classifyFish(response.status, await response.text().catch(() => ""), "fish.audio infill") };
    }
    return { ok: true, audio: Buffer.from(await response.arrayBuffer()) };
  } catch (error) {
    if (signal.aborted) return { ok: false, failure: failure("upstream", "fish.audio took too long to answer. It may still have charged for it.") };
    return { ok: false, failure: failure("upstream", `fish.audio infill: ${error instanceof Error ? error.message : String(error)}`) };
  }
}
