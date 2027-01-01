import { describe, expect, it } from "vitest";

import { bookCandidates, bookMatchOf, indexCorpus, matchBook, matchedOwners, sameTitledBooks, type BookCorpus, type BookMatchInput } from "./book-match";

function page(lineId: string, bookId: string, pageNumber: number, texts: Record<string, string>, titles: Record<string, string>, owner?: [ "object" | "item", number ]) {
  return {
    lineId, bookId, pageNumber,
    ownerKind: owner?.[0] ?? null, ownerIds: owner ? [owner[1]] : [],
    texts: new Map(Object.entries(texts)), titles: new Map(Object.entries(titles).map(([lang, title]) => [lang, [title]])),
  };
}

const corpus: BookCorpus = indexCorpus([
    page("b:38", "38", 1, { enUS: "Stoutmantle --", esES: "Stoutmantle -- Qué descaro", esMX: "Mantorrecio: Hay que tener osadía" }, { enUS: "Wiley's Note", esES: "Nota de Wiley", esMX: "Nota de Wiley" }, ["item", 1]),
    page("b:39", "38", 2, { enUS: "They have a vast network", esMX: "Han mandado construir" }, { enUS: "Wiley's Note", esES: "Nota de Wiley", esMX: "Nota de Wiley" }, ["item", 1]),
    page("b:500", "500", 1, { enUS: "Dust one." }, { enUS: "A Dusty Tome" }),
    page("b:600", "600", 1, { enUS: "Dust two." }, { enUS: "A Dusty Tome" }),
    page("b:340", "340", 1, { esMX: "Carta de reclutamiento" }, { esES: "Registro de Reclutamiento", esMX: "Registro de Reclutamiento" }, ["item", 7]),
    page("b:341", "341", 1, { esMX: "Carta de reclutamiento" }, { esES: "Registro de Reclutamiento", esMX: "Registro de Reclutamiento" }, ["item", 8]),
    page("b:342", "342", 1, { esMX: "Carta de reclutamiento" }, { esES: "Otro registro" }, ["item", 9]),
    page("b:800", "800", 1, { enUS: "Twin" }, { enUS: "Twin Book" }, ["item", 50]),
    page("b:801", "801", 1, { enUS: "Other" }, { enUS: "Twin Book Two" }, ["item", 50]),
    page("b:900", "900", 1, { enUS: "Same", esES: "Igual" }, { enUS: "Nine" }),
    page("b:901", "901", 1, { enUS: "Same", esES: "Distinto" }, { enUS: "Ten" }),
    page("b:950", "950", 1, { esES: "Linea uno\nlinea dos" }, { esES: "  Espaciado  " }),
  ]);

function row(over: Partial<BookMatchInput>): BookMatchInput {
  return { locale: "esES", text: null, meta: {}, matchLineId: null, matchBookId: null, matchPageNumber: null, matchNewBook: false,
    matchOwnerKind: null, matchOwnerId: null, ...over };
}

describe("bookCandidates", () => {
  it("is empty for a match that is not ambiguous", () => {
    expect(bookCandidates({ kind: "known", lineId: "b:38", via: "text" }, corpus, row({}))).toEqual([]);
  });

  it("answers with the page when the words matched, and tells same-titled pages apart", () => {
    const found = bookCandidates({ kind: "ambiguous", candidates: ["b:340", "b:341"] }, corpus, row({ locale: "esMX" }));
    expect(found.map((c) => c.answer)).toEqual([{ lineId: "b:340" }, { lineId: "b:341" }]);
    expect(found.map((c) => c.owner)).toEqual([{ kind: "item", id: 7 }, { kind: "item", id: 8 }]);
    expect(found[0]).toMatchObject({ label: "Registro de Reclutamiento p.1", bookId: "340", excerpt: "Carta de reclutamiento" });
  });

  it("answers with the book and the row's page number when only the title matched", () => {
    const found = bookCandidates({ kind: "ambiguous", candidates: ["500", "600"] }, corpus, row({ locale: "enUS", meta: { number: "1" } }));
    expect(found.map((c) => c.answer)).toEqual([{ bookId: "500", pageNumber: 1 }, { bookId: "600", pageNumber: 1 }]);
    expect(found.map((c) => c.excerpt)).toEqual(["Dust one.", "Dust two."]);
  });

  it("shows the book's first page and says so when the book has no such page", () => {
    const [found] = bookCandidates({ kind: "ambiguous", candidates: ["500"] }, corpus, row({ locale: "enUS", meta: { number: "3" } }));
    expect(found).toMatchObject({ label: "A Dusty Tome p.3 (new page)", lineId: "b:500", answer: { bookId: "500", pageNumber: 3 } });
  });

  it("leaves out a candidate the corpus no longer has", () => {
    expect(bookCandidates({ kind: "ambiguous", candidates: ["b:12345", "12345"] }, corpus, row({}))).toEqual([]);
  });
});

