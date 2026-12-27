"use client";

/** Which page or book a readables contribution is, and the controls to say otherwise. */
import { useState } from "react";

import { namesOneBook } from "@readables-tools/lib/owners.mjs";

import { useLang } from "@/components/LangProvider";
import { LiteButton } from "@/components/LiteControls";
import { useUiText } from "@/components/UiTextProvider";
import type { BookOwner } from "@/lib/contributions/book-match";
import type { BookSummary } from "@/lib/contributions/triage";
import { fill } from "@/lib/site-text/format";
import { wowheadEntityUrl } from "@/lib/wowhead";

/** A book a row can be placed in. */
export type BookChoice = { bookId: string; title: string; pages: number };

/** What the book field may say -> the book it names. A title more than one book has carries its book's id. */
export type BookLabels = ReadonlyMap<string, BookChoice>;

export function bookLabels(books: readonly BookChoice[]): BookLabels {
  const titles = new Map<string, number>();
  for (const book of books) titles.set(book.title, (titles.get(book.title) ?? 0) + 1);
  const labels = new Map<string, BookChoice>();
  for (const book of books) labels.set(titles.get(book.title)! > 1 ? `${book.title} · #${book.bookId}` : book.title, book);
  return labels;
}

/** What a moderator says a readables row is, as api/contributions/page takes it; null clears it. */
export type MatchAnswer = { lineId: string } | { bookId: string; pageNumber: number } | { newBook: true; owner?: BookOwner } | null;

/** The datalist MatchCell's book field offers, rendered once for a whole table. */
export function BookList({ id, books }: { id: string; books: BookLabels }) {
  const t = useUiText();
  return (
    <datalist id={id}>
      {[...books].map(([label, choice]) => (
        <option key={label} value={label}>
          {choice.pages === 1 ? t.contributions.onePage : fill(t.contributions.pagesCount, { n: choice.pages })}
        </option>
      ))}
    </datalist>
  );
}

/** Some objects are placed under dozens of ids. */
const OWNERS_SHOWN = 3;

function OwnerLink({ owner }: { owner: BookOwner }) {
  const lang = useLang();
  return (
    <a
      href={wowheadEntityUrl(lang, owner.kind === "object" ? "gameobject" : "item", owner.id)}
      target="_blank"
      rel="noreferrer"
      className="text-muted-foreground hover:underline"
    >
      {owner.kind} #{owner.id}
    </a>
  );
}

/** The items and objects that open a book, each linked to Wowhead, or that none is known. */
export function OwnerLinks({ owners }: { owners: readonly BookOwner[] }) {
  const t = useUiText();
  if (owners.length === 0) return <span className="text-muted-foreground">{t.contributions.noBookId}</span>;
  const rest = owners.slice(OWNERS_SHOWN);
  return (
    <span className="inline-flex flex-wrap gap-x-1.5">
      {owners.slice(0, OWNERS_SHOWN).map((owner) => (
        <OwnerLink key={`${owner.kind}:${owner.id}`} owner={owner} />
      ))}
      {rest.length > 0 ? (
        <span className="text-muted-foreground" title={rest.map(({ kind, id }) => `${kind} #${id}`).join(", ")}>
          +{rest.length}
        </span>
      ) : null}
    </span>
  );
}

/** The id to offer a new book: the client's own, unless it opens the book the row is being moved out of. */
function suggestedOwner(book: BookSummary): BookOwner | undefined {
  if (book.match.kind === "new-book" && book.matchedOwners.length > 0) return book.matchedOwners[0];
  return book.sentOwners.find(
    ({ kind, id }) => namesOneBook(kind, id) && !book.matchedOwners.some((own) => own.kind === kind && own.id === id),
  );
}

