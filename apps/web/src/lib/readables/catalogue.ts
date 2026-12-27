// The readables corpus, built from `book_line`.
//
// SERVER ONLY. The table is the corpus; the addon's Data/*.lua is an export of it, so the
// app reads the table and never the files -- reading the Lua here would show whatever was
// last exported and committed, and would let the explorer list pages it cannot save.
//
// Pure helpers still come from the pipeline (lib/readables/tools.ts): normalising and hashing
// are the same operations the CLI performs, and a second implementation here is how the app
// and the generated audio start disagreeing about what is stale.

import "server-only";

import { query } from "@/lib/db";
import type { Game } from "@/lib/game";
import type { LiveRecording } from "@/lib/recordings/live";
import { memoByLang, memoByTeamLang } from "@/lib/memo";
import { bookPageStamp, nameStamp, versionStamp } from "@/lib/stamp";
import { loadDirtyContext, NO_DIRT, type DirtyContext } from "@/lib/generation/dirty";

import { isLetterCopyTitle, namesOneBook } from "@readables-tools/lib/owners.mjs";

import { ownerEntityKind, type OwnerKind } from "./filters";
import {
  spokenText,
  spokenLines,
  spokenHash,
  textHash,
  fileFor,
  isGeneratable,
  spokenWithTitle,
  pageKeyOf,
  lineIdOfKey,
} from "./tools";
import { playerWordsColumn, speakPlayerTokens } from "@/lib/player-words";
import { layoutOf } from "@/lib/generation/layout";
import type { TakeProvider } from "@/lib/generation/providers";
import { madeByOf, type MadeBy } from "@/lib/takes/made-by";
import { liveTakes } from "@/lib/takes/store";
import { tableOf } from "@/lib/tables";
import { gameOf, readAs } from "@/lib/teams/store";
import { readTextOverrides, stampsWithOverrides, viewOf } from "@/lib/text-overrides/store";
import type { OverrideView } from "@/lib/text-overrides/types";

import { BASE_LANG, type Lang } from "@/lib/lang";


/** One voiceable page of one book. */
export type BookPage = {
  /** 'b:1381' or 'b:n{uuid}'. naming.mjs owns the format. */
  id: string;
  /** '1381' or 'n{uuid}': the landing URL's and the addon's name for the page. */
  key: string;
  /** The world database's pageTextID; null for a page only a player's client has shown. */
  pageId: number | null;
  /** Two pages share it exactly when they are one book. */
  bookId: string;
  pageNumber: number;
  pageCount: number;
  /** The owning object's or item's name. Not unique: two objects are "A Dusty Tome". */
  title: string;
  ownerKind: OwnerKind | null;
  ownerIds: number[];
  material: number;
  /** The page as the client shows it. */
  text: string;
  /** What is actually sent to ElevenLabs: markup gone, paragraphs flattened. */
  spoken: string;
  /** sha1 of `spoken`. Compared against a take's hash to detect staleness. */
  hash: string;
  /** What fish.audio's S3 models are sent instead: the page's paragraphs and line breaks kept. */
  spokenLines: string;
  /** sha1 of `spokenLines`, the hash an S3 take is compared against. */
  hashLines: string;
  /** Store-relative and extension-less, e.g. '1381'. */
  file: string;
  /** False for the 88 pages the game has but nothing can voice, and for a page another
   *  language has not translated. */
  generatable: boolean;
  skipReason: string | null;
  /** What this language has not written; another language's words stand in, marked. */
  missing?: { text: boolean; title: boolean };
  /** The English page, for a translator to work from. Absent when reading English. */
  english?: string;
  /** The owner's English name, likewise. */
  englishTitle?: string;
  /** The acting team's rewrite of `text`, which `spoken`, `hash` and `generatable` then follow. */
  override?: OverrideView;
};

/** The live take for a page, as the explorer needs it. Mirrors the places shape. */
export type Take = {
  version: number;
  file: string;
  textHash: string;
  provider: TakeProvider;
  chars: number;
  credits: number | null;
  durationSec: number | null;
  bytes: number;
  modelId: string | null;
  voiceId: string | null;
  generatedAt: string;
  /** How many takes exist in total. 1 means there is nothing to go back to. */
  takes: number;
};

/**
 * Everything database-backed, passed into the pure search rather than fetched by it. The
 * split lib/places/catalogue.ts makes, and the reason the filtering is testable with no
 * database.
 */
