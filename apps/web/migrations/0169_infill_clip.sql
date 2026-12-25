-- Experimental: a live quests take with the word its $r or $c is read as replaced by a real race or
-- class (fish.audio's Drama 3 infill), for a site admin to judge at /back/infill. No pack reads it.
--
-- `takeVersion` is the take it was made from: a clip of an older take than the live one is outdated.
-- `patched` is the take with only the new words cut in, `raw` is fish.audio's whole answer. Both
-- name objects under the archive's `designs/`.
--
-- Additive: the previous release reads nothing here.
create table "infill_clip" (
  "id"            bigserial   primary key,
  "teamId"        uuid        not null default spoken_team() references "team" ("id"),
  "lang"          text        not null,
  "file"          text        not null,
  "takeVersion"   integer     not null,
  "race"          text,
  "class"         text,
  "transcript"    text        not null,
  "spans"         jsonb       not null,
  "patchedSha256" text        not null,
  "rawSha256"     text        not null,
  "durationSec"   numeric     not null,
  "createdBy"     text        references "user" ("id") on delete set null,
  "createdAt"     timestamptz not null default now(),
  check ("race" is not null or "class" is not null)
);

create index "infill_clip_file_idx" on "infill_clip" ("teamId", "lang", "file", "id" desc);

alter table "infill_clip" enable row level security;
alter table "infill_clip" force row level security;
create policy "team_isolation" on "infill_clip"
  using ("teamId" = spoken_team() or spoken_all_teams())
  with check ("teamId" = spoken_team() or spoken_all_teams());
