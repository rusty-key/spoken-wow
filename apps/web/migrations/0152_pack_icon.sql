-- The icon a team's admin sets for its pack of one section in one language, which the team's next
-- release of that section ships in place of the default. Stored as the file the pack ships: a
-- 64x64, 32-bit, uncompressed, bottom-up TGA, which is all the client loads. The size check keeps
-- anything else out.
create table "pack_icon" (
  "teamId"    uuid        not null default spoken_team() references "team" ("id"),
  "lang"      text        not null,
  "section"   text        not null check ("section" in ('quests', 'places', 'readables', 'bosses')),
  "tga"       bytea       not null check (octet_length("tga") = 18 + 64 * 64 * 4),
  "updatedBy" text        references "user" ("id") on delete set null,
  "updated"   timestamptz not null default now(),
  primary key ("teamId", "lang", "section")
);

alter table "pack_icon" enable row level security;
alter table "pack_icon" force row level security;
create policy "team_isolation" on "pack_icon"
  using ("teamId" = spoken_team() or spoken_all_teams())
  with check ("teamId" = spoken_team() or spoken_all_teams());

-- The icon a release built its packs with, taken when its build starts; null for the default. A
-- staged version's review shows it, and the release page counts a different icon as unreleased.
alter table "release_run" add column "icon" bytea;