export type SearchContext = {
  takes: Map<string, Take>;
  /**
   * What the lexicon has changed lately, and what somebody has already judged fine. Carried
   * rather than resolved into a set, because the rule needs the page's text as well as its
   * take. See lib/generation/dirty.ts.
   */
  dirt: DirtyContext;
  /** lineId -> how many reports are still open. The count only; the bodies are on /reports. */
  reports: Map<string, number>;
  /**
   * lineId -> who and what made the live take. Absent unless the viewer works in the
   * language: the author is a person's name, and a visitor has no use for it.
   */
  madeBy?: Map<string, MadeBy>;
  /** file -> its live voice-actor recording. Absent for anybody who does not record here. */
  recordings?: Map<string, LiveRecording>;
};

export const EMPTY_CONTEXT: SearchContext = {
  takes: new Map(),
  dirt: NO_DIRT,
  reports: new Map(),
};

/**
 * The corpus is empty, so there is nothing to show.
 *
 * Worth its own type rather than an empty list: between a fresh database and the first
 * import this is the normal state, and a page that says "run the import" is a better
 * answer than one that looks like the game has no books in it.
 */
export class CorpusEmpty extends Error {
  constructor(lang: Lang = BASE_LANG) {
    super(
      lang === BASE_LANG
        ? "book_line holds no English pages -- seed it with: make readables-extract && " +
            "make readables-import (and check DATABASE_URL points at the database you mean)"
        : `book_line holds no ${lang} pages yet`,
    );
    this.name = "CorpusEmpty";
  }
}

/**
 * Whether a thrown thing is that, across the module boundary.
 *
 * By name rather than `instanceof`, for the reason lib/places/catalogue.ts gives: `next dev`
 * re-evaluates modules, so a route can be handed an error built by a different evaluation
 * of this file, and the two classes are not the same constructor. The name survives.
 */
export function isCorpusEmpty(error: unknown): boolean {
  return error instanceof Error && error.name === "CorpusEmpty";
}

/** One memo per game and language (lib/memo.ts), so switching between two does not rebuild each time. */
const baseKey = Symbol.for("spoken.readables-base.by-lang");
const catalogueKey = Symbol.for("spoken.readables-catalogue.by-lang");

/**
 * What the corpus's rows are, as one comparable value (lib/stamp.ts).
 *
 * Validated rather than invalidated, exactly as the places catalogue is and for the same
 * reason: this app runs two pm2 workers, so a memo one worker drops after a save is a memo
 * the other keeps serving.
 */
async function stampOf(game: Game, lang: Lang): Promise<string> {
  const { sql, params } = stampSql(game, lang);
  const rows = await query<{ stamp: string }>(`select ${sql} as "stamp"`, params);
  return rows[0]?.stamp ?? "";
}

function stampSql(game: Game, lang: Lang): { sql: string; params: unknown[] } {
  return {
    sql: `(${versionStamp(tableOf(game, "book_line"), `"lang" = $1`)} || '|' ||
           ${versionStamp(tableOf(game, "book_line"), `"lang" = '${BASE_LANG}'`)} || '|' ||
           ${bookPageStamp(game)} || '|' ||
           ${nameStamp(game, ["item", "gameobject"])} || '|' ||
           -- voiced() speaks a team's tokens in its row's words, so they are part of a page.
           coalesce((select ${playerWordsColumn(game)}::text from "language" where "code" = $1), ''))`,
    params: [lang],
  };
}

/**
 * A page as a narrator would be sent it: its $N, $C and $R spoken as the language's words
 * (player-words.ts) before the pipeline's own rules flatten it, hash it and judge it. The
 * hash is of that same string, so a take and the page it is compared against agree.
 *
 * Judged here rather than read off the row: the extract and the site's own saves wrote a
 * page holding a $N down as `substitution`, which the word now speaks. isGeneratable is the
 * extract's rule, so asking it again changes nothing else.
 */
function voiced(game: Game, text: string, lang: Lang, title?: string) {
  const said = speakPlayerTokens(text, lang, null, game);
  const heading = title && speakPlayerTokens(title, lang, null, game);
  const spoken = heading ? spokenWithTitle(heading, said) : spokenText(said);
  const lines = heading ? spokenWithTitle(heading, said, spokenLines) : spokenLines(said);
  // Hashed as sent: the title's line break is the one newline spoken text keeps. Without a
  // title this is textHash(said), so no other page's take moves.
  return {
    spoken,
    hash: spokenHash(spoken),
    spokenLines: lines,
    hashLines: spokenHash(lines),
    ...isGeneratable(said),
  };
}

