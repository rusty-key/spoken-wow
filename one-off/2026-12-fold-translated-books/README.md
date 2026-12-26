# 2026-12: translated books fold into their English ones

**Run on 2026-12-26.** Not to be run again. See `../README.md`.

## What it does

A player's client sends a book's words with no page id, so a book first seen in German became a
book of its own beside the English one. `folds.json` lists 488 such books and the 183 books they
are translations of. `fold.mjs` moves each one's texts, takes, reports and contributions to the
English book's pages (`absorb`, as an import does), and the old ids stay as aliases, so packs
already shipped still play.

Where both had a page in the same language in different words, one text is current and the other
is history:

- a readable text beats a "page missing" note, scrambled Elvish, or the English text;
- a player's text beats the world database's, because the addon finds a page by the words on
  the screen;
- otherwise the English book's stays.

A team that had a take of both keeps the one of the text that stays.

## How the pairs were chosen

A model proposed them and each was then read beside its English book, including how it ends: five
druid letters matched by their first lines but send the reader to Darnassus, where the only
English letter says Thunder Bluff. Those five are left out.

## Steps

1. Deploy #1806 first. Without it a fold takes other teams' voices off the page.
2. `one-off/2026-12-fold-translated-books/run.sh` reports what it would do and rolls back.
   Books already folded, or gone since, are listed as skipped.
3. `one-off/2026-12-fold-translated-books/run.sh --apply` first saves the tables it changes to
   `~/spoken-backups` on this machine, then commits. It rolls back by itself if a text or take
   would be lost.

It is one transaction of about six minutes on the droplet. Someone saving a take or a page of one
of these books meanwhile waits for it, so nobody should be voicing or editing books then.

## Rehearsal

On a copy of production's database from 2026-12-25: 1075 books became 587, all 21310 texts and
36755 takes were kept, and a second run skipped everything.

## Result

On production, the same as the rehearsal: 1075 books became 587, with all 21310 texts and 36755
takes kept. 1043 pages folded, and none were skipped.
