/**
 * What the quest tables already hold for a quests contribution: nothing (a missing line, what
 * the triage queue is for), the same line (a contribution nobody needs), or a different text
 * under the same quest and moment (a correction, for the corrections tab).
 *
 * The addon gathers every quest panel and greeting a player sees, not only the ones the corpus
 * lacks -- it cannot know which those are. So most of what arrives is a line already on file,
 * and comparing is the server's job: intake drops what is "known" before it is stored, and the
 * triage page splits what is left into "missing" and "changed".
 *
 * Compared in the contribution's own language, against the current version of each line:
 * `localeText` for a translation, the English template (`originalText`) otherwise. compare.ts
 * says what counts as the same. Every wording of the moment (naming.py's `:w{n}`) counts; a
 * "changed" row carries them all, and is set against the one closest to the player's text
 * (compare.ts closeness), the first on a tie.
 *
 * A quest moment is matched as accept.ts's answersQuestMoment matches it -- the bare id or a
 * `:m`/`:f` variant. A reader whose gender the addon sent is compared with their own side of a
 * split wording alone, or a text saved on the wrong side would pass for known; without one,
 * either side saying the same is "known". A greeting has no id to match on (its id hashes the
 * English text and the speaker's voice), so it is only ever known or missing: known when the NPC
 * that sent it already speaks a line saying it. A different greeting from the same NPC is
 * another line, never a correction of one. Spoken by an NPC drawn as a body its voice is not, it
 * is missing until that body is suggested to the site admin: accepting the row is what suggests
 * it (npc/suggestions.ts).
 *
 * A readables row is compared through the readables matcher (book-match.ts): the same words on the page
 * it matches (the page a moderator named, if one did) are known, other words a correction. A zone has no text to compare.
 */
import type { PoolClient } from "pg";

import { db } from "@/lib/db";
import type { Game } from "@/lib/game";
import { BASE_LANG } from "@/lib/lang";
import { raceOfModel } from "@/lib/npc/models";
import { bodyName, isSex, SEX_GENDER } from "@/lib/npc/npc";
import { splitBody, suggestionStands } from "@/lib/npc/store";
import { tableOf } from "@/lib/tables";

import type { Contribution } from "./store";
import { loadBookCorpus, matchBook } from "./book-match";
import { closestOf, sameLine } from "./compare";
import { isFollowup, type ContributionStatus, type Submission } from "./contributions";
import { otherGender, sideOf, type ReaderGender } from "./gender";
import { answersQuestMomentSql, momentOf, momentSql, spokenSourceSql, wordingsOfMomentSql } from "./naming";
import { readerGenderOf } from "./readers";

export type CorpusText = { lineId: string; variant: number; text: string };

export type LineState =
  | { kind: "missing" }
  /**
   * `lineId` and `variant` are the corpus line it matched: what a missing-audio hit is counted
   * against, and what the reader's gender confirms (readers.ts). `misfiled` where that line is
   * another quest's than the one the row names (misfiledLines): accepting it would give this
   * quest the wrong speaker, and the player did not hear that line in silence.
   */
  | { kind: "known"; lineId: string; variant: number; misfiled?: true }
  /**
   * The corpus's texts in the contribution's language: a quest moment's every wording, in
   * order, or a book page alone. A split wording is its reader's side, or both sides where the
   * reader's gender is unknown; in English, whose sides a correction writes together, one side.
   * `closest` indexes the one nearest the contribution's text.
   */
  | { kind: "changed"; wordings: CorpusText[]; closest: number };

/** A stored row also carries a moderator's readables answer; an intake submission has none. */
type Comparable = Pick<Submission, "source" | "locale" | "text" | "meta"> &
  Partial<Pick<Contribution, "status" | "matchLineId" | "matchBookId" | "matchPageNumber" | "matchNewBook" | "matchOwnerKind" | "matchOwnerId">>;

const MISSING: LineState = { kind: "missing" };

/**
 * The quest a contribution's envelope names, or null for none. Past the integer ceiling it is
 * no id quest_line could hold.
 */
