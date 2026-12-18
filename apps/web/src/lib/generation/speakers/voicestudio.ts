/**
 * VoiceStudio, a collaborator's own OpenAI-compatible service, as a Speaker. Its profiles are
 * matched by Spoken's voice names: `slot` in English and `slot@lang` for another locale.
 */
import "server-only";

import { parseCloneName } from "@/lib/voices/clone-name";
import { loadRoster } from "@/lib/voices/roster-store";
import { usedVoices } from "@/lib/voices/slots";
import type { Lang } from "@/lib/lang";

import { failure, classifyUpstream, type Failure } from "../errors";
import { stitchMp3 } from "../stitch";
import { BodyLimitError, readBounded } from "@/lib/blobs/store";
import { decodeConnection, type VoiceStudioConnection } from "../voicestudio-connection";
import { publicFetch } from "../voicestudio-fetch";
import { voiceStudioLexicon } from "../voicestudio-lexicon";
import type { Speaker, SpeakRequest, Spoken, Turn, Voices } from "./speaker";

const OUTPUT_FORMAT = "mp3";
const TURN_PAUSE_SEC = 0.25;

// A listing that takes longer than this is a service that is down or asleep, and /voices and
// the status route wait on it. Speech gets longer: a cold model can take a while on a turn.
const LIST_TIMEOUT_MS = 10_000;
const SPEECH_TIMEOUT_MS = 180_000;

// The server buffers what a collaborator's service sends. Unbounded, one runaway response takes
// the app past its memory limit and the restart interrupts everybody's jobs. A line is the unit
// because its turns stay in memory until they are stitched; 16 MiB is over ten minutes of mp3.
const MAX_LINE_BYTES = 16 * 1024 * 1024;
const MAX_LIST_BYTES = 1024 * 1024;
const MAX_ERROR_BYTES = 64 * 1024;

type Service = Pick<VoiceStudioConnection, "baseUrl" | "apiKey" | "model">;
type Fetch = typeof globalThis.fetch;
type VoiceProfile = { id?: string; voice_id?: string; name?: string };

// fetch rejects with "fetch failed" and keeps the reason, such as a refused address, as its cause.
const message = (error: unknown): string =>
  error instanceof Error
    ? error.cause instanceof Error
      ? `${error.message}: ${error.cause.message}`
      : error.message
    : String(error);

// No redirects: the URL was checked when it was saved, and a redirect is how a public host
// would hand the request on to one that was not.
function request(timeoutMs: number): Pick<RequestInit, "redirect" | "signal" | "cache"> {
  return { redirect: "error", signal: AbortSignal.timeout(timeoutMs), cache: "no-store" };
}

function headers(apiKey: string, json = false): Record<string, string> {
  return {
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

/** The whole body, or null when it is larger than `maxBytes`. Other read failures throw. */
async function readCapped(response: Response, maxBytes: number, deadlineMs: number): Promise<Buffer | null> {
  if (!response.body) return Buffer.alloc(0);
  try {
    return await readBounded(response.body, { maxBytes, deadlineMs });
  } catch (error) {
    if (error instanceof BodyLimitError && error.message.startsWith("more than")) return null;
    throw error;
  }
}

async function errorText(response: Response): Promise<string> {
  if (!response.body) return "";
  const read = await readBounded(response.body, {
    maxBytes: MAX_ERROR_BYTES,
    deadlineMs: LIST_TIMEOUT_MS,
    truncate: true,
  }).catch(() => null);
  return read ? read.toString() : "";
}

async function upstreamFailure(response: Response, what: string) {
  return classifyUpstream(response.status, await errorText(response), what);
}

async function fetchProfiles({ baseUrl, apiKey }: Service, fetchImpl: Fetch): Promise<VoiceProfile[]> {
  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/v1/audio/voices`, {
      headers: headers(apiKey),
      ...request(LIST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`could not reach VoiceStudio: ${message(error)}`);
  }
  if (!response.ok) {
    const issue = await upstreamFailure(response, "listing VoiceStudio voices");
    throw new Error(issue.message);
  }
  let list: Buffer | null;
  try {
    list = await readCapped(response, MAX_LIST_BYTES, LIST_TIMEOUT_MS);
  } catch (error) {
    throw new Error(`could not read VoiceStudio's voice list: ${message(error)}`);
  }
  if (list === null) throw new Error("VoiceStudio answered the voice list with more than 1 MiB");
  let body: { voices?: VoiceProfile[] } | null = null;
  try {
    body = JSON.parse(list.toString()) as { voices?: VoiceProfile[] } | null;
  } catch {
    // Reported below, with everything else that is not a voice list.
  }
  if (!body || !Array.isArray(body.voices)) {
    throw new Error("VoiceStudio answered the voice list with something that is not one");
  }
  return body.voices;
}

/** Whether a connection answers, for /profile before it stores one. Throws why not. */
export async function checkVoiceStudio(
  connection: VoiceStudioConnection,
  fetchImpl: Fetch = publicFetch,
): Promise<void> {
  await fetchProfiles(connection, fetchImpl);
}

// A batch asks for the voices once per line, and each ask is a request to somebody's own machine
// that competes with the speech for its few slots. Kept per fetch, so a test's stub never sees
// another's answer.
const PROFILES_TTL_MS = 60_000;
const profileCache = new WeakMap<Fetch, Map<string, { at: number; value: Promise<VoiceProfile[]> }>>();

function cachedProfiles(service: Service, fetchImpl: Fetch): Promise<VoiceProfile[]> {
  let byService = profileCache.get(fetchImpl);
  if (!byService) profileCache.set(fetchImpl, (byService = new Map()));
  const key = `${service.baseUrl}\u0000${service.apiKey}`;
  const hit = byService.get(key);
  if (hit && Date.now() - hit.at < PROFILES_TTL_MS) return hit.value;
  const value = fetchProfiles(service, fetchImpl);
  const entry = { at: Date.now(), value };
  byService.set(key, entry);
  value.catch(() => {
    if (byService.get(key) === entry) byService.delete(key);
  });
  return value;
}

async function listProfiles(service: Service, fetchImpl: Fetch, lang: Lang): Promise<ReadonlyMap<string, string>> {
  const [profiles, roster] = await Promise.all([cachedProfiles(service, fetchImpl), loadRoster(lang)]);
  const slots = usedVoices(roster);
  const found = new Map<string, string>();
  for (const profile of profiles) {
    const name = profile.name;
    const id = profile.voice_id ?? profile.id ?? name;
    if (!name || !id) continue;
    const clone = parseCloneName(name);
    if (clone?.lang === lang && slots.has(clone.voice)) found.set(clone.voice, id);
  }
  return found;
}

function instruction(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const plain = text.replace(/\[([^\]]+)\]/g, "$1").trim();
  return plain || undefined;
}

