/**
 * Which game clients an NPC is in, for /npcs's client filter. One NPC id lives on in every later
 * client, often redrawn, so no single report says where it is.
 *
 *   * What the Classic extract (vmangos) has is in Era and Forever, which both carry that world.
 *   * An NPC is also in every client a player sent it from (npc_client, migration 0181).
 *   * With neither, it is in the focus bin and in no single family.
 */
import { CLIENT_FAMILIES, clientOf, EXTRACT_FAMILIES, reportedVersion, type ClientFamily } from "@/lib/contributions/client";
import { db } from "@/lib/db";
import { DEFAULT_GAME, type Game } from "@/lib/game";
import { tableOf } from "@/lib/tables";

import { observedFrom } from "./resolve";
import { resolutionKey, type NpcRowKind } from "./store";

type NpcVersion = { npcKind: NpcRowKind; npcId: number; version: string };

/**
 * Records the client each envelope's NPC was seen in; a meta carries its `build`, as observedFrom
 * reads it. Called at intake for every line, because one the corpus already has is dropped, and a
 * copy of a waiting contribution keeps its first sender's build.
 */
export async function recordNpcClients(game: Game, metas: readonly Record<string, string>[]): Promise<void> {
  // Retail is one client, with nothing to tell apart.
  if (game !== DEFAULT_GAME) return;
  const seen = new Map<string, NpcVersion>();
  for (const meta of metas) {
    // The import says Forever whatever page it read.
    if (meta.from === "wowhead") continue;
    const { npcKind, npcId, build } = observedFrom(meta);
    const version = reportedVersion(build);
    if (npcKind && npcId !== null && version) {
      seen.set(`${resolutionKey(npcKind, npcId)}|${version}`, { npcKind, npcId, version });
    }
  }
  if (seen.size === 0) return;
  // Sorted because two players' files hold the same NPCs in different orders, and would deadlock.
  const rows = [...seen].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row);
  await db().query(
    `insert into "npc_client" as c ("npcKind", "npcId", "version")
     select s."npcKind", s."npcId", s."version"
       from unnest($1::text[], $2::int[], $3::text[]) as s ("npcKind", "npcId", "version")
      -- Most of a file is recorded already, and a conflict locks and rewrites its row regardless.
      where not exists (select 1 from "npc_client" k
                         where k."npcKind" = s."npcKind" and k."npcId" = s."npcId"
                           and k."version" = s."version" and not k."seeded")
     on conflict ("npcKind", "npcId", "version") do update set "seeded" = false where c."seeded"`,
    [rows.map((row) => row.npcKind), rows.map((row) => row.npcId), rows.map((row) => row.version)],
  );
}

/** The clients of every NPC something is known of, by resolutionKey. */
export async function listNpcClients(game: Game): Promise<Map<string, ClientFamily[]>> {
  if (game !== DEFAULT_GAME) return new Map();
  // The extract is read off its own speakers. An 'extracted' entity_name is no proof, since accepting
  // a contribution writes one too, and a moderator's answer replaces an npc row's 'corpus'.
  const { rows } = await db().query<Omit<NpcVersion, "version"> & { version: string | null }>(
    `select "npcKind", "npcId", "version" from "npc_client"
     union all
     select distinct "npcType", "npcId", null from ${tableOf(game, "quest_line_speaker")}
      where "contributionId" is null and "addedBy" is null`,
  );
  const found = new Map<string, Set<ClientFamily>>();
  for (const { npcKind, npcId, version } of rows) {
    const key = resolutionKey(npcKind, npcId);
    const families = found.get(key) ?? new Set();
    for (const family of version === null ? EXTRACT_FAMILIES : [clientOf(version).family]) families.add(family);
    found.set(key, families);
  }
  return new Map([...found].map(([key, families]) => [key, CLIENT_FAMILIES.filter((family) => families.has(family))]));
}