export function questIdOf(row: Pick<Comparable, "meta">): number | null {
  const { quest } = row.meta;
  if (!quest || !/^\d+$/.test(quest)) return null;
  const id = Number(quest);
  return id <= 2_147_483_647 ? id : null;
}

/** The quest moment a contribution names, `q:{quest}:{event}`, or null for a greeting or a follow-up. */
export function momentNamed(row: Pick<Comparable, "meta">): string | null {
  const quest = questIdOf(row);
  return quest !== null && row.meta.event ? `q:${quest}:${row.meta.event}` : null;
}

/** The NPC id a greeting names, from the envelope's `"<id> <name>"`. */
function npcOf(row: Comparable): number | null {
  const id = row.meta.npc?.match(/^(\d+)(?:\s|$)/)?.[1];
  // Past the integer ceiling it is not an id quest_line_speaker could hold (resolve.ts says why).
  return id && Number(id) <= 2_147_483_647 ? Number(id) : null;
}

/** The sex a creature's greeting was seen drawn as, or null for none reported. */
function seenSex(row: Comparable): number | null {
  const seen = Number(row.meta.sex);
  return row.meta.kind !== "gameobject" && isSex(seen) ? seen : null;
}

/**
 * Whether a creature's greeting was seen drawn as a body it is not voiced as. The model names
 * the race where the map knows it; otherwise only the sex can be compared.
 */
function otherBody(row: Comparable, voiced: VoicedBodies | undefined): boolean {
  const sex = seenSex(row);
  if (!voiced || sex === null) return false;
  const gender = SEX_GENDER[sex as 2 | 3];
  const race = raceOfModel(Number(row.meta.model), gender);
  if (race) return !voiced.bodies.has(bodyName(race, gender));
  return !voiced.sexes.has(sex);
}

/** A moment's wordings against a player's text: the one it matches, or the one it is closest to. */
export function stateOfMoment(lines: CorpusText[], text: string, lang: string, reader: ReaderGender | null): LineState {
  const same = shownTo(reader, lines).find((line) => sameLine(line.text, text));
  if (same) return { kind: "known", lineId: same.lineId, variant: same.variant };
  const wordings = wordingsFor(lines, lang, reader);
  return { kind: "changed", wordings, closest: closestOf(wordings, text) };
}

/**
 * Every current line answering each (language, moment), in one query, keyed `locale|moment`.
 * `client` reads inside a transaction (accept.ts writeWording, under the moment's lock).
 */
export async function momentTexts(
  game: Game,
  pairs: { locale: string; moment: string }[],
  client?: PoolClient,
): Promise<Map<string, CorpusText[]>> {
  const found = new Map<string, CorpusText[]>();
  if (pairs.length === 0) return found;
  const { rows } = await (client ?? db()).query<{ locale: string; moment: string; lineId: string; variant: number; text: string }>(
    `select m."locale", m."moment", l."lineId", l."variant",
            coalesce(case when l."lang" = $3 then l."originalText" else l."localeText" end, l."text") as "text"
       from (select distinct * from unnest($1::text[], $2::text[]) as p ("locale", "moment")) m
       join ${tableOf(game, "quest_line")} l
         on l."lang" = m."locale" and l."isCurrent"
        and ${wordingsOfMomentSql(`l."questId"`, `l."source"`, `m."moment"`)}
      order by l."lineId" ~ ':w[0-9]+(:[mf])?$', l."lineId", l."variant"`,
    [pairs.map((p) => p.locale), pairs.map((p) => p.moment), BASE_LANG],
  );
  for (const row of rows) {
    const key = `${row.locale}|${row.moment}`;
    const group = found.get(key);
    const text = { lineId: row.lineId, variant: row.variant, text: row.text };
    if (group) group.push(text);
    else found.set(key, [text]);
  }
  return found;
}

const wordingKey = (line: CorpusText) => `${momentOf(line.lineId)}|${line.variant}`;

