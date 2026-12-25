/** Browser-safe: the page and the route both ask it. */
import { parseUploadName } from "@/lib/recordings/match";

export const MAX_OFFER_BYTES = 10 * 1024 * 1024;
export const MAX_OFFER_SECONDS = 180;
export const MAX_OFFER_PROMPT = 2000;
const MAX_OFFER_LINK = 500;
export const OFFERS_PER_DAY = 200;

/**
 * The share link, or null for anything else. Maintainers open it, so it goes to ElevenLabs only:
 * a user name in it could make another site read as elevenlabs.io.
 */
export function offerLink(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  const elevenLabs = url.hostname === "elevenlabs.io" || url.hostname.endsWith(".elevenlabs.io");
  if (url.protocol !== "https:" || !elevenLabs || url.username || url.password || url.port) return null;
  return url.href.length <= MAX_OFFER_LINK ? url.href : null;
}

export type Refusal = "format" | "unmatched" | "duplicate" | "size";

/** Files an archiver adds by itself, which nobody meant to send. */
const isClutter = (path: string) => path.split("/").some((part) => part === "__MACOSX" || part.startsWith("."));

export function fileRefusal(file: { path: string; size: number }): "format" | "size" | null {
  if (parseUploadName(file.path).format !== "mp3") return "format";
  return file.size > MAX_OFFER_BYTES ? "size" : null;
}

export function matchOffers<F extends { path: string; size: number }>(
  files: readonly F[],
  voices: readonly string[],
): { matched: { slot: string; file: F }[]; refused: { path: string; reason: Refusal }[] } {
  const byName = new Map(voices.map((voice) => [voice.toLowerCase(), voice]));
  const read = files
    .filter((file) => !isClutter(file.path))
    .map((file) => {
      const slot = byName.get(parseUploadName(file.path).stem);
      const wrong = fileRefusal(file);
      const reason: Refusal | null = wrong === "format" || slot ? wrong : "unmatched";
      return { file, slot, reason };
    });
  const named = new Map<string, number>();
  for (const { slot, reason } of read) if (slot && !reason) named.set(slot, (named.get(slot) ?? 0) + 1);

  const matched: { slot: string; file: F }[] = [];
  const refused: { path: string; reason: Refusal }[] = [];
  for (const { file, slot, reason } of read) {
    if (reason || !slot) refused.push({ path: file.path, reason: reason ?? "unmatched" });
    else if (named.get(slot)! > 1) refused.push({ path: file.path, reason: "duplicate" });
    else matched.push({ slot, file });
  }
  return { matched: matched.sort((a, b) => a.slot.localeCompare(b.slot)), refused };
}