/**
 * The title a page is read with: the book's, on its first page only, and only in the
 * language being read -- an English name standing in for an untranslated one is shown,
 * marked, and never said. Adding it changed every first page's hash, which is the point:
 * their takes are stale until they are read again with it.
 */
function spokenTitle(pageNumber: number, title: string | undefined): string | undefined {
  return pageNumber === 1 ? title : undefined;
}

type PageRow = {
  lineId: string;
  pageTextId: number | null;
  bookId: string;
  pageNumber: number;
  pageCount: number;
  ownerKind: OwnerKind | null;
  ownerIds: number[] | null;
  material: number | null;
  text: string | null;
  title: string | null;
  englishText: string | null;
  englishTitle: string | null;
  /** Any language's title, for a page neither this language nor English names. */
  anyTitle: string | null;
};

/**
 * Every page that exists, with this language's words where it has them. Where it has none, the
 * page is still listed -- its place is a fact about the world -- with English, or any language,
 * standing in, marked `missing`, and never voiced.
 *
 * A title is the owner's name in entity_name when the page has an owner, and otherwise the
 * page's own book_line title, as for a page a player's client showed.
 */
async function build(game: Game, lang: Lang): Promise<BookPage[]> {
  const [rows, names] = await Promise.all([
    query<PageRow>(
      `select p."lineId", p."pageTextId", p."bookId", p."pageNumber",
              count(*) over (partition by p."bookId")::int as "pageCount",
              p."ownerKind", p."ownerIds", p."material",
              l."text", l."title", e."text" as "englishText", e."title" as "englishTitle",
              (select a."title" from ${tableOf(game, "book_line")} a
                where a."lineId" = p."lineId" and a."isCurrent" and trim(a."title") <> ''
                order by a."lang" limit 1) as "anyTitle"
         from ${tableOf(game, "book_page")} p
         left join ${tableOf(game, "book_line")} l on l."lineId" = p."lineId" and l."lang" = $1 and l."isCurrent"
         left join ${tableOf(game, "book_line")} e on e."lineId" = p."lineId" and e."lang" = $2 and e."isCurrent"
        where p."aliasOf" is null
        order by p."bookId", p."pageNumber"`,
      [lang, BASE_LANG],
    ),
    query<{ kind: string; entityId: string; name: string }>(
      `select "kind", "entityId", "name" from ${tableOf(game, "entity_name")}
        where "lang" = $1 and "kind" in ('item', 'gameobject') and "isCurrent"`,
      [lang],
    ),
  ]);
  if (rows.length === 0) throw new CorpusEmpty(lang);
  const owned = new Map(names.map((row) => [`${row.kind}:${row.entityId}`, row.name]));

  // A page with an owner is titled by the owner's name in this language and by nothing else:
  // book_line's title is the English owner name for an extracted page. A page without an owner
  // takes its book's first page's title, as that page resolves it, so every page of a book reads
  // under one name; only where that page is ownerless and untitled does the page fall back to
  // its own. An empty title is no title.
  const named = (title: string | null | undefined) => (title?.trim() ? title : undefined);
  const ownTitle = (row: PageRow): string | undefined => {
    if (!row.ownerKind) return named(row.title);
    if (lang === BASE_LANG) return named(row.englishTitle);
    const ownerIds = row.ownerIds ?? [];
    return ownerIds.length ? named(owned.get(`${ownerEntityKind(row.ownerKind)}:${ownerIds[0]}`)) : undefined;
  };
  const first = new Map<string, { title: string | undefined; owned: boolean }>();
  for (const row of rows) {
    if (!first.has(row.bookId)) first.set(row.bookId, { title: ownTitle(row), owned: row.ownerKind !== null });
  }

  return rows.map((row) => {
    const ownerIds = row.ownerIds ?? [];
    const book = first.get(row.bookId)!;
    const title = row.ownerKind ? ownTitle(row) : book.owned ? book.title : book.title ?? ownTitle(row);
    const shown = title ?? named(row.englishTitle) ?? named(row.anyTitle) ?? "";
    const base = {
      id: row.lineId,
      key: pageKeyOf(row.lineId),
      pageId: row.pageTextId,
      bookId: row.bookId,
      pageNumber: row.pageNumber,
      pageCount: row.pageCount,
      title: shown,
      ownerKind: row.ownerKind,
      ownerIds,
      material: row.material ?? 0,
      file: fileFor(pageKeyOf(row.lineId)),
      ...(lang !== BASE_LANG && { english: row.englishText ?? "", englishTitle: row.englishTitle ?? "" }),
    };
    if (row.text === null) {
      return {
        ...base,
        text: row.englishText ?? "",
        spoken: "",
        hash: textHash(""),
        spokenLines: "",
        hashLines: textHash(""),
        generatable: false,
        skipReason: "untranslated",
        missing: { text: true, title: title === undefined },
      };
    }
    return {
      ...base,
      text: row.text,
      ...voiced(game, row.text, lang, spokenTitle(row.pageNumber, title)),
      ...(title === undefined && { missing: { text: false, title: true } }),
    };
  });
}

