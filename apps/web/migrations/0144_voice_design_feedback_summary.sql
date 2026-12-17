-- Claude's summary of a designed version's player notes on /voices/design: the notes sorted into
-- categories, each rated by how useful it is for the next version. One per version; summarising
-- again replaces it. "notes" holds every note Claude was given, by `<showingId>|<voter>`, as it read
-- then, so the page can tell which notes the summary has not read or that changed since.
-- Additive: the previous release reads nothing here.
create table "voice_design_feedback_summary" (
  "designId"  uuid        primary key references "voice_design" ("id") on delete cascade,
  "teamId"    uuid        not null default spoken_team() references "team" ("id"),
  "result"    jsonb       not null,
  "notes"     jsonb       not null,
  "model"     text        not null,
  "createdBy" text        references "user" ("id") on delete set null,
  "createdAt" timestamptz not null default now()
);

alter table "voice_design_feedback_summary" enable row level security;
alter table "voice_design_feedback_summary" force row level security;
create policy "team_isolation" on "voice_design_feedback_summary"
  using ("teamId" = spoken_team() or spoken_all_teams())
  with check ("teamId" = spoken_team() or spoken_all_teams());
