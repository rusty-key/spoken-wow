/**
 * Node's own fetch gives up after five minutes without headers, and ElevenLabs may send none until
 * the last word is spoken. A 4,200-character book took 100 seconds and the longest pass 10,000, so
 * the default could drop audio already paid for.
 */
import "server-only";

import { Agent, fetch as undiciFetch } from "undici";

const LIMIT_MS = 15 * 60_000;

const agent = new Agent({ headersTimeout: LIMIT_MS, bodyTimeout: LIMIT_MS });

export const longFetch = ((input: string, init?: RequestInit) =>
  undiciFetch(input, { ...(init as object), dispatcher: agent })) as unknown as typeof globalThis.fetch;
