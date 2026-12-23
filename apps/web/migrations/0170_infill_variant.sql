-- Race and class variants of live quests takes, made in bulk at /back/infill for the packs
-- (docs/quests/README.md, "Saying a real race or class").
--
-- `infill_run` is a team's one run: the files it covers, each with the side whose pack carries it, and
-- whether it is measuring them, waiting for a press, making variants or paused.
-- `infill_plan` is one take measured: where its phrases are cut, or why it cannot be. It is tied to
-- the take's audio by hash, so a new take never gets an old one's variants.
-- `infill_variant` is one phrase said for one race and class. The row is the job until it is made.
-- `masterSha256` names the patched sentence under the archive's `designs/`, kept lossless,
-- so another cut or pack encoding never buys it again. The newest decision on a phrase and reader
-- stands: approved ships, rejected plays the take as it is.
--
-- Additive: the previous release reads nothing here.
create table "infill_run" (
  "teamId"        uuid        primary key default spoken_team() references "team" ("id"),
  "lang"          text        not null,
  "state"         text        not null check ("state" in ('measuring', 'ready', 'making', 'paused')),
  "files"         jsonb       not null,
  "problem"       text,
  "creditAtStart" numeric,
  "createdBy"     text        references "user" ("id") on delete set null,
  "createdAt"     timestamptz not null default now()
);

create table "infill_plan" (
  "id"          bigserial   primary key,
  "teamId"      uuid        not null default spoken_team() references "team" ("id"),
  "lang"        text        not null,
  "file"        text        not null,
  "takeVersion" integer     not null,
  "sha256"      text        not null,
  "side"        text        check ("side" in ('alliance', 'horde')),
  "blocked"     text,
  "shown"       text        not null,
  "durationSec" numeric     not null default 0,
  "cuts"        jsonb       not null default '[]',
  "joined"      jsonb       not null default '[]',
  "phrases"     jsonb       not null default '[]',
  "createdAt"   timestamptz not null default now(),
  unique ("teamId", "lang", "file", "sha256")
);

create table "infill_variant" (
  "id"           bigserial   primary key,
  "teamId"       uuid        not null default spoken_team() references "team" ("id"),
  "planId"       bigint      not null references "infill_plan" ("id") on delete cascade,
  "phrase"       integer     not null,
  "race"         text,
  "class"        text,
  "state"        text        not null default 'waiting'
                             check ("state" in ('waiting', 'making', 'made', 'approved', 'rejected', 'failed')),
  "attempts"     integer     not null default 0,
  "claimedAt"    timestamptz,
  "said"         text,
  "masterSha256" text,
  "lengthSec"    numeric,
  "spans"        jsonb,
  "flag"         text,
  "error"        text,
  "createdBy"    text        references "user" ("id") on delete set null,
  "createdAt"    timestamptz not null default now(),
  "decidedBy"    text        references "user" ("id") on delete set null,
  "decidedAt"    timestamptz,
  check ("race" is not null or "class" is not null),
  check ("state" not in ('made', 'approved', 'rejected')
         or ("masterSha256" is not null and "lengthSec" > 0 and "spans" is not null and "said" is not null)),
  check (("state" in ('approved', 'rejected')) = ("decidedAt" is not null))
);

-- One attempt at a time, so two presses never buy the same variant twice.
create unique index "infill_variant_open_idx" on "infill_variant"
  ("planId", "phrase", coalesce("race", ''), coalesce("class", ''))
  where "state" in ('waiting', 'making');
create index "infill_variant_plan_idx" on "infill_variant" ("planId", "phrase", "id" desc);
create index "infill_variant_state_idx" on "infill_variant" ("teamId", "state", "id");

do $$
declare
  t text;
begin
  foreach t in array array['infill_run', 'infill_plan', 'infill_variant'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy "team_isolation" on %I
      using ("teamId" = spoken_team() or spoken_all_teams())
      with check ("teamId" = spoken_team() or spoken_all_teams())', t);
  end loop;
end $$;
