/**
 * Proof that a voice actor reads an address other than their account's before the agreement
 * names it: the contract sends notices there, so a typo or somebody else's address must not get in.
 *
 * The code is an HMAC of person, address and time, so nothing is stored.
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

/** Per worker: two workers allow twice this, which still stops a script. */
const sentBy = new Map<string, number[]>();

/** Eight digits: with no stored count of wrong tries, guessing 10^8 in half an hour is out of reach. */
function codeFor(userId: string, email: string, window: number): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET must be set to sign agreement email codes");
  const digest = createHmac("sha256", secret).update(`agreement-email:${userId}:${email}:${window}`).digest();
  return String(digest.readUInt32BE(0) % 100_000_000).padStart(8, "0");
}

export function emailCodeMatches(userId: string, email: string, code: unknown, now = Date.now()): boolean {
  const address = normalEmail(email);
  const typed = typeof code === "string" ? code.replace(/\D/g, "") : "";
  if (!address || typed.length !== 8) return false;
  const window = Math.floor(now / WINDOW_MS);
  return [window, window - 1].some((w) => timingSafeEqual(Buffer.from(codeFor(userId, address, w)), Buffer.from(typed)));
}

export async function sendEmailCode(
  userId: string,
  email: string,
  now = Date.now(),
): Promise<"sent" | "limited" | "invalid" | "failed"> {
  const address = normalEmail(email);
  if (!address) return "invalid";
  const recent = (sentBy.get(userId) ?? []).filter((at) => at > now - HOUR_MS);
  if (recent.length >= CODES_PER_HOUR) return "limited";
  sentBy.set(userId, [...recent, now]);

  const code = codeFor(userId, address, Math.floor(now / WINDOW_MS));
  const sent = await sendEmail(
    address,
    `Your code for the voice actor agreement: ${code}`,
    [
      `Your code is ${code}.`,
      "",
      `Enter it on the agreement page to have this address named in your voice actor agreement. It works for ${CODE_MINUTES} minutes.`,
      "",
      "If you did not ask for it, ignore this email.",
    ].join("\n"),
  );
  return sent ? "sent" : "failed";
}
