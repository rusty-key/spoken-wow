/**
 * Bodies players saw an NPC drawn as that it is not voiced as, for the site admin to decide.
 * Accepting a contribution is what suggests one, whoever accepts it: a language's reviewers judge
 * the words, and who an NPC is holds for every language. Only decideBody writes the answer.
 */
import "server-only";

import type { PoolClient } from "pg";

import { recordActivity } from "@/lib/activity/store";
import { observationMeta, type Contribution } from "@/lib/contributions/store";
import { inTransaction, query } from "@/lib/db";
import type { Game } from "@/lib/game";
import type { Lang } from "@/lib/lang";
import { tableOf } from "@/lib/tables";
import { gameOf } from "@/lib/teams/store";

import { raceForModel, type ModelRace } from "./models";
import { isSex, SEX_GENDER, type NpcRowKind, type Sex } from "./npc";
import { observedFrom } from "./resolve";
import { addBody, bodyToSuggest, canHaveBodies, flavorSeen, isVoicedAs } from "./split";
import {
  getBodies, getResolution, getResolutions, listBodies, nameIfUnnamed, resolutionKey, suggestionStands, upsertResolution,
  type NpcBodyAnswer, type NpcResolution,
} from "./store";

export async function suggestBody(game: Game, client: PoolClient, contribution: Contribution): Promise<void> {
  if (contribution.source !== "quests") return;
  const observed = observedFrom(observationMeta(contribution));
  if (observed.npcKind !== "creature" || observed.npcId === null || !isSex(observed.sex)) return;
  const body = await bodyToSuggest(game, observed, await getResolution(game, "creature", observed.npcId));
  if (!body) return;
  // The status is left alone, so a decided body is not asked about again.
  await client.query(
    `with saved as (
       insert into ${tableOf(game, "npc_body_suggestion")} ("npcKind", "npcId", "race", "sex")
       values ('creature', $1, $2, $3)
       on conflict ("npcKind", "npcId", "race", "sex") do update set "updatedAt" = now()
       returning "id"
     )
     insert into ${tableOf(game, "npc_body_suggestion_contribution")} ("suggestionId", "contributionId")
     select "id", $4 from saved
     on conflict do nothing`,
    [observed.npcId, body.race, body.sex, contribution.id],
  );
}

export type BodyEvidence = {
  modelFileId: number | null;
  model: ModelRace | null;
  sex: Sex;
  displayIds: number[];
  builds: string[];
  locales: string[];
  sightings: number;
};

export type SuggestedName = { name: string; lang: Lang };

export type BodySuggestion = {
  id: number;
  npcKind: NpcRowKind;
  npcId: number;
  npcName: string | null;
  /** The name players' clients showed, for an NPC that has none. */
  suggestedName: SuggestedName | null;
  race: string;
  sex: Sex;
  gender: "male" | "female";
  flavor: string | null;
  provenance: "display" | "client";
  current: { race: string | null; gender: string | null; flavor: string | null };
  bodies: { race: string; gender: string; flavor: string | null }[];
  evidence: BodyEvidence[];
  lines: number;
};

type SuggestionRow = {
  id: number;
  npcKind: NpcRowKind;
  npcId: number;
  race: string;
  sex: Sex;
  name: string | null;
  nameLang: Lang | null;
};

const COLUMNS = `"id", "npcKind", "npcId", "race", "sex"::int as "sex", "name", "nameLang"`;

// A `seen` envelope suggests a body for an NPC with no type, and has no contribution to stand on.
const seenOnlySql = (game: Game) => `(
  exists (select 1 from ${tableOf(game, "npc")} n where n."npcKind" = "npc_body_suggestion"."npcKind"
             and n."npcId" = "npc_body_suggestion"."npcId" and n."race" is null)
  and not exists (select 1 from ${tableOf(game, "npc_body_suggestion_contribution")} l
                   where l."suggestionId" = "npc_body_suggestion"."id"))`;

const waitingSql = (game: Game) =>
  `"status" = 'new' and (${suggestionStands(game, "npc_body_suggestion")} or ${seenOnlySql(game)})`;

