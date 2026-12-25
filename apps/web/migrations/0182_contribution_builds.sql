-- EVERY CLIENT A CONTRIBUTION WAS SENT FROM. "build" is the first sender's, and the same words sent
-- again only raised "count", so a line a TBC player sent first stayed hidden from the Forever filter
-- however many Forever players sent it.
--
-- "otherBuilds" is the later senders' builds, never "build" itself.
--
-- Additive: the previous release leaves the column at its default.
alter table "contribution" add column "otherBuilds" text[] not null default '{}';
alter table "retail"."contribution" add column "otherBuilds" text[] not null default '{}';

-- Later senders' builds were never kept, so a quest's row sent more than once takes the clients
-- players sent the quest from (0180), except one that has a row of its own for the same moment: its
-- players read other words. A guess still, since they may have sent the quest's other lines only.
update "contribution" c
   set "otherBuilds" = s."builds"
  from (select r."id", array_agg(l."version" || '/?' order by l."version") as "builds"
          from "contribution" r
          join "line_client" l on l."subject" = 'q:' || (r."meta"->>'quest')
         where r."source" = 'quests' and r."count" > 1 and r."meta"->>'quest' ~ '^\d{1,9}$'
           and not l."seeded" and l."version" <> split_part(r."build", '/', 1)
           and not exists (select 1 from "contribution" o
                            where o."source" = 'quests' and o."key" = r."key" and o."locale" = r."locale"
                              and split_part(o."build", '/', 1) = l."version"
                              -- The import says Forever, but no player read its words.
                              and coalesce(o."meta"->>'from', '') <> 'wowhead')
         group by r."id") s
 where s."id" = c."id";
