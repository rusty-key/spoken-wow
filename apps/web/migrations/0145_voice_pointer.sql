-- A slot voiced by a voice the member chose by its id, whatever the voice is called in their
-- ElevenLabs account. An id lives in one account only, so a row fills the slot for the account
-- holding the voice and is ignored by every other. One per member, language and slot.
-- Additive: the previous release reads nothing here and finds voices by name as before.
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
