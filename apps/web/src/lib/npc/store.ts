/**
 * The only module that knows the npc table's column names, as lib/contributions/store.ts is for
 * contributions. One row per NPC, read for every line it speaks (migration 0070); its name is
 * per language, in entity_name.
 *
 * Every read and write takes the kind as well as the id. The pair is the key, because the two
 * id spaces overlap and a bare id would merge a Stormwind City Guard with a Wanted Poster.
 */
import { db } from "@/lib/db";
import type { Game } from "@/lib/game";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { saveName } from "@/lib/names/store";
import { tableOf } from "@/lib/tables";
import { gameOf, queryAs, readAs } from "@/lib/teams/store";

// Defined in npc.ts, which is free of node imports -- see its own docstring for why that
// split exists (ContributionTable.tsx, a client component, needs PROVENANCES as a value, and
// importing one out of a module that reaches for `@/lib/db` fails the client build). Imported
// (not just re-exported) so this file can still use them as it always did, and re-exported so
// every existing import of these from this module keeps working unchanged.
import {
  INT32_MAX, NPC_KINDS, NPC_ROW_KINDS, PROVENANCES, isProvenance, type NpcKind, type NpcRowKind, type Provenance, type Sex,
} from "./npc";

export { NPC_KINDS, NPC_ROW_KINDS, PROVENANCES, isProvenance };
export type { NpcKind, NpcRowKind, Provenance };

export type NpcResolution = {
  npcKind: NpcRowKind;
  npcId: number;
  /** English where English names it, otherwise whichever language does. */
  npcName: string | null;
  /** The language npcName is in. Optional because tests build a resolution by hand. */
  npcNameLang?: string | null;
  race: string | null;
  gender: string | null;
  flavor: string | null;
  provenance: Provenance;
  confirmed: boolean;
  /** A moderator's answer flagged for a later look (migration 0054). Still confirmed. */
  doubtful: boolean;
  modelFileId: number | null;
  sex: number | null;
  creatureType: string | null;
  build: string | null;
  note: string | null;
  resolvedBy: string | null;
  /** Bracketed. Every read carries it; optional because tests build a resolution by hand. */
  direction?: string | null;
  /** Its English name, where listResolutions was asked for it. */
  englishName?: string | null;
  updatedAt: string;
};

/**
 * A column of an NPC's shown name: `lang`'s (an SQL expression) where it has one, else English's,
 * else any.
 */
const nameIn = (game: Game, lang: string, column: "name" | "lang") => `(select e."${column}" from ${tableOf(game, "entity_name")} e
                where e."kind" = n."npcKind" and e."entityId" = n."npcId"::text and e."isCurrent"
                order by e."lang" <> ${lang}, e."lang" <> '${BASE_LANG}', e."lang" limit 1)`;

const columnsIn = (game: Game, lang: string) => `n."npcKind", n."npcId", ${nameIn(game, lang, "name")} as "npcName",
                 ${nameIn(game, lang, "lang")} as "npcNameLang", n."race", n."gender", n."flavor",
                 n."provenance", n."confirmed", n."doubtful", n."modelFileId", n."sex",
                 n."creatureType", n."build", n."note", n."resolvedBy", n."direction", n."updatedAt"::text`;

const columns = (game: Game) => columnsIn(game, `'${BASE_LANG}'`);

/** Named in `lang` where it has a name there, else in English. */
export async function getResolution(
  game: Game,
  kind: NpcRowKind,
  npcId: number,
  lang: Lang = BASE_LANG,
): Promise<NpcResolution | null> {
  const { rows } = await db().query<NpcResolution>(
    `select ${columnsIn(game, "$3")} from ${tableOf(game, "npc")} n where n."npcKind" = $1 and n."npcId" = $2`,
    [kind, npcId, lang],
  );
  return rows[0] ?? null;
}

// Provenance is a rank, not a set of equally-trusted labels: a submission carrying less
// information must never erase one carrying more. `moderator` outranks everything because a
// person decided; `corpus` outranks `client` because it is exact, flavor included; `display`
// sits between them, because it is the game's own voice set for the appearance the player saw
// and so beats a model guess, but the corpus is the older authority for every NPC it carries;
// `client` outranks `none` because a mapped model id is still an observation where a bare
// envelope is none at all. The ranks are npc_provenance_rank (migration 0070), which must change
// with the npc_provenance_check constraint.

/**
 * `nameLang` is the language `npcName` is in, English unless said otherwise: a contribution's
 * NPC is named in the client's language, and saving that as English would show it on every
 * English page.
 */
