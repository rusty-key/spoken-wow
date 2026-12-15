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

## Versions

The text lives in `apps/web/src/lib/agreement/text.ts`. Any change to it bumps
`AGREEMENT_VERSION`. Then every actor accepts again before their next upload. The page refuses an
acceptance whose hash is not the current offer's.

## Withdrawing

Withdrawing ends the licence for new uploads and mails the project's address and the actor. Removing
the actor's recordings from packs is still done by hand, within 30 days (clause 4).

## Setup

The site needs the project's side in `app.env`: `SPOKEN_AGREEMENT_CREATOR_NAME`,
`SPOKEN_AGREEMENT_CREATOR_HANDLE` and `SPOKEN_AGREEMENT_CREATOR_EMAIL`. Without all three the page
shows that nobody can accept yet, and every upload is refused.
