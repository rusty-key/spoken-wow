/**
 * fetch for a request a provider answers only once all its audio is made.
 *
 * Node's own fetch gives up on the headers after five minutes. ElevenLabs sends none until
 * the last word is spoken: a 4,200-character book took 100 seconds, and the longest are over
 * 10,000, so the default would drop audio already paid for.
 */
import "server-only";

import { Agent, fetch as undiciFetch } from "undici";

const LIMIT_MS = 15 * 60_000;

const agent = new Agent({ headersTimeout: LIMIT_MS, bodyTimeout: LIMIT_MS });

export const longFetch = ((input: string, init?: RequestInit) =>
  undiciFetch(input, { ...(init as object), dispatcher: agent })) as unknown as typeof globalThis.fetch;
