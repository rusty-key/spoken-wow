# 2026-12: seven copies of books fold into the book they copy

**Run on 2026-12-27.** Not to be run again. See `../README.md`.

## What it does

An English text that is ours, or differs by a word, was accepted as a book of its own. `folds.json`
lists the seven, each with the book it copies. `fold.mjs` moves the copy's texts, takes, reports and
contributions to that book's pages, and the old ids stay as aliases, so packs already shipped
still play. It is the script of `../2026-12-fold-translated-books/`, with another list.

| Folds | Into the one with | Because the copy |
| --- | --- | --- |
| Memories of Valor | "Merrick" | has `$N` there; it also holds the other languages' pages |
| Advisor Nazgrel's Instructions | "The Darkspear" | has `$N` there; it also holds Korean and Russian |
| Plain Letter from Katherine | "Light be with you" | has `$N` there |
| Plain Letter from Winter | "Greatfather Winter" | says "Great-father" |
| The Rebellion in Eldre'Thalas, Part 1 | the whole book | is page 1 with one more full stop |
| Encrypted Letter | the item's own page, 2432 | is the same page with two typos fixed, which 2432 takes over |
| Vine-Wrapped Scroll | the English book | holds the other languages' pages, and English page 2 again |

The English texts of the first two copies were deleted on the site on 2026-12-27; their other
languages are still in the copy, which English then lists as a book with no text.

The pages were read side by side first: each number holds the same page in both books.

## Steps

1. `one-off/2026-12-fold-near-copies/run.sh` reports what it would do and rolls back.
2. `one-off/2026-12-fold-near-copies/run.sh --apply` first saves the tables it changes to
   `~/spoken-backups` on this machine, then commits. It rolls back by itself if a text or take
   would be lost.

## Rehearsal

On a copy of production from before the two letters were accepted: five of the seven books folded, 14
pages, with all 21310 texts and 36755 takes kept.

## Result

On production, 620 books became 614, with all 21361 texts and 36793 takes kept. 15 pages folded.
The copy of Katherine's Plain Letter was skipped: it was gone before the script ran.
