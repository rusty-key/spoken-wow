import "server-only";

import type { Game } from "@/lib/game";
import { isLang, type Lang } from "@/lib/lang";
import { observedFrom, resolveNpc } from "@/lib/npc/resolve";
import { getResolutions, getResolutionsById, resolutionKey, type NpcRowKind } from "@/lib/npc/store";
import type { Roster } from "@/lib/voices/roster";

import { observationMeta, type Contribution } from "./store";
import { idOnlyResolution, npcSummaryFrom, resolveMissing, type NpcSummary } from "./triage";

/**
 * Who the corpus, the client or a moderator believes each row's NPC to be.
 *
 * Keyed on the contribution id, not the (kind, id) pair, because that is what the table already
 * indexes rows by; the underlying resolution is still shared across every contribution that
 * names the same NPC, which is the whole point of resolveNpc writing through to it.
 *
 * A row present with `npc` set but every field null is meaningful, not absent: it says a
 * moderator or the resolver looked and found no race to assign (a narrator, say). Absent
 * entirely means the envelope never named an NPC at all -- places and readables never do, and a
 * quests envelope keyed on quest+event rather than npc doesn't either.
 *
 * `roster` must be the language of every row: a row of another team's would be offered this
 * team's flavors.
 */
export async function npcSummaries(
  game: Game,
  contributions: Contribution[],
  roster: Roster,
): Promise<Record<number, NpcSummary>> {
  const found: Record<number, NpcSummary> = {};

  // build and a moderator-chosen kind are columns of their own on a stored contribution, not
  // part of `meta` -- observationMeta puts both back, the same way accept and the export do.
  const observed = contributions.map((row) => ({
    row,
    observed: observedFrom(observationMeta(row)),
  }));

  // One query for every row's NPC, not one per row -- getResolutions is exactly what the
  // export already uses to do this, and a per-row getResolution here used to mean the whole
  // moderator queue issued one round trip per contribution (and, worse, that any single
  // poisoned npcId -- see resolve.ts's digits() -- would throw inside this Promise.all and
  // 500 the entire page).
  const keys: { npcKind: NpcRowKind; npcId: number }[] = [];
  for (const { observed: o } of observed) {
    if (o.npcKind !== null && o.npcId !== null) keys.push({ npcKind: o.npcKind, npcId: o.npcId });
  }
  const resolutions = await getResolutions(game, keys);

  // A kind-less envelope (no `kind`, only ever true of the addon's oldest submissions -- see
  // observedFrom) still names an id, and that id may resolve unambiguously even without a kind:
  // getResolutionsById below is one query for every such id, not one per row, matching the
  // discipline getResolutions already keeps for keyed rows.
  const idOnlyIds = [...new Set(
    observed
      .filter(({ observed: o }) => o.npcKind === null && o.npcId !== null)
      .map(({ observed: o }) => o.npcId as number),
  )];
  const idOnly = await getResolutionsById(game, idOnlyIds);

  // An NPC the batch read found nothing for is still resolvable, not merely displayable: an
  // envelope this old predates resolveNpc being called at intake at all (the three real rows
  // this table was designed against are exactly this -- filed before the addon reported `kind`
  // or `model`). Resolving them now, once, is what lets a corpus hit surface instead of a blank
  // "none" forever, and it persists a row a moderator's override can then rank against. Kept off
  // the path entirely for a key already in `resolutions` -- resolveNpc would just re-read that
  // same row back, and a row already answered (not least a moderator's own) must never be
  // touched here. Deduplicated by key first: two of the three real rows name the same NPC, and
  // without this, resolving them in the same Promise.all would race two upserts for one row.
  const toResolve = new Map<string, { observed: (typeof observed)[number]["observed"]; lang: Lang | null }>();
  for (const { row, observed: o } of observed) {
    if (o.npcKind === null || o.npcId === null) continue;
    const key = resolutionKey(o.npcKind, o.npcId);
    if (!resolutions.has(key) && !toResolve.has(key)) toResolve.set(key, { observed: o, lang: isLang(row.locale) ? row.locale : null });
  }
  // resolveMissing tolerates a single resolveNpc call throwing (a DB blip, pool exhaustion)
  // rather than letting it reject this whole render -- one unresolved row must never 500 the
  // entire queue for every collaborator, the same principle the intake route already follows
  // for the same call.
  const newlyResolved = await resolveMissing(toResolve, (entry) => resolveNpc(game, entry.observed, entry.lang));
  for (const [key, resolution] of newlyResolved) {
    resolutions.set(key, resolution);
  }

  for (const { row, observed: o } of observed) {
    // No npc named at all -- places, readables, or a quest keyed on quest+event -- is the one case
    // with nothing to show; a kind-less envelope (o.npcKind === null) still has an id and a
    // name and gets a summary too, npcSummaryFrom's own reason for allowing a null npcKind.
    if (o.npcId === null) continue;

    // A kind-less observation can never be a key into `resolutions` (getResolutions and the
    // resolve loop above both require a kind), but it may still land on exactly one row of
    // `idOnly` -- idOnlyResolution uses the answer the rows agree on, or reports a conflict for
    // the moderator to settle rather than guessing between two kinds.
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
