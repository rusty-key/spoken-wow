# Voice actor agreement

Every voice actor accepts the Volunteer Voice Acting & AI Protection Agreement on the site before
their first upload. It replaces signing a PDF with each actor.

## Where an actor meets it

- **`/agreement`**: anyone can read it, and anyone signed in can accept, withdraw, or mail
  themselves their copy. The profile links it for everyone who records or has accepted.
- **An invite** that grants `record` links it on the invite page.
- **The drop zone** on an explorer shows a link to it in place of the zone until the actor accepts.
- **`POST /api/recordings`** refuses an upload with a 403 without a standing acceptance. This is
  the gate. The other three only point at it.

## What is kept

`actor_agreement` (migration 0159) holds one row per acceptance: the version, the SHA-256 of the
offer text the page showed, the legal and credit names, the account's email, the time, and the IP
and user agent. That is a simple electronic signature under eIDAS art. 25. A trigger keeps an
acceptance's terms fixed and a withdrawal permanent. Rows outlive the account, as proof of what was
licensed.

Each recording stores the acceptance it was uploaded under (`recording.agreementId`). The licence
attaches upload by upload, because German law (UrhG 40 via 79) needs written form for a grant
covering performances not yet made.

The pack credits a recording under the acceptance's credit name, not the account's display name.

## The signed copy

Each side gets the signed copy by email: the filled text, and the same as a PDF
(`apps/web/src/lib/agreement/pdf.ts`), laid out like the original PDF with the acceptance record
where the signatures were. The actor can download the PDF from `/agreement` or have it mailed
again. Each acceptance keeps its filled text (`signed`), and every copy is drawn from that, so a
copy of an earlier version is of the words accepted then. The PDF uses Helvetica, so a character
it lacks prints as `?`; the email text keeps it exactly.

## Languages

English is the agreement. On a language's pages a checked translation sits beside it, clause by
clause, with a note that the English is binding (clause 5 says so too). A language without one
shows English alone. German is the only translation so far.

The acceptance keeps which translation was shown (`shownLang`), and its hash covers both texts.
Add a translation to `TRANSLATIONS` in `apps/web/src/lib/agreement/text.ts` only once a native
speaker has checked it.

## Versions

The text lives in `apps/web/src/lib/agreement/text.ts`. Any change to the English bumps
`AGREEMENT_VERSION`. Then every actor accepts again before their next upload. A translation names
the version it was checked against and is not shown once that is out of date. The page refuses an
acceptance whose hash is not the current offer's.

## Withdrawing

Withdrawing ends the licence for new uploads and mails the project's address and the actor. An
acceptance of an earlier version can be withdrawn too: it still licenses the uploads made under it.

Removing the actor's recordings from packs is done by hand, within 30 days (clause 4).
`/back/agreements` lists every actor who withdrew and has not accepted again, with the deadline
and how many files still ship their recording. An actor drops off the owed list once none does.

## Setup

The site needs the project's side in `app.env`: `SPOKEN_AGREEMENT_CREATOR_NAME`,
`SPOKEN_AGREEMENT_CREATOR_HANDLE` and `SPOKEN_AGREEMENT_CREATOR_EMAIL`. Without all three the page
shows that nobody can accept yet, and every upload is refused.
