/**
 * Bodies players saw an NPC drawn as that it is not voiced as, for the site admin to decide.
 * Accepting a contribution is what suggests one, whoever accepts it: a language's reviewers judge
 * the words, and who an NPC is holds for every language. Only approveBody writes the answer.
 */
import "server-only";

import type { PoolClient } from "pg";

import { recordActivity } from "@/lib/activity/store";
import { observationMeta, type Contribution } from "@/lib/contributions/store";
import { inTransaction, query } from "@/lib/db";
import type { Lang } from "@/lib/lang";

import { raceForModel, type ModelRace } from "./models";
import { SEX_GENDER, sexOf, type NpcRowKind, type Sex } from "./npc";
import { observedFrom } from "./resolve";
import { answerFor, bodyToSuggest, isVoicedAs, splitNpc } from "./split";
import {
  getBodies, getResolution, getResolutions, listBodies, resolutionKey, suggestionStands, upsertBody, upsertResolution,
  type NpcBodyAnswer, type NpcResolution,
} from "./store";

/** Files the body an accepted contribution shows, inside the accept's own transaction. */
export async function suggestBody(client: PoolClient, contribution: Contribution): Promise<void> {
  if (contribution.source !== "quests") return;
  const observed = observedFrom(observationMeta(contribution));
  if (observed.npcKind !== "creature" || observed.npcId === null) return;
  const body = await bodyToSuggest(observed, await getResolution("creature", observed.npcId));
  if (!body) return;
  // The status is left alone, so a decided body is not asked about again.
  await client.query(
    `with saved as (
       insert into "npc_body_suggestion" ("npcKind", "npcId", "race", "sex")
       values ('creature', $1, $2, $3)
       on conflict ("npcKind", "npcId", "race", "sex") do update set "updatedAt" = now()
       returning "id"
     )
     insert into "npc_body_suggestion_contribution" ("suggestionId", "contributionId")
     select "id", $4 from saved
     on conflict do nothing`,
    [observed.npcId, body.race, body.sex, contribution.id],
  );
}

/** What the clients reported for one look at the NPC, and how often. */
export type BodyEvidence = {
  modelFileId: number | null;
  /** The body the model is known to draw; null for a model the map lacks. */
  model: ModelRace | null;
  sex: Sex;
  displayIds: number[];
  builds: string[];
  locales: string[];
  sightings: number;
};

export type BodySuggestion = {
  id: number;
  npcKind: NpcRowKind;
  npcId: number;
  npcName: string | null;
  race: string;
  sex: Sex;
  gender: "male" | "female";
  flavor: string | null;
  provenance: "display" | "client";
  /** The NPC's answer as it stands, which an approval must name. */
  current: { race: string | null; gender: string | null; flavor: string | null };
  /** Its bodies where it is split already, else none. */
  bodies: { race: string; gender: string; flavor: string | null }[];
  evidence: BodyEvidence[];
  /** How many lines the NPC speaks, each voiced once more by a second body. */
  lines: number;
};

type SuggestionRow = {
  id: number;
  npcKind: NpcRowKind;
  npcId: number;
  race: string;
  sex: Sex;
  status: "new" | "accepted" | "rejected";
};

const COLUMNS = `"id", "npcKind", "npcId", "race", "sex"::int as "sex", "status"`;

const WAITING = `"status" = 'new' and ${suggestionStands("npc_body_suggestion")}`;

/** Those still waiting, less any whose body the NPC has been given by hand meanwhile. */
async function waiting(): Promise<{ row: SuggestionRow; npc: NpcResolution; bodies: NpcBodyAnswer[] }[]> {
  const rows = await query<SuggestionRow>(
    `select ${COLUMNS} from "npc_body_suggestion" where ${WAITING} order by "createdAt", "id"`,
  );
  if (rows.length === 0) return [];
  const [npcs, bodies] = await Promise.all([getResolutions(rows), listBodies()]);
  return rows.flatMap((row) => {
    const key = resolutionKey(row.npcKind, row.npcId);
    const npc = npcs.get(key);
    const own = bodies.get(key) ?? [];
    return npc && !isVoicedAs(npc, own, row) ? [{ row, npc, bodies: own }] : [];
  });
}

export async function countBodySuggestions(): Promise<number> {
  return (await waiting()).length;
}

