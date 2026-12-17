-- The encoding a team's packs ship (scripts/lib/encodings.mjs). Null ships ogg-q0-44k, as every
-- team did before. Additive: no team changes until a site owner sets it, after encoding the team's
-- takes in the new profile (docs/platform/TEAMS.md, *Pack encoding*).
alter table "team" add column if not exists "packProfile" text
  check ("packProfile" in ('ogg-q0-44k', 'ogg-q0-44k-soft'));