export async function upsertResolution(
  game: Game,
  input: Omit<NpcResolution, "updatedAt" | "direction"> & { nameLang?: Lang },
): Promise<NpcResolution> {
  // The `where` compares ranks rather than special-casing `moderator`: without it, a `none`
  // write from an older addon that sends no model at all would wipe a `client` or `corpus`
  // row's race back to null, and `client` would freely overwrite `corpus`'s exact answer.
  // Equal rank still updates (`>=`), so a fresh corpus read can refresh a name and a second
  // moderator edit still lands. An answer identical to the stored one is skipped, so it leaves
  // updatedAt, and with it every catalogue's stamp, alone. A skipped update returns no row -- `do update ... where` makes
  // the row a no-op, not a match failure -- so the read-back below is what keeps this
  // function's return type honest in that case.
  await db().query(
    `insert into ${tableOf(game, "npc")} as n
       ("npcKind", "npcId", "race", "gender", "flavor", "provenance", "confirmed",
        "doubtful", "modelFileId", "sex", "creatureType", "build", "note", "resolvedBy")
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     on conflict ("npcKind", "npcId") do update
       set "race" = excluded."race",
           "gender" = excluded."gender",
           "flavor" = excluded."flavor",
           "provenance" = excluded."provenance",
           "confirmed" = excluded."confirmed",
           "doubtful" = excluded."doubtful",
           "modelFileId" = excluded."modelFileId",
           "sex" = excluded."sex",
           "creatureType" = excluded."creatureType",
           "build" = excluded."build",
           "note" = excluded."note",
           "resolvedBy" = excluded."resolvedBy",
           "updatedAt" = now()
       where "npc_provenance_rank"(n."provenance") <= "npc_provenance_rank"(excluded."provenance")
         and (n."race", n."gender", n."flavor", n."provenance", n."confirmed", n."doubtful",
              n."modelFileId", n."sex", n."creatureType", n."build", n."note", n."resolvedBy")
             is distinct from
             (excluded."race", excluded."gender", excluded."flavor", excluded."provenance",
              excluded."confirmed", excluded."doubtful", excluded."modelFileId", excluded."sex",
              excluded."creatureType", excluded."build", excluded."note", excluded."resolvedBy")`,
    [
      input.npcKind, input.npcId, input.race, input.gender, input.flavor,
      input.provenance, input.confirmed, input.doubtful, input.modelFileId, input.sex, input.creatureType,
      input.build, input.note, input.resolvedBy,
    ],
  );
  if (input.npcName?.trim()) {
    await nameIfUnnamed(game, input.npcKind, input.npcId, input.npcName.trim(), input.nameLang ?? BASE_LANG);
  }

  // Read back either way: a write the `where` turned into a no-op means the row on disk
  // outranks this submission or already is it, and that row is the answer.
  const stored = await getResolution(game, input.npcKind, input.npcId);
  if (!stored) throw new Error(`upsertResolution: no row for ${input.npcKind}/${input.npcId}`);
  return stored;
}

/**
 * Apart from upsertResolution because a direction is no answer to who the NPC is: no provenance
 * outranks it and a corpus refresh must not clear it. Leaves updatedAt alone: every catalogue's
 * stamp reads it, and no catalogue carries directions.
 */
export async function setDirection(
  game: Game,
  kind: NpcRowKind,
  npcId: number,
  direction: string | null,
): Promise<void> {
  await db().query(`update ${tableOf(game, "npc")} set "direction" = $3 where "npcKind" = $1 and "npcId" = $2`, [
    kind,
    npcId,
    direction,
  ]);
}

type DirectionRow = { npcKind: NpcRowKind; npcId: number; direction: string };

function byNpc(rows: DirectionRow[]): Map<string, string> {
  return new Map(rows.map((row) => [resolutionKey(row.npcKind, row.npcId), row.direction]));
}

/** The global direction of each of the game's NPCs, keyed by resolutionKey. */
export async function listDirections(game: Game): Promise<Map<string, string>> {
  const { rows } = await db().query<DirectionRow>(
    `select "npcKind", "npcId", "direction" from ${tableOf(game, "npc")} where "direction" is not null`,
  );
  return byNpc(rows);
}

/** The reading team's own directions in `lang`, keyed by resolutionKey. */
export async function listLanguageDirections(lang: Lang): Promise<Map<string, string>> {
  const game = await gameOf(lang);
  return byNpc(
    await readAs<DirectionRow>(
      lang,
      `select "npcKind", "npcId", "direction" from ${tableOf(game, "npc_direction_locale")} where "lang" = $1`,
      [lang],
    ),
  );
}

