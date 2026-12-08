# Voice actor teams

Design, 2026-12-04. Built. Builds on [`TEAMS.md`](TEAMS.md).

## Why

English's voice actors work inside the team that also runs the AI voices. Their recordings reach
players only as a hand-built overlay (`scripts/audio/acted.mjs`, `make <section>-acted`) on top of
the AI pack, released by a maintainer, not from the site. We want human-voiced packs to stand
apart from the AI ones. They should have their own team, their own packs and their own Release
button, and they should not touch any AI tooling.

The first one splits the voice actors out of English's core team into an English voice actor team.

## Goals

- A team has a **kind**: `ai` (every team today) or `va`. The kind is set when the team is
  founded and never changes.
- **A VA team has nothing AI in it.** While someone works in a VA team, every AI page and API is
  refused or hidden. That covers `/voices` and voice design, the regeneration queue, the take
  generator, `/lexicon`, `/npcs`, generation settings and the provider-key fields on the profile.
  Its role matrix does not offer `regenerate` or `configure`.
- **A VA team admin has the same controls as any team admin.** That covers members and roles,
  Release, storage, pack icons, reports, ignores, text overrides and activity. Text overrides,
  written under `regenerate` in an AI team, are written under `record` in a VA team. *(My call.)*
  Ignored lines stay out of the VA pack, as they do for AI packs.
- **A VA team's packs are built from its recordings.** The Release button builds the team's packs
  the same way it does for an AI team, from the newest live recording of each line instead of the
  live take. A line with no recording is not in the pack.
- Its packs reach players like any team's: through the Manager, named after the team. Players
  install it alone or beside an AI pack. How they combine the two is theirs to decide.

## Non-goals

- Changing how players combine packs. Priority and fallback stay as the addons do them today.
- A "VA" badge or filter in the Manager or on the site's pack listings. The team name already
  shows.
- Retiring `acted.mjs` and the Acted overlays. An AI team can still hold recordings and ship them
  as an overlay.
- CurseForge or GitHub releases for the VA team. Team releases go through the Manager only
  (`TEAMS.md`, *Non-goals*).

## Anti-goals

- An AI page or route a VA team can reach through a gate that checks only the language. Today
  `can()` merges a user's grants across all of a language's teams (`grants/store.ts` `viewerOf`).
  So a VA admin passes `can(regenerate, enUS)` without any change. Checking the kind must happen in
  the shared gate helpers, not route by route.
- A VA pack that ships an AI take for a line nobody recorded.
- Renaming any pack, id or file a player already has. The core enUS team keeps its plain packs.

## Constraints

- Pack folder names are frozen. The VA team joins enUS with `packName = 'slug'`, so its packs are
  `<Pack>_enUS_<slug>`. The core team keeps `plain`, and enUS cannot move teams (migration 0123).
- Migrations are additive: a new `team.kind` column, default `'ai'`, not null, with a trigger
  refusing a change, like `packName`'s.
- A team without plain packs can release only where `SPOKEN_TEAM_RELEASES=1`
  (`releases/droplet.ts` `teamReleasesOpen`). Production has it set already *(user)*. The team must
  be official so its releases skip review.
- A person works in one team per language (migration 0113). Anyone who stays in the core team
  cannot also be a member of the VA team.
- Moving rows between teams is a production data change. The site does it, not a hand edit.

## Approaches

1. **Team kind (picked).** Add a kind to the team. AI gates check the kind of the team being
   worked in, and Release reads recordings for a VA team. The voice actors and their recordings
   move to a new official VA team. This is the only approach that gives the VA admin a full team
   with no AI in it.
2. **Second pack from the core team.** Run the Acted overlay from the Release button, with no new
   team. This is smaller, but the VA admin stays an admin of the AI team.
3. **A VA-only role in the core team** (record plus release). It doesn't give the same controls as
   other admins, and AI pages leak through the shared language grant.

## Design

### Data

- `team.kind text not null default 'ai' check (kind in ('ai','va'))`, frozen by a trigger.
- The founding form for site owners (`teams/found.ts`, `/back/teams`) and team requests take a
  kind, defaulting to `ai`.

### Gates

- One helper decides whether the team being worked in may use AI, from `actingTeams()` and the
  team's kind. Every AI gate goes through it: `canViewVoices`, `canManageVoices`, `requireDesigner`,
  `requireVoiceManager`/`requireVoiceViewer`, the queue and takes routes (`regenerate`), the
  `configure` routes (lexicon, NPCs, race tags), and the user menu's links. In a VA team these
  return 404, like any page a team cannot see.
- `canGrant` and the team role matrix refuse and hide `regenerate` and `configure` in a VA team.
- The profile's provider-key fields (`spendsCredits`) show only for someone with an AI role in
  some team.
- The explorer in a VA team shows recordings, with no take, regenerate or voice columns.

### Releases

- The release job already passes the team (`SPOKEN_RELEASE_TEAM`). For a VA team, the builders read
  the live `recording` rows (the newest not removed, as in `acted.mjs`) in place of `take` rows. They
  re-encode to Ogg with the shared recipe and take lengths from the database.
- Every section the team has recordings in can release: quests, places, readables and bosses. The
  pack has the same shape as an AI team's pack of that section, and lists only the recorded lines.
- The `.toc` credits the actors whose recordings ship, as `acted.mjs` does (`Author`,
  `X-Spoken-Actors`).

### The split

1. A site owner founds the enUS VA team: official, kind `va`, slug packs, and no admin. The site
   owner runs it until a VA admin is named. Site owners act in any team without being members, so
   the one-team rule does not block them. *(User: the site owner runs it for now and reassigns it
   later.)*
2. A site owner action on `/back/teams`, "Move voice actors here", moves members from the core team to the VA team. It
   moves only people whose only role there is `record`. Anyone who also holds another role stays,
   and the action lists them for the site owner to decide. *(User.)*
3. The same action moves every `recording` row of the core team in the language, every version, to
   the VA team, so no file's history is split and the core team keeps no recordings.
   *(My call.)* Activity stays where it was written. Open audio reports on recorded lines stay with
   the core team. *(My call.)* It logs the move as activity, and it is one action, not a hand edit.
4. The VA team starts with a copy of the core team's text overrides and ignores in the language,
   so the text it shows matches what the actors read. *(My call.)*

## What the builder chose

- Builders read one SQL function, `live_clip` (migration 0157), which returns a team's live takes
  or, for a VA team, its live recordings, one row per file. It also returns the upload's format,
  which a recording needs for encoding.
- A recorded line has no word times and no shown text. Both are null.
- The split moves rows only. Audio is found by its hash in whichever bucket holds it, so nothing
  in `recordings/` is copied or deleted.
- The split is for one run. Run again, it copies overrides and ignores again, and it refuses
  with a conflict when the VA team already has a version of a recording that the core team also
  has.
- Tests: a gate test per AI route for a VA team, and a release golden for a VA pack.
