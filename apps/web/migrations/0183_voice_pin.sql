-- The voices a collaborator always has spoken by fish.audio, whichever generator they chose.
--
-- fish_reference."pinned" (0078) was one switch for the whole team, so one person's pin spent
-- everybody else's fish.audio credits too. A pin is now its owner's alone.
--
-- Keyed to the reference: without one fish.audio has nothing to speak the voice from, so
-- removing it takes the pins with it. The update cascade is for move_team_lang, which moves a
-- language's references to another team.
--
-- Additive. The previous release still reads fish_reference."pinned", which is left as it was.
create table "voice_pin" (
  "teamId"    uuid        not null default spoken_team() references "team" ("id"),
  "userId"    text        not null references "user" ("id") on delete cascade,
  "lang"      text        not null,
  "voice"     text        not null,
  "createdAt" timestamptz not null default now(),
  primary key ("teamId", "userId", "lang", "voice"),
  foreign key ("teamId", "voice", "lang") references "fish_reference" ("teamId", "voice", "lang")
    on update cascade on delete cascade
);

create index "voice_pin_reference_idx" on "voice_pin" ("teamId", "voice", "lang");

-- Each pin goes to whoever last set it. "updatedBy" is only the fallback: correcting the
-- transcript or re-cutting the clip overwrites it.
select set_config('spoken.team', '*', true);

insert into "voice_pin" ("teamId", "userId", "lang", "voice")
select f."teamId", u."id", f."lang", f."voice"
  from "fish_reference" f
  left join lateral (
    select a."actorId" from "activity" a
     where a."kind" = 'reference.pinned' and a."teamId" = f."teamId"
       and a."lang" = f."lang" and a."subject" = f."voice"
     order by a."id" desc limit 1) l on true
  join "user" u on u."id" = coalesce(l."actorId", f."updatedBy")
 where f."pinned" and f."teamId" is not null;

alter table "voice_pin" enable row level security;
alter table "voice_pin" force row level security;
create policy "team_isolation" on "voice_pin"
  using ("teamId" = spoken_team() or spoken_all_teams())
  with check ("teamId" = spoken_team() or spoken_all_teams());
