/**
 * Copies the channel's download counts from Cloudflare every hour, and once at boot: a deploy
 * restarts the process, and with deploys more often than hourly the timer alone would never
 * fire.
 */
import "server-only";

import { every } from "@/lib/every";
import { ticksHere } from "@/lib/releases/droplet";
import { onShutdown } from "@/lib/shutdown";

import { analyticsAccess } from "./cloudflare";
import { HOUR_MS, pullDownloads } from "./store";

const key = Symbol.for("spoken.downloads.tick");
type Holder = { [key]?: { stop: (waitMs?: number) => Promise<void> } };

export function ensureDownloadsTick(): void {
  const access = analyticsAccess();
  if (!ticksHere() || !access) return;
  const holder = globalThis as Holder;
  if (holder[key]) return;
  const tick = every(HOUR_MS, "downloads: could not copy the channel's counts from Cloudflare:", () => pullDownloads(access), { now: true });
  holder[key] = tick;
  onShutdown(() => tick.stop());
}
