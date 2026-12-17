// The game's voice sets and the NPC type that reads each, which /barks can give a set the game
// names none for: a named NPC's own set, given a flavor of its own such as orc-male-thrall.
//
// SERVER ONLY. A set given its type here gets a bark for every clip it plays at once, from the
// clips' transcripts in npc_bark_clip, so its lines are on /barks to voice as soon as it is saved.

import "server-only";

import { inTransaction, query } from "@/lib/db";

/** The language the clips were transcribed in, and so the one a new set's barks are written in. */
const CLIP_LANG = "enUS";

export type BarkSet = {
  setId: number;
  /** 'orc-male-thrall', or null where neither the game nor /barks named one. */
  type: string | null;
  /** Given on /barks rather than by the game; an import never replaces it. */
  edited: boolean;
  clips: number;
  transcribed: number;
  /** How many creatures greet in the set, and the first few by name. */
  npcCount: number;
  npcs: { npcId: number; name: string | null }[];
};

export class BarkSetMissing extends Error {}
export class BarkTypeUnknown extends Error {}

type Row = Omit<BarkSet, "type"> & { race: string | null; gender: string | null; flavor: string | null };

export async function barkSets(): Promise<BarkSet[]> {
  const rows = await query<Row>(
    `select s."setId", s."race", s."gender", s."flavor", s."typeEdited" as "edited",
            cardinality(s."greeting" || s."farewell" || s."pissed") as "clips",
            (select count(*) from "npc_bark_clip" c
              where c."lang" = $1 and c."gameFile" = any(s."greeting" || s."farewell" || s."pissed"))::int
              as "transcribed",
            (select count(*) from "npc_bark_creature" c where c."setId" = s."setId")::int as "npcCount",
            coalesce((select json_agg(json_build_object('npcId', c."npcId", 'name', e."name") order by c."npcId")
                        from (select "npcId" from "npc_bark_creature" where "setId" = s."setId"
                               order by "npcId" limit 3) c
                        left join "entity_name" e on e."kind" = 'creature' and e."entityId" = c."npcId"::text
                         and e."lang" = $1 and e."isCurrent"), '[]') as "npcs"
       from "npc_bark_set" s
      order by s."race" is not null, s."setId"`,
    [CLIP_LANG],
  );
  return rows.map(({ race, gender, flavor, ...row }) => ({
    ...row,
    type: race && gender ? [race, gender, flavor].filter(Boolean).join("-") : null,
  }));
}

/**
 * Gives a set its type and writes a bark for each clip it plays that the type has none for, of
 * the kind the set plays it as. Returns how many barks were written. The type must be one the
 * roster knows: its race-gender, and its flavor among that race-gender's on /voices.
 */
export async function setBarkSetType(
  setId: number,
  type: { race: string; gender: string; flavor: string | null },
  editedBy: string,
): Promise<number> {
  return inTransaction(async (client) => {
    const known = await client.query(
      `select 1 from "gender" g
        where g."race" = $1 and g."gender" = $2
          and ($3::text is null or exists (
                select 1 from "flavor" f
                 where f."race" = $1 and (f."gender" is null or f."gender" = $2) and f."flavor" = $3))`,
      [type.race, type.gender, type.flavor],
    );
    if (known.rowCount === 0) {
      throw new BarkTypeUnknown(`${[type.race, type.gender, type.flavor].filter(Boolean).join("-")} is not a type on /voices`);
    }
    const updated = await client.query(
      `update "npc_bark_set" set "race" = $2, "gender" = $3, "flavor" = $4,
              "typeEdited" = true, "typeEditedBy" = $5
        where "setId" = $1`,
      [setId, type.race, type.gender, type.flavor, editedBy],
    );
    if (updated.rowCount === 0) throw new BarkSetMissing(`no voice set ${setId}`);
    // A clip two kinds of the set play is one bark, of its first kind, as the import keeps it.
    const written = await client.query(
      `insert into "npc_bark" ("gameFile", "race", "gender", "flavor", "kind", "lang", "version",
                               "isCurrent", "origin", "text", "originalText")
       select f."gameFile", $2, $3, $4, f."kind", $5, 1, true, 'extracted', c."text", c."text"
         from (select distinct on (u."gameFile") u."gameFile", u."kind"
                 from "npc_bark_set" s,
                      lateral (select g, 'greeting', 1 from unnest(s."greeting") g
                               union all select g, 'farewell', 2 from unnest(s."farewell") g
                               union all select g, 'pissed', 3 from unnest(s."pissed") g) u("gameFile", "kind", "rank")
                where s."setId" = $1
                order by u."gameFile", u."rank") f
         join "npc_bark_clip" c on c."gameFile" = f."gameFile" and c."lang" = $5
        where not exists (select 1 from "npc_bark" b
                           where b."gameFile" = f."gameFile" and b."race" = $2 and b."gender" = $3
                             and b."flavor" is not distinct from $4 and b."lang" = $5)`,
      [setId, type.race, type.gender, type.flavor, CLIP_LANG],
    );
    return written.rowCount ?? 0;
  });
}
