/** What every generate route of the API does once it knows what was asked for: price it, or queue it. */
import "server-only";

import { readApiKey } from "@/lib/api-key";
import { requireSpeaker } from "@/lib/generation/authz";
import { estimatePlan, queuePlan, type Plan } from "@/lib/generation/batch-plan";
import { readPreference } from "@/lib/generation/preference";
import type { Provider } from "@/lib/generation/speakers/speaker";
import type { Source } from "@/lib/sections";

import type { TokenContext } from "./guard";

const MAX_LABEL = 100;
export const LABEL_ERROR = `label must be 1 to ${MAX_LABEL} characters`;

export function isLabel(value: unknown): value is string | undefined {
  return value === undefined || (typeof value === "string" && value.length >= 1 && value.length <= MAX_LABEL);
}

export async function generateAnswer({
  context: { lang, userId, tokenId },
  section,
  label = "API request",
  dryRun,
  derive,
}: {
  context: TokenContext;
  section: Source;
  label: string | undefined;
  dryRun: boolean;
  derive: (provider: Provider) => Promise<Plan | Response>;
}): Promise<Response> {
  if (dryRun) {
    const preference = await readPreference(userId, lang);
    const provider = preference.provider;
    const plan = await derive(provider);
    if (plan instanceof Response) return plan;
    // The providers estimatePlan prices: each job's own, else the preference's.
    const providers = [...new Set(plan.jobs.map((job) => job.provider ?? provider))];
    const [estimate, stored] = await Promise.all([
      estimatePlan(plan, preference, lang, provider),
      Promise.all(providers.map((key) => readApiKey(userId, key).catch(() => null))),
    ]);
    const missingKeys = providers.filter((_, i) => !stored[i]);
    // Each estimate counts a file once, so the totals are their sums.
    const priced = Object.values(estimate);
    return Response.json({
      dryRun: true,
      provider,
      files: priced.reduce((sum, one) => sum + one.files, 0),
      characters: priced.reduce((sum, one) => sum + one.characters, 0),
      matched: plan.matched,
      dropped: plan.dropped,
      unknown: plan.unknown,
      estimate,
      missingKeys,
    });
  }

  // Before planning: the plan depends on the provider (a pinned voice goes to fish.audio only
  // when it is not already the provider), and a missing key refuses before any planning work.
  const { provider, denied: noKey } = await requireSpeaker(userId, lang);
  if (noKey) return noKey;

  const plan = await derive(provider);
  if (plan instanceof Response) return plan;
  const result = await queuePlan({ plan, section, lang, userId, provider, label, tokenId });
  if (result instanceof Response) return result;
  return Response.json({ ...result, matched: plan.matched, dropped: plan.dropped, unknown: plan.unknown });
}
