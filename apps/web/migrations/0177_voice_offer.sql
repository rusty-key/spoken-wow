-- Voices players designed themselves and offer from /listen, waiting on /voices/design.
-- Docs: docs/platform/VOICE-DESIGN.md.
--
-- Additive. The previous release never reads this table.

create table "voice_offer" (
  "id"        bigserial   primary key,
  "teamId"    uuid        not null default spoken_team() references "team" ("id"),
  "lang"      text        not null,
  "slot"      text        not null,
  -- Null until the audio is kept: the row is written first, so sends at once each use up allowance.
  "sha256"    text        check ("sha256" ~ '^[0-9a-f]{64}$'),
  -- The voice's ElevenLabs share link: without it the voice can only be imitated from the prompt.
  "link"      text        check (length("link") <= 500),
  "prompt"    text        not null default '' check (length("prompt") <= 2000),
  "createdBy" text        not null references "user" ("id") on delete cascade,
  "createdAt" timestamptz not null default now(),
  -- Closed rows stay, so replacing an offer does not give the sender's daily allowance back.
  "closedAt"  timestamptz,
  "closedAs"  text        check ("closedAs" in ('unsent', 'replaced', 'dismissed')),
  "closedBy"  text        references "user" ("id") on delete set null,
  check (("closedAt" is null) = ("closedAs" is null)),
  check ("sha256" is not null or "closedAs" = 'unsent')
);

create unique index "voice_offer_open_idx" on "voice_offer" ("teamId", "lang", "slot", "createdBy") where "closedAt" is null;
create index "voice_offer_sender_idx" on "voice_offer" ("createdBy", "createdAt");
create index "voice_offer_sha_idx" on "voice_offer" ("teamId", "sha256");

alter table "voice_offer" enable row level security;
alter table "voice_offer" force row level security;
create policy "team_isolation" on "voice_offer"
  using ("teamId" = spoken_team() or spoken_all_teams())
  with check ("teamId" = spoken_team() or spoken_all_teams());

-- An offer to a team being deleted would go with it.
create trigger "voice_offer_team_not_deleting" before insert on "voice_offer"
  for each row execute function "team_not_deleting"();
