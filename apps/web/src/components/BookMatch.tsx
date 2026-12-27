"use client";

/** Which page or book a readables contribution is, and the controls to say otherwise. */
import { useState } from "react";

import { useLang, usePlace } from "@/components/LangProvider";
import { LiteButton } from "@/components/LiteControls";
import { useUiText } from "@/components/UiTextProvider";
import type { BookSummary } from "@/lib/contributions/triage";
import { fill } from "@/lib/site-text/format";
import { wowheadEntityUrl } from "@/lib/wowhead";

/** A book a row can be placed in. */
export type BookChoice = { bookId: string; title: string; pages: number };

/**
 * What the book field may say -> the book it names, or null for a new book. A title more than
 * one book has carries its book's id.
 */
export type BookLabels = ReadonlyMap<string, BookChoice | null>;

export function bookLabels(books: readonly BookChoice[], newBook: string): BookLabels {
  const titles = new Map<string, number>([[newBook, 1]]);
  for (const book of books) titles.set(book.title, (titles.get(book.title) ?? 0) + 1);
  const labels = new Map<string, BookChoice | null>([[newBook, null]]);
  for (const book of books) labels.set(titles.get(book.title)! > 1 ? `${book.title} · #${book.bookId}` : book.title, book);
  return labels;
}

/** What a moderator says a readables row is, as api/contributions/page takes it; null clears it. */
export type MatchAnswer = { lineId: string } | { bookId: string; pageNumber: number } | { newBook: true } | null;

/** The datalist MatchCell's book field offers, rendered once for a whole table. */
export function BookList({ id, books }: { id: string; books: BookLabels }) {
  const t = useUiText();
  return (
    <datalist id={id}>
      {[...books].map(([label, choice]) => (
        <option key={label} value={label}>
          {choice
            ? choice.pages === 1
              ? t.contributions.onePage
              : fill(t.contributions.pagesCount, { n: choice.pages })
            : null}
        </option>
      ))}
    </datalist>
  );
}

/**
 * A readables row's match: what the matcher (or a moderator) decided it is, linked where it names a
 * page, and the controls to say otherwise -- a book from the table's list and a page number, or
 * a new book. Clear drops a moderator's answer and lets the matcher decide again.
 */
export function MatchCell({
  book,
  books,
  listId,
  busy,
  locked,
  onSave,
}: {
  book: BookSummary;
  books: BookLabels;
  /** The BookList the book field offers. */
  listId: string;
  busy: boolean;
  locked: boolean;
  onSave: (answer: MatchAnswer) => void;
}) {
  const t = useUiText();
  const lang = useLang();
  const place = usePlace();
  const [choice, setChoice] = useState("");
  const [pageNumber, setPageNumber] = useState(String(book.number ?? 1));
  const picked = books.get(choice.trim());
  const isNew = picked === null;
  const valid = picked !== undefined && (isNew || (/^\d+$/.test(pageNumber.trim()) && Number(pageNumber.trim()) > 0));
  const shown = book.title ? `${book.title}${book.number ? ` p.${book.number}` : ""}` : null;
  const moderated = "via" in book.match && book.match.via === "moderator";

  return (
    <div className="flex flex-col gap-1">
      {shown ? (
        <span className="text-muted-foreground truncate" title={shown}>
          {shown}
        </span>
      ) : null}
      {book.href ? (
        <a href={book.href} className="truncate hover:underline" title={book.label}>
          {book.label}
        </a>
      ) : (
        <span className="truncate" title={book.label}>
          {book.label}
        </span>
      )}
      {book.candidates.length > 0 ? (
        <ul className="flex max-h-56 max-w-[14rem] flex-col gap-2 overflow-y-auto whitespace-normal">
          {book.candidates.map((candidate) => (
            <li key={candidate.key} className="border-l pl-2">
              <div className="flex flex-wrap items-baseline gap-x-1">
                {candidate.href ? (
                  <a href={candidate.href} className="hover:underline">
                    {candidate.label}
                  </a>
                ) : (
                  <span>{candidate.label}</span>
                )}
                <span className="text-muted-foreground">#{candidate.bookId}</span>
                {candidate.owner ? (
                  <a
                    href={wowheadEntityUrl(lang, candidate.owner.kind === "object" ? "gameobject" : "item", candidate.owner.id)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-muted-foreground hover:underline"
                  >
                    {candidate.owner.kind} {candidate.owner.id} wh↗
                  </a>
                ) : null}
              </div>
              {candidate.excerpt ? <p className="text-muted-foreground line-clamp-2">{candidate.excerpt}</p> : null}
              {locked ? null : (
                <LiteButton
                  variant="outline"
                  className="mt-0.5 h-6 px-2 text-xs"
                  disabled={busy}
                  onClick={() => onSave(candidate.answer)}
                >
                  {t.contributions.thisOne}
                </LiteButton>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {locked ? null : (
        <form
          className="flex flex-wrap items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid) return;
            onSave(picked ? { bookId: picked.bookId, pageNumber: Number(pageNumber.trim()) } : { newBook: true });
          }}
        >
          <input
            required
            list={listId}
            aria-label={t.contributions.book}
            placeholder={t.contributions.book}
            value={choice}
            onChange={(event) => setChoice(event.target.value)}
            className="h-7 w-40 rounded border bg-transparent px-1.5 text-xs"
          />
          <input
            required={!isNew}
            disabled={isNew}
            inputMode="numeric"
            pattern="\d+"
            aria-label={t.contributions.page}
            value={pageNumber}
            onChange={(event) => setPageNumber(event.target.value)}
            className="h-7 w-10 rounded border bg-transparent px-1.5 text-xs"
          />
          <LiteButton type="submit" variant="outline" className="h-7 px-2 text-xs" disabled={busy || !valid}>
            {t.contributions.matchBook}
          </LiteButton>
          {book.match.kind !== "new-book" ? (
            <LiteButton
              variant="ghost"
              className="h-7 px-1.5 text-xs"
              disabled={busy}
              title={t.contributions.newBook}
              onClick={() => onSave({ newBook: true })}
            >
              {t.contributions.newBookShort}
            </LiteButton>
          ) : null}
          {moderated ? (
            <LiteButton variant="ghost" className="h-7 px-1.5 text-xs" disabled={busy} onClick={() => onSave(null)}>
              {t.contributions.clearPick}
            </LiteButton>
          ) : null}
        </form>
      )}
    </div>
  );
}

