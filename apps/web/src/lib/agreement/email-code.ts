/**
 * Proof that a voice actor reads an address other than their account's, since the agreement sends
 * notices there. The code is an HMAC of person, address and time, so nothing is stored.
 */
import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { sendEmail } from "@/lib/email";
import { normalEmail } from "@/lib/invites/store";

/** How long a code stays good, at least: it is good for its own window and the next. */
export const CODE_MINUTES = 15;
const WINDOW_MS = CODE_MINUTES * 60_000;
const HOUR_MS = 60 * 60_000;

/** Each code mails an address the person typed, so this caps how many strangers one account can mail. */
export const CODES_PER_HOUR = 5;
/** Sign-up is open, so new accounts get past the cap above; this keeps them from flooding one inbox. */
export const CODES_PER_ADDRESS_HOUR = 3;
/** Past this, even the right code is refused for the hour, so guessing 10^8 codes gets nowhere. */
export const MISSES_PER_HOUR = 10;

// Per worker, and gone on restart: two workers allow twice these, which still stops a script.
const sentBy = new Map<string, number[]>();
const sentTo = new Map<string, number[]>();
const missesBy = new Map<string, number[]>();

/** Keys are addresses anyone signed in can type, so stale ones are swept before the logs grow without end. */
const SWEEP_AT = 1000;

function recent(log: Map<string, number[]>, key: string, now: number): number[] {
  return (log.get(key) ?? []).filter((at) => at > now - HOUR_MS);
}

function note(log: Map<string, number[]>, key: string, now: number) {
  if (log.size >= SWEEP_AT) {
    for (const stale of log.keys()) if (!recent(log, stale, now).length) log.delete(stale);
  }
  log.set(key, [...recent(log, key, now), now]);
}

function drop(log: Map<string, number[]>, key: string, at: number) {
  log.set(key, (log.get(key) ?? []).filter((t) => t !== at));
}

function codeFor(userId: string, email: string, window: number): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET must be set to sign agreement email codes");
  const digest = createHmac("sha256", secret).update(`agreement-email:${userId}:${email}:${window}`).digest();
  return String(digest.readUInt32BE(0) % 100_000_000).padStart(8, "0");
}

export function emailCodeMatches(userId: string, email: string, code: unknown, now = Date.now()): boolean {
  const address = normalEmail(email);
  const typed = typeof code === "string" ? code.replace(/\D/g, "") : "";
  if (!address || recent(missesBy, userId, now).length >= MISSES_PER_HOUR) return false;
  const window = Math.floor(now / WINDOW_MS);
  const matches =
    typed.length === 8 &&
    [window, window - 1].some((w) => timingSafeEqual(Buffer.from(codeFor(userId, address, w)), Buffer.from(typed)));
  if (!matches) note(missesBy, userId, now);
  return matches;
}

export async function sendEmailCode(
  userId: string,
  email: unknown,
  now = Date.now(),
): Promise<"sent" | "limited" | "invalid" | "failed"> {
  const address = typeof email === "string" ? normalEmail(email) : null;
  if (!address) return "invalid";
  if (recent(sentBy, userId, now).length >= CODES_PER_HOUR || recent(sentTo, address, now).length >= CODES_PER_ADDRESS_HOUR) {
    return "limited";
  }
  // Counted before the send, so two clicks at once cannot both slip under the cap.
  note(sentBy, userId, now);
  note(sentTo, address, now);

  const code = codeFor(userId, address, Math.floor(now / WINDOW_MS));
  const sent = await sendEmail(
    address,
    `Your code for the voice actor agreement: ${code}`,
    [
      `Your code is ${code}.`,
      "",
      `Enter it on the agreement page to have this address named in your voice actor agreement. It works for at least ${CODE_MINUTES} minutes.`,
      "",
      "If you did not ask for it, ignore this email.",
    ].join("\n"),
  );
  if (sent) return "sent";
  // A code that never arrived must not use up the hour's allowance.
  drop(sentBy, userId, now);
  drop(sentTo, address, now);
  return "failed";
}
