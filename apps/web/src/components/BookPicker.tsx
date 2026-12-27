"use client";

import { SearchIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { useLang, usePlace } from "@/components/LangProvider";
import { Refreshing } from "@/components/Loading";
import { useUiText } from "@/components/UiTextProvider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
// `import type`: these modules are server-only.
import type { BookCandidate } from "@/lib/contributions/book-match";
import type { BooksFound } from "@/lib/contributions/book-search";
import type { BookAnswer } from "@/lib/contributions/store";
import { localeHref, withLang } from "@/lib/lang";
import { fill } from "@/lib/site-text/format";
import { wowheadEntityUrl } from "@/lib/wowhead";

const DEBOUNCE_MS = 250;

/** A page a row may be, with what tells it from the others of its title. */
export function CandidateBook({ candidate }: { candidate: BookCandidate }) {
  const lang = useLang();
  const place = usePlace();
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-1">
        <a href={localeHref(place, candidate.href)} target="_blank" rel="noreferrer" className="hover:underline">
          {candidate.label}
        </a>
        <span className="text-muted-foreground break-all">#{candidate.bookId}</span>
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
    </>
  );
}

/** Places a readables contribution by hand: in a book found by its title or text, or in a new one. */
export default function BookPicker({
  contributionId,
  pageNumber,
  answered,
  isNewBook = false,
  disabled,
  onPick,
}: {
  contributionId: number;
  /** The page number the client showed. */
  pageNumber: number;
  /** Whether a moderator's answer stands, which can be cleared. */
  answered: boolean;
  isNewBook?: boolean;
  disabled: boolean;
  /** Null clears the answer. True when it was saved. */
  onPick: (answer: BookAnswer) => Promise<boolean>;
}) {
  const t = useUiText().contributions;
  const place = usePlace();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [number, setNumber] = useState(String(pageNumber));
  /** What the last search answered, with the search it answers; `found` is null when it failed. */
  const [answer, setAnswer] = useState<{ search: string; found: BooksFound | null } | null>(null);

  const query = typed.trim();
  const search =
    open && query && /^[1-9]\d*$/.test(number.trim())
      ? new URLSearchParams({ id: String(contributionId), q: query, page: number.trim() }).toString()
      : null;
  useEffect(() => {
    if (search === null) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const response = await fetch(withLang(place, `/api/contributions/page?${search}`), { signal: controller.signal }).catch(() => null);
      const found = response?.ok ? ((await response.json().catch(() => null)) as BooksFound | null) : null;
      if (!controller.signal.aborted) setAnswer({ search, found });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, place]);

  const pick = (choice: BookAnswer) => void onPick(choice).then((saved) => saved && setOpen(false));
  const settled = answer !== null && answer.search === search ? answer : null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="bs-btn self-start" disabled={disabled}>
          {t.anotherBook}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="bs bs-drop w-96 max-w-[90vw]">
        <div className="flex items-center gap-2">
          <label className="bs-search h-[30px] min-w-0 flex-1">
            <SearchIcon className="size-4 shrink-0" aria-hidden />
            <input
              type="search"
              value={typed}
              placeholder={t.searchBooks}
              aria-label={t.searchBooks}
              onChange={(event) => setTyped(event.target.value)}
            />
          </label>
          <input
            inputMode="numeric"
            aria-label={t.page}
            title={t.page}
            value={number}
            onChange={(event) => setNumber(event.target.value)}
            className="h-[30px] w-12 rounded border bg-transparent px-1.5 text-sm"
          />
        </div>
        {search === null ? null : settled === null ? (
          <Refreshing />
        ) : settled.found === null ? (
          <p>{t.failed}</p>
        ) : settled.found.books.length === 0 ? (
          <p>{t.noBooksFound}</p>
        ) : (
          <>
            <ul className="divide-border flex max-h-80 flex-col divide-y overflow-y-auto">
              {settled.found.books.map((book) => (
                <li key={book.key} className="flex items-start gap-3 px-2 py-2.5 text-sm">
                  <div id={`${listId}-${book.key}`} className="min-w-0 flex-1">
                    <CandidateBook candidate={book} />
                  </div>
                  <button
                    type="button"
                    className="bs-btn shrink-0"
                    aria-describedby={`${listId}-${book.key}`}
                    disabled={disabled}
                    onClick={() => pick(book.answer)}
                  >
                    {t.thisOne}
                  </button>
                </li>
              ))}
            </ul>
            {settled.found.more ? <p>{fill(t.moreBooks, { n: settled.found.books.length })}</p> : null}
          </>
        )}
        <div className="flex gap-1">
          {isNewBook ? null : (
            <button type="button" className="bs-btn" title={t.newBook} disabled={disabled} onClick={() => pick({ newBook: true })}>
              {t.newBookShort}
            </button>
          )}
          {answered ? (
            <button type="button" className="bs-btn bs-btn-text" disabled={disabled} onClick={() => pick(null)}>
              {t.clearPick}
            </button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