/**
 * Every page as its original text says it, the same for every team of the language: built from
 * shared tables alone, so it is memoised per game and language and teams share the build.
 */
export async function baseCatalogue(lang: Lang = BASE_LANG): Promise<BookPage[]> {
  return gameCatalogue(await gameOf(lang), lang);
}

export async function gameCatalogue(game: Game, lang: Lang): Promise<BookPage[]> {
  return baseAt(game, lang, await stampOf(game, lang));
}

function baseAt(game: Game, lang: Lang, stamp: string): Promise<BookPage[]> {
  return memoByLang(baseKey, `${game}:${lang}`, stamp, () => build(game, lang));
}

/**
 * The base with the acting team's overrides laid on: an overridden page speaks, and is judged
 * stale and voiceable against, its override. A team with none gets the base itself.
 */
export async function catalogue(lang: Lang = BASE_LANG): Promise<BookPage[]> {
  const game = await gameOf(lang);
  const stamps = await stampsWithOverrides("readables", lang, stampSql(game, lang));
  return memoByTeamLang(catalogueKey, lang, `${stamps.stamp}|${stamps.overrides}`, () => overlay(game, lang, stamps));
}

async function overlay(game: Game, lang: Lang, stamps: { stamp: string; overrides: string }): Promise<BookPage[]> {
  const [base, overrides] = await Promise.all([
    baseAt(game, lang, stamps.stamp),
    readTextOverrides("readables", lang, stamps.overrides),
  ]);
  if (overrides.size === 0) return base;
  return base.map((page) => {
    const override = overrides.get(page.id);
    const said = override && spokenOverride(game, page, override.text, lang);
    return said ? { ...page, ...said, override: viewOf(override, page.text) } : page;
  });
}

function spokenOverride(game: Game, page: BookPage, text: string, lang: Lang): ReturnType<typeof voiced> | undefined {
  // A page with no text of its own has nothing for an override to stand on.
  if (page.missing?.text) return undefined;
  // An English title standing in for the language's own is shown but never said.
  const title = page.missing?.title ? undefined : page.title;
  return voiced(game, text, lang, spokenTitle(page.pageNumber, title));
}

/**
 * The hashes a take of a page speaking `text` as its override can carry: the flowing form's,
 * then the line-kept one's. Empty where the overlay ignores the override.
 */
export async function overrideSpokenHashes(lang: Lang, lineId: string, text: string): Promise<string[]> {
  const game = await gameOf(lang);
  const page = (await gameCatalogue(game, lang)).find((p) => p.id === lineId);
  const said = page && spokenOverride(game, page, text, lang);
  return said ? [...new Set([said.hash, said.hashLines])] : [];
}

/** `seesMadeBy`: whether the viewer works in the language. See SearchContext.madeBy. */
export async function loadContext(
  lang: Lang = BASE_LANG,
  seesMadeBy = false,
): Promise<SearchContext> {
  const [takeRows, reportRows, dirt] = await Promise.all([
    liveTakes("readables", lang),
    // Grouped in the database rather than counted here: resolved rows are the ones that
    // accumulate, and there is no reason to carry them across to drop them. `lineId is not
    // null` excludes a report about the project, which belongs to no line.
    readAs<{ lineId: string; open: number }>(
      lang,
      `select "lineId", count(*)::int as "open"
         from "report"
        where "source" = 'readables' and "status" = 'open' and "lineId" is not null
          and "lang" = $1
        group by "lineId"`,
      [lang],
    ),
    loadDirtyContext("readables", lang),
  ]);

  return {
    takes: new Map(
      takeRows.map((row) => [
        row.lineId,
        {
          version: row.version,
          file: row.file,
          textHash: row.spokenHash ?? "",
          provider: row.provider,
          chars: row.characters ?? 0,
          credits: row.credits,
          durationSec: row.durationSec,
          bytes: row.bytes,
          modelId: row.modelId,
          voiceId: row.voiceId,
          generatedAt: row.createdAt.toISOString(),
          takes: row.takes,
        },
      ]),
    ),
    reports: new Map(reportRows.map((row) => [row.lineId, row.open])),
    dirt,
    ...(seesMadeBy && { madeBy: new Map(takeRows.map((row) => [row.lineId, madeByOf(row)])) }),
  };
}

