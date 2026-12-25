-- WHICH CLIENTS AN NPC IS IN, as line_client (0180) is for quests and greetings. npc."build" is
-- one report's, and stops changing once an NPC is split by body: Lady Sylvanas (10181) read as
-- TBC Anniversary's while Forever players sent her daily.
--
-- `version` is the client's, '1.60.1', so the table of families stays in
-- lib/contributions/client.ts. No row means nobody has sent the NPC from that client, never that
-- the client lacks it. `seeded` marks what the Wowhead import stands for until a player sends the
-- NPC. Classic's only: Retail is one client.
--
-- Additive: a new table the previous release never reads.
create table "npc_client" (
  "npcKind"     text        not null check ("npcKind" in ('creature', 'gameobject', 'item')),
  "npcId"       integer     not null,
  "version"     text        not null,
  "seeded"      boolean     not null default false,
  "firstSeenAt" timestamptz not null default now(),
  primary key ("npcKind", "npcId", "version")
);

-- The NPC as observationMeta reads it: the envelope's, else the one a moderator named.
create temporary table "npc_report" on commit drop as
select r."npcKind", r."npcId"::integer as "npcId", r."version", r."build", r."wowhead", r."createdAt"
  from (select coalesce(nullif(c."meta"->>'kind', ''), c."npcKind") as "npcKind",
               case when coalesce(c."meta"->>'npc', '') = '' then c."npcId"::bigint
                    else substring(c."meta"->>'npc' from '^(\d{1,10})(?:\s|$)')::bigint end as "npcId",
               split_part(c."build", '/', 1) as "version",
               c."build",
               coalesce(c."meta"->>'from', '') = 'wowhead' as "wowhead",
               c."createdAt"
          from "contribution" c
         where c."source" = 'quests') r
 where r."npcKind" in ('creature', 'gameobject', 'item') and r."npcId" <= 2147483647;

insert into "npc_client" ("npcKind", "npcId", "version", "firstSeenAt")
select "npcKind", "npcId", "version", min("createdAt")
  from "npc_report"
 where not "wowhead" and "version" ~ '^\d(\.\d{1,3}){2}$'
 group by 1, 2, 3;

-- A later sender of the same words left only npc."build". The import's own builds are skipped,
-- since it says Forever whatever page it read.
insert into "npc_client" ("npcKind", "npcId", "version", "firstSeenAt")
select n."npcKind", n."npcId", split_part(n."build", '/', 1), n."updatedAt"
  from "npc" n
 where split_part(n."build", '/', 1) ~ '^\d(\.\d{1,3}){2}$'
   and not exists (select 1 from "npc_report" r
                    where r."wowhead" and r."npcKind" = n."npcKind" and r."npcId" = n."npcId"
                      and r."build" = n."build")
on conflict do nothing;

-- The import counts as Era and Forever, except for an NPC players have sent only from other
-- clients: Magistrix Erona (15278) is TBC's.
insert into "npc_client" ("npcKind", "npcId", "version", "seeded", "firstSeenAt")
select r."npcKind", r."npcId", v."version", true, min(r."createdAt")
  from "npc_report" r
 cross join (values ('1.15.9'), ('1.60.1')) as v ("version")
 where r."wowhead"
   and (not exists (select 1 from "npc_client" p where p."npcKind" = r."npcKind" and p."npcId" = r."npcId")
        or exists (select 1 from "npc_client" p
                    where p."npcKind" = r."npcKind" and p."npcId" = r."npcId"
                      and p."version" ~ '^1\.(1[3-9]|[2-9]\d)\.'))
 group by 1, 2, 3
on conflict do nothing;