export async function listBodySuggestions(): Promise<BodySuggestion[]> {
  const found = await waiting();
  if (found.length === 0) return [];
  const [evidence, lines] = await Promise.all([
    evidenceFor(found.map(({ row }) => row.id)),
    query<{ npcId: number; lines: number }>(
      `select "npcId", count(distinct "lineId")::int as "lines" from "quest_line_speaker"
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

/** The flavor to offer for the body: the game's own where any look at it leaves one, else a guess. */
async function suggestedAnswer(
  { npcId, race, sex }: SuggestionRow,
  looks: readonly BodyEvidence[],
): Promise<Pick<BodySuggestion, "flavor" | "provenance">> {
  const answers = await Promise.all(looks.map(({ modelFileId, displayIds }) =>
    answerFor({ npcId, modelFileId, displayIds }, sex, race)));
  const exact = answers.find((answer) => answer.confirmed);
  return { flavor: (exact ?? answers[0])?.flavor ?? null, provenance: exact ? "display" : "client" };
}

async function evidenceFor(ids: number[]): Promise<Map<number, BodyEvidence[]>> {
  const rows = await query<
    Pick<Contribution, "meta" | "build" | "npcKind" | "npcId" | "npcName" | "locale" | "count"> & { suggestionId: number }
  >(
    `select l."suggestionId", c."meta", c."build", c."npcKind", c."npcId", c."npcName", c."locale", c."count"
       from "npc_body_suggestion_contribution" l
       join "contribution" c on c."id" = l."contributionId"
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
  | { action: "add" | "replace"; flavor: string | null; current: { race: string | null; gender: string | null } }
  | { action: "reject" };

export type BodyOutcome = { ok: true } | { ok: false; reason: "not-found" | ApproveRefusal };

type ApproveRefusal = "changed" | "split" | "no-body";

/**
 * The site admin's decision. The suggestion is locked, so of two decisions on it only the first
 * counts. The NPC is written on its own connections: a failure midway leaves the suggestion waiting,
 * and approving again completes it. An approval names the answer its reader saw, and is refused where
 * the NPC has another by now.
 */
export async function decideBody(id: number, decision: BodyDecision, userId: string, lang: Lang): Promise<BodyOutcome> {
  const outcome = await inTransaction(async (client) => {
    const { rows } = await client.query<SuggestionRow>(
      `select ${COLUMNS} from "npc_body_suggestion" where "id" = $1 and ${WAITING} for update`,
      [id],
    );
    const found = rows[0];
    const npc = found && (await getResolution(found.npcKind, found.npcId));
    if (!found || !npc) return { ok: false, reason: "not-found" } as const;
    if (decision.action !== "reject") {
      const refused = await approve(found, npc, decision, userId);
      if (refused) return { ok: false, reason: refused } as const;
    }
    await client.query(
      `update "npc_body_suggestion" set "status" = $2, "resolvedBy" = $3, "updatedAt" = now() where "id" = $1`,
      [id, decision.action === "reject" ? "rejected" : "accepted", userId],
    );
    return { ok: true, found, npcName: npc.npcName } as const;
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

/** Writes the approved body, or says why it no longer can be. */
async function approve(
  { npcKind, npcId, race, sex }: SuggestionRow,
  npc: NpcResolution,
  { action, flavor, current }: Exclude<BodyDecision, { action: "reject" }>,
  userId: string,
): Promise<ApproveRefusal | null> {
  const bodies = await getBodies(npcKind, npcId);
  if (npc.race !== current.race || npc.gender !== current.gender || isVoicedAs(npc, bodies, { race, sex })) return "changed";
  const answer = { provenance: "moderator", confirmed: true, doubtful: false, resolvedBy: userId } as const;
  if (action === "add") {
    const own = sexOf(npc.gender);
    if (!npc.race || own === null) return "no-body";
    const body = { npcKind, npcId, race, sex, flavor, weight: null, note: null, ...answer };
    // An NPC can be split without its own body, which then has nothing to be split from.
    if (race === npc.race && sex === own) await upsertBody(body);
    else await splitNpc(npc, body, answer, bodies);
    return null;
  }
  // The one answer of a split NPC voices none of its bodies.
  if (bodies.length >= 2) return "split";
  await upsertResolution({ ...npc, npcName: null, race, gender: SEX_GENDER[sex], flavor, ...answer });
  return null;
}

/** The body a suggestion names, for the route to check a flavor against the roster. */
export async function suggestedBody(id: number): Promise<{ race: string; gender: "male" | "female" } | null> {
  const [row] = await query<{ race: string; sex: Sex }>(
    `select "race", "sex"::int as "sex" from "npc_body_suggestion" where "id" = $1`,
    [id],
  );
  return row ? { race: row.race, gender: SEX_GENDER[row.sex] } : null;
}
