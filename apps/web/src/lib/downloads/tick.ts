/**
 * Copies the channel's download counts from Cloudflare every hour, and once at boot: a deploy
 * restarts the process, and with deploys more often than hourly the timer alone would never
 * fire. In pm2's first worker on the droplet only, so two workers do not pull the same hours.
 */
import "server-only";

import { every } from "@/lib/every";
import { ticksHere } from "@/lib/releases/tick";
import { onShutdown } from "@/lib/shutdown";

import { analyticsAccess } from "./cloudflare";
import { pullDownloads } from "./store";

const TICK_MS = 3_600_000;
const FAILURE = "downloads: could not copy the channel's counts from Cloudflare:";

const key = Symbol.for("spoken.downloads.tick");
type Holder = { [key]?: { stop: (waitMs?: number) => Promise<void> } };

export function ensureDownloadsTick(): void {
  if (!ticksHere() || !analyticsAccess()) return;
  const holder = globalThis as Holder;
  if (holder[key]) return;
  void pullDownloads().catch((error) => console.error(FAILURE, error));
  const tick = every(TICK_MS, FAILURE, () => pullDownloads());
  holder[key] = tick;
  onShutdown(() => tick.stop());
}