async function speakTurn(
  { baseUrl, apiKey, model }: Service,
  fetchImpl: Fetch,
  turn: Turn,
  room: number,
): Promise<{ ok: true; audio: Buffer } | { ok: false; failure: Failure }> {
  const refused = (why: string) => ({ ok: false as const, failure: failure("upstream", why) });

  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/v1/audio/speech`, {
      method: "POST",
      headers: headers(apiKey, true),
      ...request(SPEECH_TIMEOUT_MS),
      body: JSON.stringify({
        model,
        voice: turn.voiceId,
        input: turn.text,
        response_format: OUTPUT_FORMAT,
        instructions: instruction(turn.instructions),
      }),
    });
  } catch (error) {
    return refused(`could not reach VoiceStudio: ${message(error)}`);
  }

  if (!response.ok) return { ok: false, failure: await upstreamFailure(response, "generating the line") };
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("audio/")) {
    const raw = await errorText(response);
    return refused(
      `VoiceStudio answered 200 with ${contentType || "no content type"} rather than audio: ${raw.slice(0, 200)}`,
    );
  }
  let audio: Buffer | null;
  try {
    audio = await readCapped(response, room, SPEECH_TIMEOUT_MS);
  } catch (error) {
    return refused(`could not read VoiceStudio's audio: ${message(error)}`);
  }
  if (audio === null) return refused(`VoiceStudio sent more than ${MAX_LINE_BYTES / (1024 * 1024)} MiB of audio for one line`);
  if (audio.length === 0) return refused("VoiceStudio returned an empty response");
  return { ok: true, audio };
}

export function voiceStudioSpeaker(service: Service, fetchImpl: Fetch = publicFetch): Speaker {
  return {
    provider: "voicestudio",
    modelId: service.model,
    seedStrategy: "none",

    async voices(lang: Lang): Promise<Voices> {
      try {
        return { ids: await listProfiles(service, fetchImpl, lang), error: null };
      } catch (error) {
        return { ids: new Map(), error: message(error) };
      }
    },

    missing(voice: string): string {
      return `no VoiceStudio profile for "${voice}" in this language`;
    },

    async speak({ turns, lang }: SpeakRequest): Promise<Spoken> {
      if (turns.length === 0) {
        return { ok: false, failure: failure("bad-request", "VoiceStudio received no speech turns") };
      }

      const lexicon = await voiceStudioLexicon(lang);
      const parts: Buffer[] = [];
      let room = MAX_LINE_BYTES;
      for (const turn of turns) {
        const part = await speakTurn(service, fetchImpl, { ...turn, text: lexicon.apply(turn.text) }, room);
        if (!part.ok) return part;
        parts.push(part.audio);
        room -= part.audio.length;
      }

      let audio: Buffer;
      try {
        audio = await stitchMp3(parts, TURN_PAUSE_SEC);
      } catch (error) {
        return {
          ok: false,
          failure: failure(
            "upstream",
            error instanceof Error ? error.message : `joining VoiceStudio turns failed: ${String(error)}`,
          ),
        };
      }

      return {
        ok: true,
        audio,
        leadIn: false,
        leadInSec: null,
        credits: null,
        costUsd: null,
        words: null,
        made: {
          modelId: service.model,
          settings: { response_format: OUTPUT_FORMAT, turns: turns.length },
          outputFormat: OUTPUT_FORMAT,
          dictionaryId: null,
          dictionaryVersion: lexicon.version,
        },
      };
    },
  };
}

/** The profiles behind a stored connection, or why it could not be read. Never throws. */
export async function voiceStudioRoster(
  stored: string,
  lang: Lang,
): Promise<Voices & { model: string | null }> {
  try {
    const connection = decodeConnection(stored);
    return { model: connection.model, ...(await voiceStudioSpeaker(connection).voices(lang)) };
  } catch (error) {
    return { model: null, ids: new Map(), error: message(error) };
  }
}
