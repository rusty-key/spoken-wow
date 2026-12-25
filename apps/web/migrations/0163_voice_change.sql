-- The last time a language admin gave a slot a new voice and wanted its lines voiced again.
-- Takes voiced before it, with another voice, read as outdated. Without it a new voice left
-- every line in the old one looking current. Empty at first, so no take changes state on deploy.
create table "voice_change" (
  "teamId"    uuid        not null default spoken_team() references "team" ("id"),
  "lang"      text        not null,
  "slot"      text        not null,
  "voiceId"   text        not null,
  "changedAt" timestamptz not null default now(),
  "changedBy" text        references "user" ("id") on delete set null,
  primary key ("teamId", "lang", "slot")
);

alter table "voice_change" enable row level security;
alter table "voice_change" force row level security;
create policy "team_isolation" on "voice_change"
  using ("teamId" = spoken_team() or spoken_all_teams())
  with check ("teamId" = spoken_team() or spoken_all_teams());
