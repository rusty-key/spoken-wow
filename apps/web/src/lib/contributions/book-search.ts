/**
 * The pages a reviewer may mean by what they typed, for placing a readables contribution by hand.
 *
 * Every language is searched: the right book may have no title in the contribution's language,
 * which is how its text ends up matched to another book of the same title.
 */
import { bookCandidates, type BookCandidate, type BookCorpus, type BookMatchInput } from "./book-match";

/** Popover-sized: past this a reviewer types another word sooner than they read on. */
export const BOOKS_FOUND = 30;

export type BooksFound = { books: BookCandidate[]; more: boolean };

/**
 * Books whose title has every typed word come first, each at `pageNumber`, then the pages of other
 * books that have them all in one language's title and text.
 */
export function searchBooks(
  corpus: BookCorpus,
  { locale, pageNumber }: Pick<BookMatchInput, "locale"> & { pageNumber: number },
  typed: string,
): BooksFound {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { books: [], more: false };
  const has = (text: string) => {
    const lower = text.toLowerCase();
    return words.every((word) => lower.includes(word));
  };

  const titled = new Set<string>();
  for (const page of corpus.pages) {
    if ([...page.titles.values()].flat().some(has)) titled.add(page.bookId);
  }
  const worded = corpus.pages.filter(
    (page) =>
      !titled.has(page.bookId) &&
      [...page.texts].some(([lang, text]) => has(`${page.titles.get(lang)?.join("\n") ?? ""}\n${text}`)),
  );

  const found = (candidates: string[]) =>
    bookCandidates({ kind: "ambiguous", candidates }, corpus, { locale, meta: { number: String(pageNumber) } }).sort(
      (a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key, undefined, { numeric: true }),
    );
  const all = [...found([...titled]), ...found(worded.map((page) => page.lineId))];
  return { books: all.slice(0, BOOKS_FOUND), more: all.length > BOOKS_FOUND };
}
