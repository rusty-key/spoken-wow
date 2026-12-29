/**
 * Narrating one book page, on the shared queue's terms.
 *
 * Deliberately the places narrator's voice: the design calls for one narrator across the
 * section, and resolving a second would be a second answer to "who reads this", with
 * nothing asking the question. Everything from resolving it to committing the take is
 * lib/generation/narrated.ts, shared with places; what is here is finding a page and
 * deciding whether it can be voiced.
 */
import "server-only";

import { failure } from "@/lib/generation/errors";
import { layoutOf, type Layout } from "@/lib/generation/layout";
import { joinPages } from "@/lib/generation/page-cuts";
import { markTextOverrideSpoken } from "@/lib/text-overrides/store";
import {
  regenerateNarrated,
  regenerateTogether,
  type NarratedLine,
  type TogetherResult,
} from "@/lib/generation/narrated";
import type { RegenerateResult } from "@/lib/generation/regenerate";

import { catalogue, type BookPage } from "./catalogue";
import { shownPage } from "./tools";
import { BASE_LANG, type Lang } from "@/lib/lang";
import type { Speaker } from "@/lib/generation/speakers/speaker";
import { gameOf } from "@/lib/teams/store";

async function pageFor(lineId: string, lang: Lang): Promise<BookPage | undefined> {
  return (await catalogue(lang)).find((candidate) => candidate.id === lineId);
}

export async function regenerateBookLine(
  lineId: string,
  createdBy: string,
  options: { speaker: Speaker; lang?: Lang; batchId?: string },
): Promise<RegenerateResult> {
  const lang = options.lang ?? BASE_LANG;

  const page = await pageFor(lineId, lang);
  if (!page) {
    return { ok: false, failure: { ...failure("bad-request", `no page ${lineId}`), status: 404 } };
  }

  // The 88 pages the game has and nothing can speak: empty, a placeholder, or holding a
  // substitution token the client fills in at runtime. Refused here as well as filtered in
  // the explorer, because the queue can be handed an id directly.
  if (!page.generatable || !page.spoken.trim()) {
    return {
      ok: false,
      failure: {
        ...failure("bad-request", `${lineId} cannot be voiced: ${page.skipReason ?? "no text"}`),
        status: 409,
        fatal: false,
      },
    };
  }

  const line = await narratedPage(page, options.speaker, lang);
  const result = await regenerateNarrated(
    "readables",
    line,
    createdBy,
    { ...options, lang },
  );
  if (result.ok) await markOverride(page, line, lang);
  return result;
}

/** An S3 model reads a page's breaks for pauses; every other is sent it flowing. */
function keepsLines(speaker: Speaker): boolean {
  return layoutOf(speaker.provider, speaker.modelId) === "fish-s3";
}

async function narratedPage(page: BookPage, speaker: Speaker, lang: Lang): Promise<NarratedLine> {
  const lines = keepsLines(speaker);
  return {
    lineId: page.id,
    file: page.file,
    spoken: lines ? page.spokenLines : page.spoken,
    // Word times count on whitespace, so the paragraphs of an S3 model's form change nothing.
    shown: shownPage(page.text, lang, await gameOf(lang)),
    hash: lines ? page.hashLines : page.hash,
  };
}

async function markOverride(page: BookPage, { hash }: NarratedLine, lang: Lang): Promise<void> {
  if (!page.override) return;
  await markTextOverrideSpoken({ source: "readables", lang, lineId: page.id, text: page.override.text, hash });
}

/**
 * What goes between two pages where the first is complete. A space on fish.audio's S2 models, which
 * are sent each paragraph on its own: a break would start the voice over at the next page.
 */
const PAGE_PAUSE: Record<Layout, string> = { elevenlabs: "\n", fish: " ", "fish-s3": "\n\n", voicestudio: "\n" };

/** Pages nothing can speak are left out, and the reading goes on past them. */
export async function regenerateBook(
  bookId: string,
  createdBy: string,
  options: { speaker: Speaker; lang?: Lang },
): Promise<TogetherResult> {
  const lang = options.lang ?? BASE_LANG;
  const pages = (await catalogue(lang))
    .filter((page) => page.bookId === bookId && page.generatable && page.spoken.trim())
    .sort((a, b) => a.pageNumber - b.pageNumber);
  if (pages.length === 0) {
    return { ok: false, failure: { ...failure("bad-request", `no page of book ${bookId} can be voiced`), status: 404 } };
  }

  const lines = await Promise.all(pages.map((page) => narratedPage(page, options.speaker, lang)));
  const text = joinPages(
    pages.map((page, i) => ({ spoken: lines[i].spoken, lines: page.spokenLines })),
    PAGE_PAUSE[layoutOf(options.speaker.provider, options.speaker.modelId)],
  );
  const result = await regenerateTogether("readables", lines, text, createdBy, { ...options, lang });
  if (result.ok) await Promise.all(pages.map((page, i) => markOverride(page, lines[i], lang)));
  return result;
}