describe("matchedOwners", () => {
  it("lists every id that opens the book, whichever page has it, the client's own first", () => {
    const book = indexCorpus([
      page("b:1", "1", 1, { enUS: "One" }, {}, ["object", 5]),
      page("b:2", "1", 2, { enUS: "Two" }, {}),
      page("b:3", "1", 3, { enUS: "Three" }, {}, ["item", 6]),
    ]);
    const match = { kind: "correction", lineId: "b:2", current: "Two", via: "title" } as const;
    expect(matchedOwners(match, book, row({}))).toEqual([{ kind: "object", id: 5 }, { kind: "item", id: 6 }]);
    expect(matchedOwners(match, book, row({ meta: { item: "6" } }))).toEqual([{ kind: "item", id: 6 }, { kind: "object", id: 5 }]);
  });

  it("is the moderator's id for a new book", () => {
    const match = { kind: "new-book", title: "", pageNumber: 1, via: "moderator" } as const;
    expect(matchedOwners(match, corpus, row({ matchNewBook: true, matchOwnerKind: "item", matchOwnerId: 77 }))).toEqual([{ kind: "item", id: 77 }]);
  });
});

describe("sameTitledBooks", () => {
  // Two books of one title: 272124's notes, and 270312's verse, whose page 4 has no English yet.
  const title = { enUS: "Translated Tale" };
  const tales = indexCorpus([
    page("b:n1", "notes", 3, { enUS: "When the <rock> broke" }, title, ["item", 272124]),
    page("b:n2", "notes", 4, { enUS: "The city was broken, and the clever <plot?>" }, title),
    page("b:v1", "verse", 1, { esES: "Un dios despierto" }, { esES: "Historia traducida" }, ["item", 270312]),
    page("b:v2", "verse", 3, { enUS: "When the stone shattered" }, title),
    page("b:v3", "verse", 4, { esES: "El plan hecho añicos" }, { esES: "Historia traducida" }),
  ]);
  const verse = row({ locale: "enUS", text: "A plan asunder", meta: { book: "Translated Tale", number: "4" }, matchBookId: "notes", matchPageNumber: 4 });

  it("offers the other book of a correction's title, named and owned though that page is neither", () => {
    const match = matchBook(verse, tales);
    expect(match).toMatchObject({ kind: "correction", lineId: "b:n2" });
    const found = sameTitledBooks(match, tales, verse);
    expect(found).toEqual([
      expect.objectContaining({
        answer: { bookId: "verse", pageNumber: 4 },
        label: "Translated Tale p.4",
        excerpt: "El plan hecho añicos",
        owner: { kind: "item", id: 270312 },
      }),
    ]);
    // Taking the offer fills the empty page and leaves the other book's words alone.
    expect(matchBook({ ...verse, matchBookId: "verse" }, tales)).toMatchObject({ kind: "translation", lineId: "b:v3" });
  });

  it("offers nothing where no other book has the title", () => {
    const only = row({ text: "Otra nota", meta: { book: "Nota de Wiley", number: "1" } });
    expect(sameTitledBooks(matchBook(only, corpus), corpus, only)).toEqual([]);
  });
});

