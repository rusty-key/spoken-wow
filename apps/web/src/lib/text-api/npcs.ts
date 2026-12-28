import "server-only";

import { resolutionKey, type NpcResolution } from "@/lib/npc/store";

export type NpcItem = {
  id: string;
  name: string | null;
  race: string | null;
  gender: string | null;
  flavor: string | null;
  /** The global direction, the site admin's. */
  direction: string | null;
  /** The token's language's own, over the global one. */
  languageDirection: string | null;
};

export function npcItem(npc: NpcResolution, own: Map<string, string>): NpcItem {
  const id = resolutionKey(npc.npcKind, npc.npcId);
  return {
    id,
    name: npc.npcName,
    race: npc.race,
    gender: npc.gender,
    flavor: npc.flavor,
    direction: npc.direction ?? null,
    languageDirection: own.get(id) ?? null,
  };
}