/** Those still waiting, less any whose body the NPC has been given by hand meanwhile. */
async function waiting(game: Game): Promise<{ row: SuggestionRow; npc: NpcResolution; bodies: NpcBodyAnswer[] }[]> {
  const rows = await query<SuggestionRow>(
    `select ${COLUMNS} from ${tableOf(game, "npc_body_suggestion")} where ${waitingSql(game)} order by "createdAt", "id"`,
  );
  if (rows.length === 0) return [];
  const [npcs, bodies] = await Promise.all([getResolutions(game, rows), listBodies(game, rows.map((row) => row.npcId))]);
  return rows.flatMap((row) => {
    const key = resolutionKey(row.npcKind, row.npcId);
    const npc = npcs.get(key);
    const own = bodies.get(key) ?? [];
    return npc && !isVoicedAs(npc, own, row) ? [{ row, npc, bodies: own }] : [];
  });
}

export async function countBodySuggestions(game: Game): Promise<number> {
  return (await waiting(game)).length;
}

export async function listBodySuggestions(game: Game): Promise<BodySuggestion[]> {
  const found = await waiting(game);
  if (found.length === 0) return [];
  const [evidence, lines] = await Promise.all([
    evidenceFor(game, found.map(({ row }) => row.id)),
    query<{ npcId: number; lines: number }>(
      `select "npcId", count(distinct "lineId")::int as "lines" from ${tableOf(game, "quest_line_speaker")}
        where "npcType" = 'creature' and "npcId" = any($1::int[]) group by "npcId"`,
      [found.map(({ row }) => row.npcId)],
    ),
  ]);
  const spoken = new Map(lines.map((row) => [row.npcId, row.lines]));
  return Promise.all(found.map(async ({ row, npc, bodies }) => ({
    id: row.id,
    npcKind: row.npcKind,
    npcId: row.npcId,
    npcName: npc.npcName,
    suggestedName: !npc.npcName && row.name && row.nameLang ? { name: row.name, lang: row.nameLang } : null,
    race: row.race,
    sex: row.sex,
    gender: SEX_GENDER[row.sex],
    ...(await suggestedAnswer(row, evidence.get(row.id) ?? [])),
    current: { race: npc.race, gender: npc.gender, flavor: npc.flavor },
    bodies: bodies.length < 2 ? [] : bodies.map(({ race, gender, flavor }) => ({ race, gender, flavor })),
    evidence: evidence.get(row.id) ?? [],
    lines: spoken.get(row.npcId) ?? 0,
  })));
}

async function suggestedAnswer(
  { race, sex }: SuggestionRow,
  looks: readonly BodyEvidence[],
): Promise<Pick<BodySuggestion, "flavor" | "provenance">> {
  const seen = looks.length ? looks : [{ modelFileId: null, displayIds: [] }];
  const answers = await Promise.all(seen.map((look) => flavorSeen(look, sex, race)));
  return answers.find((answer) => answer.provenance === "display") ?? answers[0];
}

async function evidenceFor(game: Game, ids: number[]): Promise<Map<number, BodyEvidence[]>> {
  const rows = await query<
    Pick<Contribution, "meta" | "build" | "npcKind" | "npcId" | "npcName" | "locale" | "count"> & { suggestionId: number }
  >(
    `select l."suggestionId", c."meta", c."build", c."npcKind", c."npcId", c."npcName", c."locale", c."count"
       from ${tableOf(game, "npc_body_suggestion_contribution")} l
       join ${tableOf(game, "contribution")} c on c."id" = l."contributionId"
      where l."suggestionId" = any($1::int[]) and c."status" = 'accepted'
      order by c."id"`,
    [ids],
  );
  const found = new Map<number, BodyEvidence[]>();
  const add = <T>(list: T[], value: T | null) => {
    if (value !== null && value !== "" && !list.includes(value)) list.push(value);
  };
  for (const row of rows) {
    const seen = observedFrom(observationMeta(row));
    const looks = found.get(row.suggestionId) ?? [];
    found.set(row.suggestionId, looks);
    let look = looks.find((other) => other.modelFileId === seen.modelFileId && other.sex === seen.sex);
    if (!look) {
      look = {
        modelFileId: seen.modelFileId, model: raceForModel(seen.modelFileId), sex: seen.sex as Sex,
        displayIds: [], builds: [], locales: [], sightings: 0,
      };
      looks.push(look);
    }
    look.sightings += row.count;
    for (const id of seen.displayIds) add(look.displayIds, id);
    add(look.builds, seen.build);
    add(look.locales, row.locale);
  }
  return found;
}

