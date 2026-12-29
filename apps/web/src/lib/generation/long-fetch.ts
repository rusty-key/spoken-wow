/**
 * Node's own fetch gives up after five minutes without headers, and ElevenLabs may send none until
 * the last word is spoken, so a long book would be paid for and dropped.
 *
 * Shorter than pm2's kill_timeout (deploy/web/ecosystem.config.js) by the time saving a book takes.
 */
import "server-only";

import { Agent, fetch as undiciFetch } from "undici";

const LIMIT_MS = 10 * 60_000;

const agent = new Agent({ headersTimeout: LIMIT_MS, bodyTimeout: LIMIT_MS });

export const longFetch = ((input: string, init?: RequestInit) =>
  undiciFetch(input, { ...(init as object), dispatcher: agent, signal: AbortSignal.timeout(LIMIT_MS) })) as unknown as typeof globalThis.fetch;