/** Each NPC's direction as `lang` voices it: the language's own, else the global one. */
export async function directionsIn(lang: Lang): Promise<Map<string, string>> {
  const game = await gameOf(lang);
  if (lang === BASE_LANG) return listDirections(game);
  const [global, own] = await Promise.all([listDirections(game), listLanguageDirections(lang)]);
  return new Map([...global, ...own]);
}

/** The acting team's direction for an NPC in `lang`; null clears it back to the global one. */
export async function setLanguageDirection(
  kind: NpcRowKind,
  npcId: number,
  lang: Lang,
  direction: string | null,
  updatedBy: string,
): Promise<void> {
  const game = await gameOf(lang);
  if (direction === null) {
    await queryAs(
      lang,
      `delete from ${tableOf(game, "npc_direction_locale")} where "lang" = $1 and "npcKind" = $2 and "npcId" = $3`,
      [lang, kind, npcId],
    );
    return;
  }
  await queryAs(
    lang,
    `insert into ${tableOf(game, "npc_direction_locale")} ("lang", "npcKind", "npcId", "direction", "updatedBy")
     values ($1, $2, $3, $4, $5)
     on conflict ("teamId", "lang", "npcKind", "npcId") do update
        set "direction" = excluded."direction", "updatedAt" = now(), "updatedBy" = excluded."updatedBy"`,
    [lang, kind, npcId, direction, updatedBy],
  );
}

/**
 * A moderator's name for an NPC, over whatever is there, in `lang`: the language their rights
 * were checked in, English included.
 */
export async function renameNpc(kind: NpcRowKind, npcId: number, name: string, editedBy: string, lang: Lang): Promise<void> {
  await saveName({ kind, entityId: String(npcId), lang, name, editedBy, anyLanguage: true });
}

/**
 * An NPC's name as a contribution gave it, where its language has no name yet.
 * As 'contributed', so the extract's own name, when it comes, promotes over it.
 */
export async function nameIfUnnamed(game: Game, kind: NpcRowKind, npcId: number, name: string, lang: Lang): Promise<void> {
  await db().query(
    `insert into ${tableOf(game, "entity_name")} ("kind", "entityId", "lang", "version", "isCurrent", "origin", "name")
     select $1, $2, $4, 1, true, 'contributed', $3
      where not exists (select 1 from ${tableOf(game, "entity_name")}
                         where "kind" = $1 and "entityId" = $2 and "lang" = $4)
     on conflict do nothing`,
    [kind, String(npcId), name, lang],
  );
}

/**
 * Every resolution row for any of the given ids, in either kind, grouped by id.
 *
 * An id-only lookup is safe to *read*: it does not guess anything, it just hands back whatever
 * rows already exist so a caller can see whether the id is ambiguous (a creature and a
 * gameobject sharing a number) before deciding what, if anything, to show. It is not safe to
 * *write* through -- picking one of two rows to update, or inserting a fresh one, would be
 * exactly the guess resolveNpc's own docstring refuses to make, silently filing one entity's
 * data under the other's number. So this stays read-only sugar for display; every write in
 * this module keeps requiring a kind, and this function must never be used to choose one.
 */
export async function getResolutionsById(game: Game, npcIds: number[]): Promise<Map<number, NpcResolution[]>> {
  if (npcIds.length === 0) return new Map();

  const { rows } = await db().query<NpcResolution>(
    `select ${columns(game)} from ${tableOf(game, "npc")} n where n."npcId" = any($1::int[]) and n."npcKind" <> 'item'`,
    [npcIds],
  );
  const grouped = new Map<number, NpcResolution[]>();
  for (const row of rows) {
    const list = grouped.get(row.npcId) ?? [];
    list.push(row);
    grouped.set(row.npcId, list);
  }
  return grouped;
}

/** The map key getResolutions returns rows under -- the same pair getResolution takes, joined. */
export function resolutionKey(npcKind: NpcRowKind, npcId: number): string {
  return `${npcKind}:${npcId}`;
}

const ID = /^([a-z]+):(\d+)$/;

/** `creature:123` as its kind and id, or null for anything the npc table cannot hold. */
export function parseResolutionKey(id: string): { npcKind: NpcRowKind; npcId: number } | null {
  const match = ID.exec(id);
  if (!match || !(NPC_ROW_KINDS as readonly string[]).includes(match[1])) return null;
  const npcId = Number(match[2]);
  return npcId <= INT32_MAX ? { npcKind: match[1] as NpcRowKind, npcId } : null;
}