/**
 * Whether a lineId names a page that exists.
 *
 * `report` has no foreign key onto `book_line`, so this is what stands between a typo and a
 * row nothing will ever show or clean up. Every route accepting a lineId from outside calls it.
 */
export async function isKnownLine(game: Game, lineId: string): Promise<boolean> {
  return (await gameCatalogue(game, BASE_LANG)).some((page) => page.id === lineId);
}

/** One page, by the key the addon and the landing URL know it as: '1381' or 'n{uuid}'. */
export async function pageById(game: Game, key: string, lang: Lang = BASE_LANG): Promise<BookPage | undefined> {
  return pageIn(game, key, () => gameCatalogue(game, lang));
}

/** pageById in the acting team's catalogue, for a page that shows what the team's take says. */
export async function teamPageById(key: string, lang: Lang = BASE_LANG): Promise<BookPage | undefined> {
  return pageIn(await gameOf(lang), key, () => catalogue(lang));
}

async function pageIn(
  game: Game,
  key: string,
  pages: () => Promise<BookPage[]>,
): Promise<BookPage | undefined> {
  const keyed = lineIdOfKey(key);
  if (!keyed) return undefined;
  // A minted page folded into a real one is still addressed by its old key, from packs and
  // reports already out.
  const rows = await query<{ aliasOf: string | null }>(
    `select "aliasOf" from ${tableOf(game, "book_page")} where "lineId" = $1`,
    [keyed],
  );
  const lineId = rows[0]?.aliasOf ?? keyed;
  return (await pages()).find((page) => page.id === lineId);
}

/**
 * A player's copied letter with no text in this language. Every letter is titled Plain Letter, so
 * nothing pairs one with its translation, and its row would stay empty for good.
 */
export function isAbsentLetter({
  missing,
  title,
  ownerKind,
  ownerIds,
}: Pick<BookPage, "missing" | "title" | "ownerKind" | "ownerIds">): boolean {
  const ownedByBook = ownerKind !== null && ownerIds.some((id) => namesOneBook(ownerKind, id));
  return Boolean(missing?.text) && isLetterCopyTitle(title) && !ownedByBook;
}

/** The book dropdown's options, derived from the corpus rather than hardcoded. */
export type BookFacet = { bookId: string; title: string; pages: number; ownerKind: OwnerKind | null };

/**
 * The book dropdown without absent letters. Placing a contribution needs them, because a reviewer
 * who recognises a letter can put its translation in the right one.
 */
export async function listedBookFacets(lang: Lang = BASE_LANG): Promise<BookFacet[]> {
  return facetsOf((await baseCatalogue(lang)).filter((page) => !isAbsentLetter(page)));
}

export async function bookFacets(lang: Lang = BASE_LANG): Promise<BookFacet[]> {
  return facetsOf(await baseCatalogue(lang));
}

function facetsOf(pages: BookPage[]): BookFacet[] {
  const books = new Map<string, BookFacet>();

  for (const page of pages) {
    const existing = books.get(page.bookId);
    if (existing) {
      existing.pages++;
    } else {
      books.set(page.bookId, {
        bookId: page.bookId,
        title: page.title,
        pages: 1,
        ownerKind: page.ownerKind,
      });
    }
  }

  // By title, then by id: 381 distinct titles cover 404 books, so a stable tiebreak is
  // what keeps two "A Dusty Tome" entries from swapping places between requests.
  return [...books.values()].sort(
    (a, b) => a.title.localeCompare(b.title) || a.bookId.localeCompare(b.bookId, undefined, { numeric: true }),
  );
}

/**
 * The hash a page's live take is held to: the line-kept form's for a take an S3 model made, which
 * was sent the page that way, and the flowing form's for every other.
 */
export function pageHashFor(page: Pick<BookPage, "hash" | "hashLines">, take: Pick<Take, "provider" | "modelId">): string {
  return layoutOf(take.provider, take.modelId) === "fish-s3" ? page.hashLines : page.hash;
}
