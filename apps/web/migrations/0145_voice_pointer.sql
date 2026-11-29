-- The voice a member chose by its id for a slot, whatever it is called in their ElevenLabs
-- account. It voices that member's lines only. Additive: the previous release finds voices by name.
create table "voice_pointer" (
  "teamId"  uuid        not null default spoken_team() references "team" ("id"),
  "lang"    text        not null,
  "slot"    text        not null,
  "userId"  text        not null references "user" ("id") on delete cascade,
  "voiceId" text        not null,
  "setAt"   timestamptz not null default now(),
  primary key ("teamId", "lang", "slot", "userId")
);

create index "voice_pointer_voice" on "voice_pointer" ("voiceId");

alter table "voice_pointer" enable row level security;
alter table "voice_pointer" force row level security;
create policy "team_isolation" on "voice_pointer"
  using ("teamId" = spoken_team() or spoken_all_teams())
  with check ("teamId" = spoken_team() or spoken_all_teams());
