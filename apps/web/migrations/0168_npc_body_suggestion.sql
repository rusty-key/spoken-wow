-- Bodies players saw an NPC drawn as that it is not voiced as, waiting for the site admin, whose
-- approval alone writes npc_body or npc. One row per body, so a rejected one stays rejected.
--
-- Additive: the previous release reads neither table.

create table if not exists "npc_body_suggestion" (
  "id"         serial primary key,
  "npcKind"    text        not null,
  "npcId"      integer     not null,
  "race"       text        not null,
  "sex"        smallint    not null check ("sex" in (2, 3)),
  "flavor"     text,
  -- 'display' where the game's data leaves one voice for the appearance, 'client' for a guess.
  "provenance" text        not null check ("provenance" in ('display', 'client')),
  "status"     text        not null default 'new' check ("status" in ('new', 'accepted', 'rejected')),
  "resolvedBy" text        references "user" ("id") on delete set null,
  "createdAt"  timestamptz not null default now(),
  "updatedAt"  timestamptz not null default now(),
  unique ("npcKind", "npcId", "race", "sex"),
  foreign key ("npcKind", "npcId") references "npc" ("npcKind", "npcId") on delete cascade
);

create index if not exists "npc_body_suggestion_status_idx" on "npc_body_suggestion" ("status");

-- The accepted contributions that showed the body: the model, sex and client the admin judges by.
create table if not exists "npc_body_suggestion_contribution" (
  "suggestionId"   integer not null references "npc_body_suggestion" ("id") on delete cascade,
  "contributionId" integer not null references "contribution" ("id") on delete cascade,
  primary key ("suggestionId", "contributionId")
);
