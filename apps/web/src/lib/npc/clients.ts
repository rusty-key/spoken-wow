/**
 * Which game clients an NPC is in, for /npcs's client filter. Derived, not stored: one NPC id
 * lives on in every later client, often redrawn (Lady Sylvanas Windrunner is a night elf in TBC
 * Anniversary and a skybourne elf in Forever), so no single report says where it is, and
 * npc."build" stops changing once an NPC is split by body.
 *
 * An NPC is in every client a contribution naming it came from, and in Era and Forever when the
 * Classic extract (vmangos) names it, since both carry that world. With neither, it is in the
 * focus bin and no single family.
 */
import { CLIENT_FAMILIES, clientOf, type ClientFamily } from "@/lib/contributions/client";
import { db } from "@/lib/db";

import { NPC_ROW_KINDS } from "./npc";
import { resolutionKey, type NpcRowKind } from "./store";

const EXTRACT_FAMILIES: readonly ClientFamily[] = ["era", "forever"];

type Seen = { npcKind: NpcRowKind; npcId: number; version: string | null };

export async function listNpcClients(): Promise<Map<string, ClientFamily[]>> {
  // Versions rather than families, so the version table stays in clientOf alone.
  const { rows } = await db().query<Seen>(
    `select distinct c."meta"->>'kind' as "npcKind",
                     substring(c."meta"->>'npc' from '^(\\d{1,9}) ')::int as "npcId",
                     split_part(c."build", '/', 1) as "version"
       from "contribution" c
      where c."meta"->>'kind' = any($1::text[]) and c."meta"->>'npc' ~ '^\\d{1,9} '
     union
     select distinct e."kind", e."entityId"::int, null
       from "entity_name" e
      where e."origin" = 'extracted' and e."kind" = any($1::text[]) and e."entityId" ~ '^\\d{1,9}$'`,
    [NPC_ROW_KINDS],
  );

  const families = new Map<string, Set<ClientFamily>>();
  for (const { npcKind, npcId, version } of rows) {
    const client = version === null ? null : clientOf(version);
    const found = !client ? EXTRACT_FAMILIES : client.version === null ? [] : [client.family];
    if (found.length === 0) continue;
    const key = resolutionKey(npcKind, npcId);
    const set = families.get(key) ?? new Set();
    for (const family of found) set.add(family);
    families.set(key, set);
  }
  // In CLIENT_FAMILIES's order, so a list reads the same on every load.
  return new Map([...families].map(([key, set]) => [key, CLIENT_FAMILIES.filter((family) => set.has(family))]));
}
