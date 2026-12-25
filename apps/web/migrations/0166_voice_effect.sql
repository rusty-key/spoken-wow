-- A voice's post-processing in one language's pack, as a settings string (scripts/lib/voice-effects.mjs),
-- keyed by a race ("scourge"), a race and gender ("scourge-female") or a voice slot
-- ("scourge-female-warrior"); a take takes the most specific key its slot matches.
--
-- Additive: the previous release reads nothing here.
create table "voice_effect" (
  "teamId"    uuid        not null default spoken_team() references "team" ("id"),
  "lang"      text        not null,
  "key"       text        not null check ("key" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  "effects"   text        not null,
  "updatedBy" text        references "user" ("id") on delete set null,
  "updatedAt" timestamptz not null default now(),
  primary key ("teamId", "lang", "key")
);

alter table "voice_effect" enable row level security;
alter table "voice_effect" force row level security;
create policy "team_isolation" on "voice_effect"
  using ("teamId" = spoken_team() or spoken_all_teams())
  with check ("teamId" = spoken_team() or spoken_all_teams());