/** The lines `reader` hears: their side of each split wording, or the only side there is. */
function shownTo(reader: ReaderGender | null, lines: CorpusText[]): CorpusText[] {
  if (!reader) return lines;
  const own = new Set(lines.filter((line) => sideOf(line.lineId) === reader).map(wordingKey));
  return lines.filter((line) => sideOf(line.lineId) !== otherGender(reader) || !own.has(wordingKey(line)));
}

/** The lines of a moment a player's text may correct, as LineState's `wordings` lists them. */
export function wordingsFor(lines: CorpusText[], lang: string, reader: ReaderGender | null): CorpusText[] {
  const shown = shownTo(reader, lines);
  if (lang !== BASE_LANG) return shown;
  const seen = new Set<string>();
  return shown.filter((line) => {
    const key = wordingKey(line);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const spokenKey = ({ locale, npcId, followup }: { locale: string; npcId: number; followup: boolean }) =>
  `${locale}|${npcId}|${followup}`;

/** What each (language, NPC) speaks now: its greetings, or with `followup` its lines said in chat. */
async function spokenTexts(
  game: Game,
  pairs: { locale: string; npcId: number; followup: boolean }[],
): Promise<Map<string, CorpusText[]>> {
  const found = new Map<string, CorpusText[]>();
  if (pairs.length === 0) return found;
  // A line's speakers voice it in every language, whichever language wrote them.
  const { rows } = await db().query<{ locale: string; npcId: number; followup: boolean; lineId: string; variant: number; text: string }>(
    `select distinct m."locale", m."npcId", m."followup", l."lineId", l."variant",
            coalesce(case when l."lang" = $3 then l."originalText" else l."localeText" end, l."text") as "text"
       from unnest($1::text[], $2::int[], $4::boolean[]) as m ("locale", "npcId", "followup")
       join ${tableOf(game, "quest_line_speaker")} s on s."npcId" = m."npcId"
       join ${tableOf(game, "quest_line")} l
         on l."lineId" = s."lineId" and l."variant" = s."variant"
        and l."lang" = m."locale" and l."isCurrent" and ${spokenSourceSql(`l."source"`, `m."followup"`)}`,
    [pairs.map((p) => p.locale), pairs.map((p) => p.npcId), BASE_LANG, pairs.map((p) => p.followup)],
  );
  for (const row of rows) {
    const key = spokenKey(row);
    const group = found.get(key);
    const text = { lineId: row.lineId, variant: row.variant, text: row.text };
    if (group) group.push(text);
    else found.set(key, [text]);
  }
  return found;
}

type VoicedBodies = { bodies: Set<string>; sexes: Set<number> };

/**
 * The bodies each creature among `npcIds` is voiced as: its npc row's where it is not split, each
 * of its npc_body rows where it is (migration 0075: two or more rows). A creature with no race or gender is not
 * listed, and is never seen as another body. A body suggested to the site admin counts too,
 * whatever they decided: a rejected one would otherwise refill the queue with every sighting.
 */
async function voicedBodies(game: Game, npcIds: number[]): Promise<Map<number, VoicedBodies>> {
  if (npcIds.length === 0) return new Map();
  const { rows } = await db().query<{ npcId: number; race: string; gender: "male" | "female"; sex: number }>(
    `select x."npcId", x."race", x."gender", x."sex"::int as "sex"
       from ${tableOf(game, "npc_body")} x
      where x."npcKind" = 'creature' and x."npcId" = any($1::int[]) and ${splitBody(game, "x")}
     union all
     select n."npcId", n."race", n."gender", case n."gender" when 'male' then 2 else 3 end
       from ${tableOf(game, "npc")} n
      where n."npcKind" = 'creature' and n."npcId" = any($1::int[]) and n."gender" in ('male', 'female')
        and n."race" is not null and n."provenance" <> 'none'
        and not exists (select 1 from ${tableOf(game, "npc_body")} x
                         where x."npcKind" = n."npcKind" and x."npcId" = n."npcId" and ${splitBody(game, "x")})
     union all
     select s."npcId", s."race", case s."sex" when 2 then 'male' else 'female' end, s."sex"::int
       from ${tableOf(game, "npc_body_suggestion")} s
      where s."npcKind" = 'creature' and s."npcId" = any($1::int[]) and ${suggestionStands(game, "s")}`,
    [npcIds],
  );
  const voiced = new Map<number, VoicedBodies>();
  for (const row of rows) {
    const entry = voiced.get(row.npcId) ?? { bodies: new Set<string>(), sexes: new Set<number>() };
    entry.bodies.add(bodyName(row.race, row.gender));
    entry.sexes.add(row.sex);
    voiced.set(row.npcId, entry);
  }
  return voiced;
}

/**
 * The line each "changed" row's words belong to where the addon filed a hand-in under the quest its
 * speaker offers next, by index in `rows`. An object that ends one quest and offers the next can
 * have the client name the next one while the last one's words are still up.
 *
 * All three must hold, since quests do share texts: the speaker starts the quest the row names,
 * does not speak the moment it names, and says these words for that moment of another quest. A row
 * somebody has decided is left out, so one accepted by mistake still shows what it changed.
 */
async function misfiledLines(
  game: Game,
  rows: readonly Comparable[],
  states: readonly LineState[],
): Promise<Map<number, CorpusText>> {
  const suspects = rows.flatMap((row, index) => {
    const moment = row.source === "quests" ? momentNamed(row) : null;
    const npcId = npcOf(row);
    const waiting = row.status === undefined || row.status === "new";
    return waiting && states[index].kind === "changed" && moment && npcId !== null && row.meta.kind
      ? [{ index, locale: row.locale, moment, npcType: row.meta.kind, npcId }]
      : [];
  });
  const found = new Map<number, CorpusText>();
  if (suspects.length === 0) return found;
  const speaker = tableOf(game, "quest_line_speaker");
  const speaks = (event: string) =>
    `exists (select 1 from ${speaker} x
              where x."npcType" = m."npcType" and x."npcId" = m."npcId"
                and split_part(x."lineId", ':', 1) = 'q'
                and split_part(x."lineId", ':', 2) = split_part(m."moment", ':', 2)
                and split_part(x."lineId", ':', 3) = ${event})`;
  const { rows: lines } = await db().query<CorpusText & { index: number }>(
    `select distinct m."index", l."lineId", l."variant",
            coalesce(case when l."lang" = $6 then l."originalText" else l."localeText" end, l."text") as "text"
       from unnest($1::int[], $2::text[], $3::text[], $4::text[], $5::int[])
              as m ("index", "locale", "moment", "npcType", "npcId")
       join ${speaker} s on s."npcType" = m."npcType" and s."npcId" = m."npcId"
       join ${tableOf(game, "quest_line")} l
         -- Speakers are filed under the English line, which a translation may split by gender.
         on ${answersQuestMomentSql(`l."lineId"`, momentSql(`s."lineId"`))}
        and l."lang" = m."locale" and l."isCurrent"
        and l."source" = split_part(m."moment", ':', 3)
        and l."questId" <> split_part(m."moment", ':', 2)::int
      where ${speaks("'accept'")} and not ${speaks(`split_part(m."moment", ':', 3)`)}
      order by m."index", l."lineId"`,
    [
      suspects.map((s) => s.index),
      suspects.map((s) => s.locale),
      suspects.map((s) => s.moment),
      suspects.map((s) => s.npcType),
      suspects.map((s) => s.npcId),
      BASE_LANG,
    ],
  );
  for (const { index, ...line } of lines) {
    if (!found.has(index) && sameLine(line.text, rows[index].text!)) found.set(index, line);
  }
  return found;
}

/**
 * Each contribution's LineState, in the order given. Words filed under the wrong quest
 * (misfiledLines) are "known": the corpus has them, under the quest they belong to.
 */
export async function lineStates(game: Game, rows: readonly Comparable[]): Promise<LineState[]> {
  const states = await statesAsFiled(game, rows);
  for (const [index, { lineId, variant }] of await misfiledLines(game, rows, states)) {
    states[index] = { kind: "known", lineId, variant, misfiled: true };
  }
  return states;
}

/** Each contribution's LineState, taking the quest it names as right: three queries for the lot, and the readables corpus when a readables row is in it. */
async function statesAsFiled(game: Game, rows: readonly Comparable[]): Promise<LineState[]> {
  const books = rows.some((row) => row.source === "readables" && row.text) ? await loadBookCorpus(game) : null;
  const moments: { locale: string; moment: string }[] = [];
  const spoken: { locale: string; npcId: number; followup: boolean }[] = [];
  // Only a greeting that reports a sex can be seen as another body, as only such a row splits.
  const sexed = new Set<number>();
  for (const row of rows) {
    if (row.source !== "quests" || !row.text) continue;
    const moment = momentNamed(row);
    const npcId = moment ? null : npcOf(row);
    if (moment) moments.push({ locale: row.locale, moment });
    else if (npcId !== null) {
      spoken.push({ locale: row.locale, npcId, followup: isFollowup(row) });
      if (seenSex(row) !== null) sexed.add(npcId);
    }
  }
  const [byMoment, byNpc, bodies] = await Promise.all([
    momentTexts(game, moments),
    spokenTexts(game, spoken),
    voicedBodies(game, [...sexed]),
  ]);

  return rows.map((row) => {
    if (row.source === "readables") {
      if (!books || !row.text) return MISSING;
      // A moderator's stored answer overrides the matcher, as it does when the row is accepted.
      const match = matchBook(
        {
          locale: row.locale,
          text: row.text,
          meta: row.meta,
          matchLineId: row.matchLineId ?? null,
          matchBookId: row.matchBookId ?? null,
          matchPageNumber: row.matchPageNumber ?? null,
          matchNewBook: row.matchNewBook ?? false,
          matchOwnerKind: row.matchOwnerKind ?? null,
          matchOwnerId: row.matchOwnerId ?? null,
        },
        books,
      );
      if (match.kind === "known") return { kind: "known", lineId: match.lineId, variant: 0 };
      if (match.kind === "correction") {
        return { kind: "changed", wordings: [{ lineId: match.lineId, variant: 0, text: match.current }], closest: 0 };
      }
      return MISSING;
    }
    if (row.source !== "quests" || !row.text) return MISSING;
    const text = row.text;
    const moment = momentNamed(row);
    if (moment) {
      const lines = byMoment.get(`${row.locale}|${moment}`);
      if (!lines?.length) return MISSING;
      return stateOfMoment(lines, text, row.locale, readerGenderOf(row.meta));
    }
    const npcId = npcOf(row);
    const lines = npcId === null ? undefined : byNpc.get(spokenKey({ locale: row.locale, npcId, followup: isFollowup(row) }));
    if (npcId !== null && otherBody(row, bodies.get(npcId))) return MISSING;
    const same = lines?.find((line) => sameLine(line.text, text));
    return same ? { kind: "known", lineId: same.lineId, variant: same.variant } : MISSING;
  });
}

export type ContributionTab = "contributions" | "corrections";

/**
 * Which tab of /contributions a stored row is listed on, or null for none.
 *
 * A "changed" row is a correction, accepted or not: accepting an English one rewrites what the
 * line speaks (correction.ts), not the printed text it is compared on, so it still differs and
 * is still listed there. In another language, and for a page, it becomes known. A "known" row still
 * waiting on triage is on neither -- it is one intake would now drop, kept only because it was
 * stored first or the corpus caught up since (scripts/drop-known-contributions.mts clears them).
 * Any other accepted row stays where it was accepted from, whatever the corpus says now: an
 * accepted line is usually known precisely because accepting it wrote it.
 */
export function tabOf(status: ContributionStatus, state: LineState): ContributionTab | null {
  if (state.kind === "changed") return "corrections";
  if (status === "accepted") return "contributions";
  if (state.kind === "known" && status === "new") return null;
  return "contributions";
}
