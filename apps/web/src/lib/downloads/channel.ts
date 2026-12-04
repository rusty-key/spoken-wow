/**
 * The Manager channel's index (index-v2.json), read for the paths worth counting: Spoken's zips,
 * named by sha256 alone, and what each one is. The signature is not checked: nothing is installed
 * from it, and a forged index could only mislabel a count.
 */
import "server-only";

import { CHANNEL_URL } from "./cloudflare";

/** A zip's path on the channel and its label, such as "spoken 3.13.2". */
export type ChannelZip = { path: string; label: string };

type Index = { addons?: Record<string, { version?: unknown; sha256?: unknown }[]> };

const SHA = /^[0-9a-f]{64}$/;

export function zipsOf(index: Index): ChannelZip[] {
  const out: ChannelZip[] = [];
  for (const [product, copies] of Object.entries(index.addons ?? {})) {
    if (!Array.isArray(copies)) continue;
    for (const copy of copies) {
      if (typeof copy?.sha256 !== "string" || !SHA.test(copy.sha256) || typeof copy.version !== "string") continue;
      out.push({ path: `/blobs/${copy.sha256}`, label: `${product} ${copy.version}` });
    }
  }
  return out;
}

export async function channelZips(fetchImpl: typeof fetch = fetch): Promise<ChannelZip[]> {
  const res = await fetchImpl(`${CHANNEL_URL}index-v2.json`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`channel index: HTTP ${res.status}`);
  const envelope = (await res.json()) as { signed?: unknown };
  if (typeof envelope.signed !== "string") throw new Error("channel index: not a signed envelope");
  return zipsOf(JSON.parse(envelope.signed) as Index);
}
