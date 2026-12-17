-- A team member's game characters, tagged "Spoken Developer" in game once a team admin approves
-- them: an official team's release writes its approved ones into every pack it builds. `removing`
-- still ships until a team admin approves the removal.
--
-- The GUID check is the only thing between a member's input and the Lua the pack runs.
create table "developer_character" (
  "id"        uuid        primary key default gen_random_uuid(),
  "teamId"    uuid        not null default spoken_team() references "team" ("id"),
  "userId"    text        not null references "user" ("id") on delete cascade,
  "guid"      text        not null check ("guid" ~ '^Player-[0-9]+-[0-9A-F]{8}$'),
  "label"     text,
  "status"    text        not null default 'pending' check ("status" in ('pending', 'approved', 'removing')),
  "created"   timestamptz not null default now(),
  "decidedBy" text        references "user" ("id") on delete set null,
  "decided"   timestamptz,
  unique ("teamId", "guid")
);

alter table "developer_character" enable row level security;
alter table "developer_character" force row level security;
create policy "team_isolation" on "developer_character"
  using ("teamId" = spoken_team() or spoken_all_teams())
  with check ("teamId" = spoken_team() or spoken_all_teams());