/**
 * getResolution, batched.
 *
 * The export walks every accepted row and each one may name an NPC, so a caller that looked
 * each one up individually would issue one round trip per row rather than one for the whole
 * export. The parallel-unnest join is what buys that: two arrays in, matched pairwise against
 * the table's own two-column key, in a single query.
 */
export async function getResolutions(
  game: Game,
  keys: { npcKind: NpcRowKind; npcId: number }[],
): Promise<Map<string, NpcResolution>> {
  if (keys.length === 0) return new Map();

  const { rows } = await db().query<NpcResolution>(
    `select ${columns(game)} from ${tableOf(game, "npc")} n
      where exists (
        select 1 from unnest($1::text[], $2::int[]) as pairs("npcKind", "npcId")
         where n."npcKind" = pairs."npcKind" and n."npcId" = pairs."npcId"
      )`,
    [keys.map((key) => key.npcKind), keys.map((key) => key.npcId)],
  );
  return new Map(rows.map((row) => [resolutionKey(row.npcKind, row.npcId), row]));
}

/**
 * Every NPC on file, for /npcs: every one the extract carries and every one a contribution
 * named, items included -- an item starts quests, and its type picks who reads them. Named in
 * `lang` where it can be, since that is the language a rename there is saved in. English names
 * too only when asked: they cost a lookup per NPC.
 */
export async function listResolutions(
  game: Game,
  lang: Lang = BASE_LANG,
  { englishNames = false }: { englishNames?: boolean } = {},
): Promise<NpcResolution[]> {
  const english = englishNames
    ? `, (select e."name" from ${tableOf(game, "entity_name")} e
           where e."kind" = n."npcKind" and e."entityId" = n."npcId"::text and e."isCurrent"
             and e."lang" = '${BASE_LANG}') as "englishName"`
    : "";
  const { rows } = await db().query<NpcResolution>(
    `select ${columnsIn(game, "$1")}${english} from ${tableOf(game, "npc")} n order by n."npcId", n."npcKind"`,
    [lang],
  );
  return rows;
}

/**
 * Every NPC of a kind that nobody has settled: no answer at all, or only a guess.
 *
 * What /contributions/game-data asks the client about. The unconfirmed index covers it.
 */
export async function listUnconfirmed(game: Game, kind: NpcKind): Promise<NpcResolution[]> {
  const { rows } = await db().query<NpcResolution>(
    `select ${columns(game)} from ${tableOf(game, "npc")} n
      where n."confirmed" = false and n."npcKind" = $1
      order by n."npcId"`,
    [kind],
  );
  return rows;
}

/** One body of a split NPC: who it is when the client draws it as that race and sex. */
export type NpcBodyAnswer = {
  npcKind: NpcRowKind;
  npcId: number;
  race: string;
  sex: Sex;
  /** The sex's, always: male for 2, female for 3. */
  gender: string;
  /** How often the game draws it, from the extract; null where someone added it. */
  weight: number | null;
  flavor: string | null;
  provenance: Exclude<Provenance, "none">;
  confirmed: boolean;
  doubtful: boolean;
  note: string | null;
  resolvedBy: string | null;
  updatedAt: string;
};

/**
 * Whether npc_body row `alias` is one of two or more for its NPC, which is what splits it. A row
 * alone (a moderator's body an import kept) splits nothing, and the NPC's own row answers for it.
 */
export function splitBody(game: Game, alias: string): string {
  return `exists (select 1 from ${tableOf(game, "npc_body")} o
    where o."npcKind" = ${alias}."npcKind" and o."npcId" = ${alias}."npcId"
      and (o."race", o."sex") <> (${alias}."race", ${alias}."sex"))`;
}

/**
 * Whether npc_body_suggestion row `alias` stands: decided, or still shown by a contribution that is
 * accepted. One a reviewer took back is no evidence.
 */
export function suggestionStands(game: Game, alias: string): string {
  return `(${alias}."status" <> 'new' or exists (
    select 1 from ${tableOf(game, "npc_body_suggestion_contribution")} l
      join ${tableOf(game, "contribution")} c on c."id" = l."contributionId"
     where l."suggestionId" = ${alias}."id" and c."status" = 'accepted'))`;
}

const BODY_COLUMNS = `x."npcKind", x."npcId", x."race", x."sex"::int as "sex", x."gender", x."weight",
                      x."flavor", x."provenance", x."confirmed", x."doubtful", x."note", x."resolvedBy",
                      x."updatedAt"::text`;

/** The order the sex rule reads a sex's bodies in (npc_bodies.sex_bodies). */
const BODY_ORDER = `x."sex", x."weight" desc nulls last, x."updatedAt", x."race"`;

