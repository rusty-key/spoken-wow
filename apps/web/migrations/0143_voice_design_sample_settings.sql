-- The model and voice settings a slot's sample lines are voiced with on /voices/design, when the
-- team wants them to differ from each voicer's own settings. No row: the voicer's own.
-- Additive: the previous release reads nothing here.
create table "voice_design_setting" (
  "teamId"        uuid        not null default spoken_team() references "team" ("id"),
  "lang"          text        not null,
  "slot"          text        not null,
  "modelId"       text        not null,
  "voiceSettings" jsonb       not null,
  "updatedBy"     text        references "user" ("id") on delete set null,
  "updatedAt"     timestamptz not null default now(),
  primary key ("teamId", "lang", "slot")
);

alter table "voice_design_setting" enable row level security;
alter table "voice_design_setting" force row level security;
create policy "team_isolation" on "voice_design_setting"
  using ("teamId" = spoken_team() or spoken_all_teams())
  with check ("teamId" = spoken_team() or spoken_all_teams());
