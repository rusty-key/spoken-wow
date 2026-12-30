/**
 * How many regenerations may be in flight at once.
 *
 * ElevenLabs limits concurrent requests per plan and per model family, and publishes the
 * numbers. This turns the tier the account reports and the model in force into a budget, so
 * the answer comes from the account rather than from a constant somebody tuned once.
 *
 * Pure, and it must stay that way: nothing here may import anything that touches the network
 * or the disk, so this can be reasoned about - and tested - without an account.
 */
export type ModelFamily = "flash" | "standard";

/**
 * Flash gets its own, higher limits. Everything else - multilingual v2, v3 and turbo - takes
 * the standard column.
 *
 * Turbo sits here rather than with flash because the published table names only flash in the
 * higher column. Being wrong towards flash costs a wave of 429s and a halved budget; being
 * wrong towards standard costs some time. The cheaper mistake is the one to make.
 */
export function familyOf(modelId: string): ModelFamily {
  return modelId.includes("flash") ? "flash" : "standard";
}

const LIMITS: Record<string, Record<ModelFamily, number>> = {
  free: { standard: 2, flash: 4 },
  starter: { standard: 3, flash: 6 },
  creator: { standard: 5, flash: 10 },
  pro: { standard: 10, flash: 20 },
  scale: { standard: 15, flash: 30 },
  // What the account API calls the Scale plan. Without it a Scale account gets the free limit.
  growing_business: { standard: 15, flash: 30 },
  business: { standard: 15, flash: 30 },
  // The docs say "elevated" rather than a number. Business is the highest figure they do
  // publish, and the cool-down below turns an over-estimate into a slower batch, not a
  // failed one.
  enterprise: { standard: 15, flash: 30 },
};

const limitsOf = (tier: string) => LIMITS[tier.trim().toLowerCase()];

/** Whether the table has this tier, so a caller can report one that is about to get the free limit. */
export const isKnownTier = (tier: string): boolean => limitsOf(tier) !== undefined;

/**
 * The published limit for a tier, or the smallest one.
 *
 * A tier this does not recognise is the free limit, not the highest: the page is expected to
 * work with no ElevenLabs key at all, and discovering a missing plan must not be the moment
 * the code is at its most aggressive. `tier` is upstream text, so it is matched loosely.
 */
export function tierLimit(tier: string | null, family: ModelFamily): number {
  if (!tier) return 2;
  const known = limitsOf(tier);
  if (!known) return 2;
  return known[family];
}

/**
 * The limit, less one slot held back for interactive work.
 *
 * Without the reserve a running batch would fill the plan and the single-line Regenerate
 * button - and the pronunciation previews on /lexicon - would sit behind it collecting 429s.
 */
export function budgetFor(tier: string | null, modelId: string): number {
  return Math.max(1, tierLimit(tier, familyOf(modelId)) - 1);
}

/**
 * Connections held for something other than a job in flight.
 *
 * The leader keeps one checked out for as long as it leads (1), a poll of `snapshot()` opens
 * two queries at once (2), better-auth resolves a session out of the same pool on every
 * request (1), and the single-line Regenerate button holds its own file lock and version
 * transaction simultaneously, the same two connections a queued job holds (2). 1 + 2 + 1 + 2
 * is six: room for all four to happen at once while a batch is running at the clamped budget,
 * which is the point of the reserve.
 */
export const POOL_RESERVE = 6;

/**
 * The plan's budget, capped at what the connection pool can actually serve.
 *
 * Each job in flight holds two clients at once: the per-file advisory lock in lock.ts for the
 * length of the ElevenLabs call, and a second one inside it for the transaction that marks
 * the new version current. A budget above `(max - reserve) / 2` therefore fills the pool with
 * jobs that are all waiting on connections none of them will release - a deadlock the process
 * does not recover from, since better-auth shares the pool and HTTP stops being served too.
 *
 * Derived from the pool's configured maximum rather than written down as a number, so raising
 * one without the other cannot quietly reintroduce that.
 */
export function clampToPool(budget: number, poolMax: number): number {
  return Math.max(1, Math.min(budget, Math.floor((poolMax - POOL_RESERVE) / 2)));
}

export const COOL_DOWN_MS = 60_000;

/**
 * The budget, halved while a rate limit is recent.
 *
 * A 429 means the published number is wrong for right now, whatever the table says - another
 * process on the same key, or a limit that has moved. Backing off and staying backed off for
 * a minute is the circuit breaker ElevenLabs recommends in place of retrying into a wall.
 */
export function afterRateLimit(
  budget: number,
  rateLimitedAt: number | null,
  now: number,
): number {
  if (rateLimitedAt === null || now - rateLimitedAt > COOL_DOWN_MS) return budget;
  return Math.max(1, Math.floor(budget / 2));
}

/** A lane as pickLane sees it: what it has in flight, and what its key allows. */
export type LaneLoad = { key: string; running: number; width: number };

/**
 * Which lane gets the next free slot, or null for none.
 *
 * The lane least full for its own width, so lanes that could all use more share the pool cap
 * evenly, and ties go to the lane listed first, which is the queue that has waited longest.
 * A lane at its width gets nothing more even when the cap has room: past its width a key
 * only earns 429s, so an empty slot is the cheaper outcome.
 */
export function pickLane(lanes: readonly LaneLoad[], inFlight: number, cap: number): string | null {
  if (inFlight >= cap) return null;
  let best: LaneLoad | null = null;
  for (const lane of lanes) {
    if (lane.running >= lane.width) continue;
    if (!best || lane.running / lane.width < best.running / best.width) best = lane;
  }
  return best?.key ?? null;
}

/**
 * How many owners' queues drain at once when nothing says otherwise.
 *
 * Three because the pool cap of twelve then leaves each of them four, which is a creator
 * plan's whole budget; more queues than that would spread the cap too thin to keep any key
 * busy.
 */
export const DEFAULT_MAX_ACTIVE = 3;

/**
 * QUEUE_MAX_ACTIVE, read strictly.
 *
 * Takes the raw string rather than reading the environment itself, so this module stays pure.
 * Anything but a whole number of at least one is the default: a typo in app.env must not be
 * the thing that stops every queue, or lets them all run at once.
 */
export function maxActiveFrom(raw: string | undefined): number {
  const text = raw?.trim() ?? "";
  if (!/^\d+$/.test(text)) return DEFAULT_MAX_ACTIVE;
  const value = Number(text);
  return value >= 1 ? value : DEFAULT_MAX_ACTIVE;
}
