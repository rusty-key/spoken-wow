import "server-only";

import type { Game } from "@/lib/game";
import { isLang, type Lang } from "@/lib/lang";
import { observedFrom, resolveNpc } from "@/lib/npc/resolve";
import { getResolutions, getResolutionsById, resolutionKey, type NpcRowKind } from "@/lib/npc/store";
import type { Roster } from "@/lib/voices/roster";

import { observationMeta, type Contribution } from "./store";
import { idOnlyResolution, npcSummaryFrom, resolveMissing, type NpcSummary } from "./triage";

/**
 * Who each row's NPC is, by contribution id. An entry whose fields are null was looked up and has no
 * race to assign; a missing one named no NPC. Every row must be in `roster`'s language, or it is
 * offered another language's flavors.
 */
export async function npcSummaries(
  game: Game,
  contributions: Contribution[],
  roster: Roster,
): Promise<Record<number, NpcSummary>> {
  const found: Record<number, NpcSummary> = {};

  // `build` and a moderator-chosen kind are columns of their own; observationMeta puts both back.
  const observed = contributions.map((row) => ({
    row,
    observed: observedFrom(observationMeta(row)),
  }));

  // Batched: a read per row costs the queue a round trip each, and one bad npcId would fail them all.
  const keys: { npcKind: NpcRowKind; npcId: number }[] = [];
  for (const { observed: o } of observed) {
    if (o.npcKind !== null && o.npcId !== null) keys.push({ npcKind: o.npcKind, npcId: o.npcId });
  }
  const resolutions = await getResolutions(game, keys);

  // The oldest submissions name an id without a kind, which may still resolve unambiguously.
  const idOnlyIds = [...new Set(
    observed
      .filter(({ observed: o }) => o.npcKind === null && o.npcId !== null)
      .map(({ observed: o }) => o.npcId as number),
  )];
  const idOnly = await getResolutionsById(game, idOnlyIds);

  // Rows from before intake resolved NPCs are resolved here, once, and stored. A key already answered
  // is left alone, a moderator's above all. By key, or two rows of one NPC would race two upserts.
  const toResolve = new Map<string, { observed: (typeof observed)[number]["observed"]; lang: Lang | null }>();
  for (const { row, observed: o } of observed) {
    if (o.npcKind === null || o.npcId === null) continue;
    const key = resolutionKey(o.npcKind, o.npcId);
    if (!resolutions.has(key) && !toResolve.has(key)) toResolve.set(key, { observed: o, lang: isLang(row.locale) ? row.locale : null });
  }
  // One NPC that fails to resolve must not fail the whole queue.
  const newlyResolved = await resolveMissing(toResolve, (entry) => resolveNpc(game, entry.observed, entry.lang));
  for (const [key, resolution] of newlyResolved) {
    resolutions.set(key, resolution);
  }

  for (const { row, observed: o } of observed) {
    // A kind-less row still has an id and a name to show.
    if (o.npcId === null) continue;

    // Without a kind there is no key into `resolutions`: take what the id's rows agree on, or report a conflict.
    const lookup =
      o.npcKind !== null
        ? { resolution: resolutions.get(resolutionKey(o.npcKind, o.npcId)), conflict: [] }
        : idOnlyResolution(idOnly.get(o.npcId));
    found[row.id] = npcSummaryFrom(
      roster,
      { npcKind: o.npcKind, npcId: o.npcId, npcName: o.npcName },
      lookup.resolution,
      lookup.conflict,
    );
  }

  return found;
}
