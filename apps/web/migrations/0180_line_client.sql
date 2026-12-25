-- WHICH CLIENTS A QUEST OR GREETING IS IN. One quest is in one or several of Classic Era, Forever
-- and TBC Anniversary, and no range of ids says which. A contribution keeps only its first
-- sender's build, and a line the corpus already has is not kept as one at all, so a Forever player
-- sending what a TBC player sent first left no trace.
--
-- `subject` is `q:{questId}`, or a greeting's lineId without its `:m`/`:f`. `version` is the
-- client's, '1.60.1', rather than its family, so the table of families stays in
-- lib/contributions/client.ts. No row means nobody has sent it from that client, never that the
-- client lacks it. `seeded` marks what the Wowhead import stands for until a player sends the
-- quest. Classic's only: Retail is one client.
--
-- Additive: a new table the previous release never reads.
create table "line_client" (
  "subject"     text        not null,
  "version"     text        not null,
  "seeded"      boolean     not null default false,
  "firstSeenAt" timestamptz not null default now(),
  primary key ("subject", "version")
);

create temporary table "quest_report" on commit drop as
select 'q:' || (c."meta"->>'quest')::bigint as "subject",
       split_part(c."build", '/', 1) as "version",
       coalesce(c."meta"->>'from', '') = 'wowhead' as "wowhead",
       c."createdAt"
  from "contribution" c
 where c."source" = 'quests' and c."meta"->>'quest' ~ '^\d{1,9}$';

insert into "line_client" ("subject", "version", "firstSeenAt")
select "subject", "version", min("createdAt")
  from "quest_report"
 where not "wowhead" and "version" ~ '^\d(\.\d{1,3}){2}$'
 group by 1, 2;

-- The import says Forever whatever page it read, so it counts as Era and Forever, except for a
-- quest players have sent only from other clients: Reclaiming Sunstrider Isle (8325) is TBC's.
insert into "line_client" ("subject", "version", "seeded", "firstSeenAt")
select r."subject", v."version", true, min(r."createdAt")
  from "quest_report" r
 cross join (values ('1.15.9'), ('1.60.1')) as v ("version")
 where r."wowhead"
   and (not exists (select 1 from "line_client" p where p."subject" = r."subject")
        or exists (select 1 from "line_client" p
                    where p."subject" = r."subject" and p."version" ~ '^1\.(1[3-9]|[2-9]\d)\.'))
 group by 1, 2
on conflict do nothing;