/** A new book and the item or object that opens it, by which its other pages find it. */
function NewBookForm({
  suggested,
  busy,
  onSave,
}: {
  suggested: BookOwner | undefined;
  busy: boolean;
  onSave: (answer: MatchAnswer) => void;
}) {
  const t = useUiText();
  const [kind, setKind] = useState<BookOwner["kind"]>(suggested?.kind ?? "item");
  const [entry, setEntry] = useState(suggested ? String(suggested.id) : "");
  const typed = entry.trim();
  const owner = /^\d+$/.test(typed) && Number(typed) > 0 ? { kind, id: Number(typed) } : null;
  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (owner) onSave({ newBook: true, owner });
        else if (typed === "") onSave({ newBook: true });
      }}
    >
      <p className="text-muted-foreground text-xs whitespace-normal">{t.contributions.newBookHow}</p>
      <div className="flex flex-wrap items-center gap-1">
        <select
          aria-label={t.contributions.bookIdKind}
          value={kind}
          onChange={(event) => setKind(event.target.value as BookOwner["kind"])}
          className="h-7 rounded border bg-transparent px-1 text-xs"
        >
          <option value="item">item</option>
          <option value="object">object</option>
        </select>
        <input
          inputMode="numeric"
          pattern="\s*\d*\s*"
          aria-label={t.contributions.bookId}
          placeholder={t.contributions.bookId}
          value={entry}
          onChange={(event) => setEntry(event.target.value)}
          className="h-7 w-28 rounded border bg-transparent px-1.5 text-xs"
        />
        <LiteButton type="submit" variant="outline" className="h-7 px-2 text-xs" disabled={busy || (!owner && typed !== "")}>
          {t.contributions.startNewBook}
        </LiteButton>
        {owner ? <OwnerLink owner={owner} /> : null}
      </div>
    </form>
  );
}

/**
 * A readables row's match: what the matcher (or a moderator) decided it is, linked where it names a
 * page, and the controls to say otherwise -- a book from the table's list and a page number, or
 * a new book and its id. Clear drops a moderator's answer and lets the matcher decide again.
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
  listId: string;
  busy: boolean;
  locked: boolean;
  onSave: (answer: MatchAnswer) => void;
}) {
  const t = useUiText();
  const [choice, setChoice] = useState("");
  const [pageNumber, setPageNumber] = useState(String(book.number ?? 1));
  const picked = books.get(choice.trim());
  const [starting, setStarting] = useState(false);
  const valid = picked !== undefined && /^\d+$/.test(pageNumber.trim()) && Number(pageNumber.trim()) > 0;
  const shown = book.title ? `${book.title}${book.number ? ` p.${book.number}` : ""}` : null;
  const moderated = "via" in book.match && book.match.via === "moderator";

  return (
    <div className="flex flex-col gap-1">
      {shown ? (
        <span className="text-muted-foreground truncate" title={shown}>
          {shown}
        </span>
      ) : null}
      <OwnerLinks owners={book.sentOwners} />
      {book.href ? (
        <a href={book.href} className="truncate hover:underline" title={book.label}>
          {book.label}
        </a>
      ) : (
        <span className="truncate" title={book.label}>
          {book.label}
        </span>
      )}
      {book.match.kind === "ambiguous" ? null : <OwnerLinks owners={book.matchedOwners} />}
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
                {candidate.owner ? <OwnerLink owner={candidate.owner} /> : null}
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
            if (picked && valid) onSave({ bookId: picked.bookId, pageNumber: Number(pageNumber.trim()) });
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
            required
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
          <LiteButton
            variant="ghost"
            className="h-7 px-1.5 text-xs"
            disabled={busy}
            aria-expanded={starting}
            title={t.contributions.newBook}
            onClick={() => setStarting((open) => !open)}
          >
            {t.contributions.newBookShort}
          </LiteButton>
          {moderated ? (
            <LiteButton variant="ghost" className="h-7 px-1.5 text-xs" disabled={busy} onClick={() => onSave(null)}>
              {t.contributions.clearPick}
            </LiteButton>
          ) : null}
        </form>
      )}
      {starting && !locked ? (
        <NewBookForm suggested={suggestedOwner(book)} busy={busy} onSave={onSave} />
      ) : null}
    </div>
  );
}
