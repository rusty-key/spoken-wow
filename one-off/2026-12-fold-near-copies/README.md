# 2026-12: six near copies of books fold into the book they copy

**Not run yet.** See `../README.md`.

## What it does

An English text that differs from ours by a word was accepted as a book of its own. `folds.json`
lists the six, each with the book it copies. `fold.mjs` moves the copy's texts, takes, reports and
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

The pages were read side by side first: each number holds the same page in both books.

## Steps

1. `one-off/2026-12-fold-near-copies/run.sh` reports what it would do and rolls back.
2. `one-off/2026-12-fold-near-copies/run.sh --apply` first saves the tables it changes to
   `~/spoken-backups` on this machine, then commits. It rolls back by itself if a text or take
   would be lost.

## Rehearsal

On a copy of production from before the two letters were accepted: four of the six books folded, 12
pages, with all 21310 texts and 36755 takes kept.
