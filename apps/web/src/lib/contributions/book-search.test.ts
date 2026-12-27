import { describe, expect, it } from "vitest";

import { indexCorpus } from "./book-match";
import { BOOKS_FOUND, searchBooks } from "./book-search";

function page(lineId: string, bookId: string, pageNumber: number, texts: Record<string, string>, titles: Record<string, string>) {
  return {
    lineId, bookId, pageNumber, ownerKind: null, ownerIds: [],
    texts: new Map(Object.entries(texts)), titles: new Map(Object.entries(titles).map(([lang, title]) => [lang, [title]])),
  };
}

const corpus = indexCorpus([
  page("b:1", "1", 1, { koKR: "부관 블레이크 고드윈" }, { koKR: "수도원 기록관" }),
  page("b:2", "2", 1, { enUS: "Commander Primwell Skye" }, { enUS: "Archivists of the Monastery" }),
  page("b:3", "3", 1, { enUS: "First page" }, { enUS: "Skye's Journal" }),
  page("b:4", "3", 2, { enUS: "Second page, on Primwell" }, { enUS: "Skye's Journal" }),
]);
const find = (typed: string, pageNumber = 1) => searchBooks(corpus, { locale: "koKR", pageNumber }, typed).books;

describe("searchBooks", () => {
  it("finds a book with nothing in the row's language, by its English title or text", () => {
    for (const typed of ["archivists", "PRIMWELL commander"]) {
      expect(find(typed)).toMatchObject([{ bookId: "2", label: "Archivists of the Monastery p.1", excerpt: "Commander Primwell Skye" }]);
    }
  });

  it("lists books by title first, each once, at the page asked", () => {
    expect(find("skye", 2).map((book) => book.answer)).toEqual([{ bookId: "3", pageNumber: 2 }, { lineId: "b:2" }]);
  });

  it("answers a match in the text with the page that has it, whatever page was asked", () => {
    expect(find("second").map((book) => book.answer)).toEqual([{ lineId: "b:4" }]);
  });

  it("never joins words of two languages, or finds anything for no words", () => {
    expect(find("고드윈 commander")).toEqual([]);
    expect(find("  ")).toEqual([]);
  });

  it("says when it leaves some out", () => {
    const many = indexCorpus(Array.from({ length: BOOKS_FOUND + 1 }, (_, n) => page(`b:${n}`, `${n}`, 1, { enUS: "x" }, { enUS: "A Letter" })));
    const found = searchBooks(many, { locale: "enUS", pageNumber: 1 }, "letter");
    expect(found.books).toHaveLength(BOOKS_FOUND);
    expect(found.more).toBe(true);
  });
});