describe("matchBook", () => {
  it("finds a page by another language's exact words, as a correction where this language differs", () => {
    expect(matchBook(row({ text: "Mantorrecio: Hay que tener osadía", meta: { book: "Nota de Wiley", number: "1" } }), corpus))
      .toEqual({ kind: "correction", lineId: "b:38", current: "Stoutmantle -- Qué descaro", via: "text" });
  });

  it("calls a page this language has with the same words known", () => {
    expect(matchBook(row({ text: "Stoutmantle -- Qué descaro" }), corpus)).toMatchObject({ kind: "known", lineId: "b:38" });
  });

  it("calls a page this language lacks a translation", () => {
    expect(matchBook(row({ text: "Han mandado construir" }), corpus)).toMatchObject({ kind: "translation", lineId: "b:39", via: "text" });
  });

  it("places by title and number when the words are new", () => {
    expect(matchBook(row({ text: "Otras palabras", meta: { book: "Nota de Wiley", number: "2" } }), corpus))
      .toMatchObject({ kind: "translation", lineId: "b:39", via: "title" });
    expect(matchBook(row({ text: "Otras palabras", meta: { book: "Nota de Wiley", number: "3" } }), corpus))
      .toEqual({ kind: "new-page", bookId: "38", pageNumber: 3, via: "title" });
  });

  it("never guesses between two books of one title", () => {
    expect(matchBook(row({ locale: "enUS", text: "Dust three.", meta: { book: "A Dusty Tome", number: "1" } }), corpus))
      .toEqual({ kind: "ambiguous", candidates: ["500", "600"] });
  });

  describe("a title the corpus has on another book", () => {
    // Item 4100's note and item 282419's are both "Crumpled Note", and the corpus has only the first.
    const zanzil = "Fleeing from the Zanzil in that rotting boat seemed wise at the time, but I start to think death would have been a more suitable fate.";
    const sword = "$N, you've got a good sword arm and I've taken notice. Things are a fine mess here on Zephras Isle, there's no doubt about that.";
    const notes = indexCorpus([
      page("b:308", "308", 1, { enUS: zanzil, koKR: "그 썩어가는 배를 타고 잔질로부터 도망치는 것이 그 당시에는 현명해 보였지만" }, { enUS: "Crumpled Note", koKR: "구겨진 쪽지" }, ["item", 4100]),
    ]);
    const meta = { book: "Crumpled Note", number: "1" };

    it("leaves the page to a moderator when its words are another page's", () => {
      expect(matchBook(row({ locale: "enUS", text: sword, meta }), notes)).toEqual({ kind: "ambiguous", candidates: ["308"] });
      expect(matchBook(row({ locale: "enUS", text: sword, meta: { ...meta, item: "282419" } }), notes))
        .toEqual({ kind: "ambiguous", candidates: ["308"] });
    });

    it("compares a language written without spaces too", () => {
      const korean = { ...meta, book: "구겨진 쪽지" };
      expect(matchBook(row({ locale: "koKR", text: "$N 님, 검을 다루는 솜씨가 제법이더군요. 줄곧 눈여겨보고 있었습니다.", meta: korean }), notes))
        .toEqual({ kind: "ambiguous", candidates: ["308"] });
      expect(matchBook(row({ locale: "koKR", text: "그 썩어가는 배를 타고 잔질로부터 도망치는 것이 그때는 현명해 보였지만", meta: korean }), notes))
        .toMatchObject({ kind: "correction", lineId: "b:308", via: "title" });
    });

    it("corrects the page when most of the words are its own", () => {
      expect(matchBook(row({ locale: "enUS", text: zanzil.replace("wise", "clever"), meta }), notes))
        .toMatchObject({ kind: "correction", lineId: "b:308", via: "title" });
    });

    it("takes the moderator's word that the page was rewritten", () => {
      expect(matchBook(row({ locale: "enUS", text: sword, meta, matchBookId: "308", matchPageNumber: 1 }), notes))
        .toMatchObject({ kind: "correction", lineId: "b:308", via: "moderator" });
    });
  });

  it("starts a new book when nothing matches", () => {
    expect(matchBook(row({ text: "Trotamundos de los elfos:", meta: { book: "Instrucciones del consejero Nazgrel", number: "1" } }), corpus))
      .toEqual({ kind: "new-book", title: "Instrucciones del consejero Nazgrel", pageNumber: 1, via: "none" });
  });

  it("matches by the item that was read before anything else", () => {
    expect(matchBook(row({ text: "Otras palabras", meta: { item: "1", number: "2" } }), corpus))
      .toMatchObject({ kind: "translation", lineId: "b:39", via: "owner" });
  });

  it("tells two books of one title apart by the object that was read", () => {
    const tomes = indexCorpus([
      page("b:500", "500", 1, { enUS: "Dust one." }, { enUS: "A Dusty Tome", esES: "Tomo" }, ["object", 21]),
      page("b:600", "600", 1, { enUS: "Dust two." }, { enUS: "A Dusty Tome", esES: "Tomo" }, ["object", 22]),
    ]);
    const meta = { book: "Tomo", number: "1" };
    expect(matchBook(row({ text: "Polvo", meta }), tomes)).toEqual({ kind: "ambiguous", candidates: ["500", "600"] });
    expect(matchBook(row({ text: "Polvo", meta: { ...meta, object: "22" } }), tomes))
      .toEqual({ kind: "translation", lineId: "b:600", via: "owner" });
  });

  it("places a page by its words within the owner's book where the server's number is off", () => {
    const meta = { item: "1", number: "1" };
    expect(matchBook(row({ text: "They have a vast network", meta }), corpus))
      .toEqual({ kind: "translation", lineId: "b:39", via: "owner" });
    expect(matchBook(row({ locale: "enUS", text: "They have a vast network", meta }), corpus))
      .toEqual({ kind: "known", lineId: "b:39", via: "owner" });
  });

  it("takes a moderator's answer over every guess", () => {
    expect(matchBook(row({ text: "Mantorrecio: Hay que tener osadía", matchLineId: "b:39" }), corpus))
      .toMatchObject({ kind: "translation", lineId: "b:39", via: "moderator" });
    expect(matchBook(row({ text: "x", matchBookId: "500", matchPageNumber: 4 }), corpus))
      .toEqual({ kind: "new-page", bookId: "500", pageNumber: 4, via: "moderator" });
    expect(matchBook(row({ text: "x", meta: { book: "Nota de Wiley", number: "1" }, matchNewBook: true }), corpus))
      .toEqual({ kind: "new-book", title: "Nota de Wiley", pageNumber: 1, via: "moderator" });
  });

  it("puts a new book's page in the book once another of its pages has made it", () => {
    const marked = row({ text: "x", meta: { number: "2" }, matchNewBook: true, matchOwnerKind: "item", matchOwnerId: 77 });
    expect(matchBook(marked, corpus)).toMatchObject({ kind: "new-book", via: "moderator" });
    const made = indexCorpus([...corpus.pages, page("b:n1", "n1", 1, { enUS: "One" }, { enUS: "Made" }, ["item", 77])]);
    expect(matchBook(marked, made)).toEqual({ kind: "new-page", bookId: "n1", pageNumber: 2, via: "moderator" });
  });

  it("calls two pages with the same words in any language ambiguous", () => {
    const twin = indexCorpus([...corpus.pages, page("b:700", "700", 1, { enUS: "Dust one." }, { enUS: "Another" })]);
    expect(matchBook(row({ locale: "deDE", text: "Dust one." }), twin)).toEqual({ kind: "ambiguous", candidates: ["b:500", "b:700"] });
  });
  it("falls through to the words when the owner id is one the corpus does not know", () => {
    expect(matchBook(row({ text: "Han mandado construir", meta: { object: "999999", number: "2" } }), corpus))
      .toMatchObject({ kind: "translation", lineId: "b:39", via: "text" });
  });
  describe("a letter taken out of the mailbox", () => {
    // Every copy is the Plain Letter, item 8383, whatever its words.
    const letters = indexCorpus([
      page("b:nsfk", "nsfk", 1, { deDE: "Hallo nochmal, $N" }, { deDE: "Schlichter Brief" }, ["item", 8383]),
    ]);

    it("is not matched by the letter's item", () => {
      expect(matchBook(row({ locale: "esMX", text: "¡Saludos, joven $c!", meta: { item: "8383", book: "Carta lisa", number: "1" } }), letters))
        .toEqual({ kind: "new-book", title: "Carta lisa", pageNumber: 1, via: "none" });
    });

    it("is not matched by the letter's title", () => {
      expect(matchBook(row({ locale: "deDE", text: "Seid gegrüßt, $c!", meta: { item: "8383", book: "Schlichter Brief", number: "1" } }), letters))
        .toEqual({ kind: "new-book", title: "Schlichter Brief", pageNumber: 1, via: "none" });
    });

    it("is not matched by the letter's title when the client sent no item", () => {
      expect(matchBook(row({ locale: "deDE", text: "Seid gegrüßt, $c!", meta: { book: "Schlichter Brief", number: "1" } }), letters))
        .toEqual({ kind: "new-book", title: "Schlichter Brief", pageNumber: 1, via: "none" });
    });

    it("leaves a book of the same title alone when another item or object opened it", () => {
      for (const opener of ["item", "object"]) {
        expect(matchBook(row({ locale: "deDE", text: "Hallo nochmal, $C", meta: { [opener]: "12", book: "Schlichter Brief", number: "1" } }), letters))
          .toMatchObject({ kind: "correction", lineId: "b:nsfk", via: "title" });
      }
    });

    it("is not told apart from pages with the same words by the letter's title", () => {
      const twins = indexCorpus([
        page("b:x", "x", 1, { enUS: "Lok'tar, $N!" }, { deDE: "Schlichter Brief" }, ["item", 8383]),
        page("b:y", "y", 1, { enUS: "Lok'tar, $N!" }, { enUS: "Orders" }),
      ]);
      expect(matchBook(row({ locale: "deDE", text: "Lok'tar, $N!", meta: { item: "8383", book: "Schlichter Brief", number: "1" } }), twins))
        .toEqual({ kind: "ambiguous", candidates: ["b:x", "b:y"] });
    });

    it("is still matched by its words", () => {
      expect(matchBook(row({ locale: "deDE", text: "Hallo nochmal, $N", meta: { item: "8383", book: "Schlichter Brief", number: "1" } }), letters))
        .toMatchObject({ kind: "known", lineId: "b:nsfk", via: "text" });
    });
  });

  it("falls through when an owner id names two books", () => {
    expect(matchBook(row({ text: "Twin", meta: { item: "50", number: "1" } }), corpus))
      .toMatchObject({ kind: "translation", lineId: "b:800", via: "text" });
  });

  it("falls through a moderator's page that no longer exists", () => {
    expect(matchBook(row({ text: "Han mandado construir", matchLineId: "b:gone" }), corpus))
      .toMatchObject({ kind: "translation", lineId: "b:39", via: "text" });
  });

  it("prefers the page that has these words in this language when other languages repeat them", () => {
    expect(matchBook(row({ text: "Same", locale: "esES" }), corpus)).toEqual({ kind: "ambiguous", candidates: ["b:900", "b:901"] });
    const tie = indexCorpus([page("b:a", "a", 1, { esES: "Eco" }, {}), page("b:b", "b", 1, { enUS: "Eco" }, {})]);
    expect(matchBook(row({ text: "Eco", locale: "esES" }), tie)).toMatchObject({ kind: "known", lineId: "b:a", via: "text" });
  });

  it("calls a whitespace or line-ending difference known", () => {
    expect(matchBook(row({ text: "  Linea uno\r\nlinea dos \n" }), corpus)).toMatchObject({ kind: "known", lineId: "b:950" });
  });

  it("never matches whitespace-only words to a page", () => {
    expect(matchBook(row({ text: " \r\n " }), corpus)).toMatchObject({ kind: "new-book", via: "none" });
  });

  it("trims the corpus's titles too", () => {
    expect(matchBook(row({ text: "Linea uno\nlinea tres", meta: { book: "Espaciado", number: "1" } }), corpus))
      .toMatchObject({ kind: "correction", lineId: "b:950", via: "title" });
  });

  it("narrows identical words by the contributor's title, then page number", () => {
    expect(matchBook(row({ text: "Carta de reclutamiento", meta: { book: "Otro registro", number: "1" } }), corpus))
      .toMatchObject({ kind: "translation", lineId: "b:342", via: "text" });
    const split = indexCorpus([
      page("b:1", "1", 1, { esMX: "Igual" }, { esES: "Carta" }),
      page("b:2", "1x", 2, { esMX: "Igual" }, { esES: "Carta" }),
    ]);
    expect(matchBook(row({ text: "Igual", meta: { book: "Carta", number: "2" } }), split))
      .toMatchObject({ kind: "translation", lineId: "b:2", via: "text" });
  });

  it("stays ambiguous when the title leaves none or several", () => {
    expect(matchBook(row({ text: "Carta de reclutamiento", meta: { book: "Ninguno", number: "1" } }), corpus))
      .toEqual({ kind: "ambiguous", candidates: ["b:340", "b:341", "b:342"] });
    expect(matchBook(row({ text: "Carta de reclutamiento", meta: { book: "Registro de Reclutamiento", number: "1" } }), corpus))
      .toEqual({ kind: "ambiguous", candidates: ["b:340", "b:341"] });
  });

  it("tries the contributor's title against the titles in any language when its own has no pages", () => {
    const letters = indexCorpus([
      page("b:340", "340", 1, { esMX: "Igual" }, { esMX: "Carta de reclutamiento" }),
      page("b:341", "341", 1, { esMX: "Igual" }, { esMX: "Carta de reclutamiento firmada" }),
    ]);
    expect(matchBook(row({ text: "Igual", meta: { book: "Carta de reclutamiento", number: "1" } }), letters))
      .toMatchObject({ kind: "translation", lineId: "b:340", via: "text" });
  });

  it("matches 2,000 rows against 1,200 pages quickly", () => {
    const pages = Array.from({ length: 1200 }, (_, i) =>
      page(`b:s${i}`, `s${i}`, 1, { enUS: `English words ${i}`, esMX: `Palabras ${i}` }, { enUS: `Book ${i}`, esMX: `Libro ${i}` }, ["item", 100000 + i]));
    const big = indexCorpus(pages);
    const start = performance.now();
    for (let i = 0; i < 2000; i++) {
      const n = i % 1500;
      matchBook(row({ text: `Palabras ${n}`, meta: { book: `Libro ${n}`, number: "1" } }), big);
    }
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("bookMatchOf", () => {
  it("takes a match as the table sent it back", () => {
    const match = { kind: "new-page", bookId: "n1", pageNumber: 2, via: "title" };
    expect(bookMatchOf(match)).toBe(match);
    expect(bookMatchOf({ kind: "ambiguous", candidates: ["b:1", "b:2"] })).toBeDefined();
  });

  it("drops anything else", () => {
    expect(bookMatchOf(undefined)).toBeUndefined();
    expect(bookMatchOf({ kind: "translation" })).toBeUndefined();
    expect(bookMatchOf({ kind: "new-book", title: "T", pageNumber: "2" })).toBeUndefined();
    expect(bookMatchOf({ kind: "ambiguous", candidates: [1] })).toBeUndefined();
    expect(bookMatchOf({ kind: "elsewhere", lineId: "b:1" })).toBeUndefined();
  });
});