export type BodyDecision =
  /** `add` voices the body beside the NPC's own; `replace` makes it the NPC's one answer. */
  | {
      action: "add" | "replace";
      flavor: string | null;
      current: { race: string | null; gender: string | null };
      /** Saved only for an NPC that has no name. */
      name: SuggestedName | null;
    }
  | { action: "reject" };

export type BodyOutcome = { ok: true } | { ok: false; reason: "not-found" | ApproveRefusal };

type ApproveRefusal = "changed" | "split" | "no-body";

/**
 * Of two decisions on one suggestion only the first counts. The NPC is written on other connections,
 * so a failure midway leaves the suggestion waiting, and approving again completes it.
 */
export async function decideBody(id: number, decision: BodyDecision, userId: string, lang: Lang): Promise<BodyOutcome> {
  const game = await gameOf(lang);
  const outcome = await inTransaction(async (client) => {
    const { rows } = await client.query<SuggestionRow>(
      `select ${COLUMNS} from ${tableOf(game, "npc_body_suggestion")} where "id" = $1 and ${waitingSql(game)} for update`,
      [id],
    );
    const found = rows[0];
    const npc = found && (await getResolution(game, found.npcKind, found.npcId));
    if (!found || !npc) return { ok: false, reason: "not-found" } as const;
    if (decision.action !== "reject") {
      const refused = await approve(game, found, npc, decision, userId);
      if (refused) return { ok: false, reason: refused } as const;
    }
    await client.query(
      `update ${tableOf(game, "npc_body_suggestion")} set "status" = $2, "resolvedBy" = $3, "updatedAt" = now() where "id" = $1`,
      [id, decision.action === "reject" ? "rejected" : "accepted", userId],
    );
    const named = decision.action === "reject" ? null : decision.name;
    return { ok: true, found, npcName: npc.npcName ?? named?.name ?? null } as const;
  });
  if (!outcome.ok) return outcome;

  const { found: { npcKind, npcId, race, sex }, npcName } = outcome;
  const act = { lang, actorId: userId, subject: resolutionKey(npcKind, npcId) };
  if (decision.action === "replace") {
    await recordActivity({
      ...act, kind: "npc.resolved",
      detail: { npcName, race, gender: SEX_GENDER[sex], flavor: decision.flavor, doubtful: false },
    });
  } else {
    await recordActivity({
      ...act, kind: decision.action === "add" ? "npc.split" : "npc.body_rejected", detail: { npcName, race, sex },
    });
  }
  return { ok: true };
}

async function approve(
  game: Game,
  { npcKind, npcId, race, sex }: SuggestionRow,
  npc: NpcResolution,
  { action, flavor, current, name }: Exclude<BodyDecision, { action: "reject" }>,
  userId: string,
): Promise<ApproveRefusal | null> {
  const bodies = await getBodies(game, npcKind, npcId);
  if (npc.race !== current.race || npc.gender !== current.gender || isVoicedAs(npc, bodies, { race, sex })) return "changed";
  if (action === "add" && !canHaveBodies(npc)) return "no-body";
  // The one answer of a split NPC voices none of its bodies.
  if (action === "replace" && bodies.length >= 2) return "split";
  // Before the body: once the NPC has a type it stops waiting, and a failed name could not be retried.
  if (!npc.npcName && name) await nameIfUnnamed(game, npcKind, npcId, name.name, name.lang);
  if (action === "add") {
    await addBody(game, npc, { race, sex, flavor, doubtful: false }, userId, bodies);
    return null;
  }
  await upsertResolution(game, {
    ...npc, npcName: null, race, gender: SEX_GENDER[sex], flavor, provenance: "moderator", confirmed: true,
    doubtful: false, resolvedBy: userId,
  });
  return null;
}

export async function suggestedBody(
  game: Game,
  id: number,
): Promise<{ race: string; gender: "male" | "female" } | null> {
  const [row] = await query<{ race: string; sex: Sex }>(
    `select "race", "sex"::int as "sex" from ${tableOf(game, "npc_body_suggestion")} where "id" = $1`,
    [id],
  );
  return row ? { race: row.race, gender: SEX_GENDER[row.sex] } : null;
}