/** An NPC's bodies, men first; none for an NPC that is not split. */
export async function getBodies(game: Game, kind: NpcRowKind, npcId: number): Promise<NpcBodyAnswer[]> {
  const { rows } = await db().query<NpcBodyAnswer>(
    `select ${BODY_COLUMNS} from ${tableOf(game, "npc_body")} x where x."npcKind" = $1 and x."npcId" = $2 order by ${BODY_ORDER}`,
    [kind, npcId],
  );
  return rows;
}

/** Every split NPC's bodies, or those of the creatures among `npcIds`, keyed by resolutionKey. */
export async function listBodies(game: Game, npcIds?: readonly number[]): Promise<Map<string, NpcBodyAnswer[]>> {
  const { rows } = await db().query<NpcBodyAnswer>(
    `select ${BODY_COLUMNS} from ${tableOf(game, "npc_body")} x
      ${npcIds ? `where x."npcKind" = 'creature' and x."npcId" = any($1::int[])` : ""}
      order by x."npcKind", x."npcId", ${BODY_ORDER}`,
    npcIds && [npcIds],
  );
  const grouped = new Map<string, NpcBodyAnswer[]>();
  for (const row of rows) {
    const key = resolutionKey(row.npcKind, row.npcId);
    grouped.set(key, [...(grouped.get(key) ?? []), row]);
  }
  return grouped;
}

/**
 * One body's answer. It lands only over an answer ranked no higher (npc_provenance_rank). The NPC
 * must have an npc row.
 */
export async function upsertBody(
  game: Game,
  input: Omit<NpcBodyAnswer, "gender" | "updatedAt">,
): Promise<NpcBodyAnswer> {
  const { rows } = await db().query<NpcBodyAnswer>(
    `insert into ${tableOf(game, "npc_body")} as x
       ("npcKind", "npcId", "race", "sex", "weight", "flavor", "provenance", "confirmed", "doubtful",
        "note", "resolvedBy")
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     on conflict ("npcKind", "npcId", "race", "sex") do update
       set "weight" = coalesce(excluded."weight", x."weight"),
           "flavor" = excluded."flavor",
           "provenance" = excluded."provenance",
           "confirmed" = excluded."confirmed",
           "doubtful" = excluded."doubtful",
           "note" = excluded."note",
           "resolvedBy" = excluded."resolvedBy",
           "updatedAt" = now()
       where "npc_provenance_rank"(x."provenance") <= "npc_provenance_rank"(excluded."provenance")
         and (x."flavor", x."provenance", x."confirmed", x."doubtful", x."note", x."resolvedBy")
             is distinct from
             (excluded."flavor", excluded."provenance", excluded."confirmed",
              excluded."doubtful", excluded."note", excluded."resolvedBy")
     returning ${BODY_COLUMNS}`,
    [
      input.npcKind, input.npcId, input.race, input.sex, input.weight, input.flavor, input.provenance,
      input.confirmed, input.doubtful, input.note, input.resolvedBy,
    ],
  );
  // No row back where the ranking refused the write or nothing changed: the stored one stands.
  if (rows[0]) return rows[0];
  const stored = (await getBodies(game, input.npcKind, input.npcId))
    .find((row) => row.race === input.race && row.sex === input.sex);
  if (!stored) throw new Error(`upsertBody: no row for ${input.npcKind}/${input.npcId}/${input.race}/${input.sex}`);
  return stored;
}

/**
 * One body taken away. A split needs two bodies, so taking away the second-last takes the last
 * with it, and the NPC speaks in its npc row's one voice again.
 */
export async function deleteBody(
  game: Game,
  kind: NpcRowKind,
  npcId: number,
  race: string,
  sex: Sex,
): Promise<void> {
  await db().query(
    `with gone as (
       delete from ${tableOf(game, "npc_body")} where "npcKind" = $1 and "npcId" = $2 and "race" = $3 and "sex" = $4
     )
     delete from ${tableOf(game, "npc_body")} x
      where x."npcKind" = $1 and x."npcId" = $2 and not (x."race" = $3 and x."sex" = $4)
        and (select count(*) from ${tableOf(game, "npc_body")} y
              where y."npcKind" = $1 and y."npcId" = $2 and not (y."race" = $3 and y."sex" = $4)) < 2`,
    [kind, npcId, race, sex],
  );
}

/** A moderator's "one voice after all": every line of the NPC goes back to its npc row's. */
export async function unsplit(game: Game, kind: NpcRowKind, npcId: number): Promise<void> {
  await db().query(`delete from ${tableOf(game, "npc_body")} where "npcKind" = $1 and "npcId" = $2`, [kind, npcId]);
}
