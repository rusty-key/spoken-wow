-- Which client build a line's text came from, as GetBuildInfo gives it: '12.0.7/65432'. Retail's
-- importer needs it: Retail's text changes with every patch. Null for a line nobody recorded it for.
-- Additive: a previous release names the columns it writes.
alter table "public"."quest_line" add column "clientBuild" text;
alter table "retail"."quest_line" add column "clientBuild" text;

-- 0071's npc_from_speakers for Retail: Classic's names its tables without a schema, so an import
-- of Retail's speakers would answer Classic's NPCs.
create function "retail"."npc_from_speakers"() returns void
language sql as $$
  with spoken as (
    select distinct on (s."npcType", s."npcId")
           s."npcType", s."npcId",
           case when s."race" = 'narrator' then
             case when s."npcType" in ('gameobject', 'item') then s."npcType" else 'creature' end
           else s."race" end as "race",
           case when s."race" = 'narrator' then null else s."gender" end as "gender",
           s."flavor"
      from (select "npcType", "npcId", "race", "gender", "flavor",
                   bool_or("lang" = 'enUS') as "en", count(*) as "n"
              from "retail"."quest_line_speaker"
             where "race" is not null and "race" <> ''
             group by 1, 2, 3, 4, 5) s
     order by s."npcType", s."npcId", s."en" desc, s."n" desc, s."flavor"
  )
  insert into "retail"."npc" as n ("npcKind", "npcId", "race", "gender", "flavor", "provenance", "confirmed")
  select "npcType", "npcId", "race", "gender", "flavor", 'client', false from spoken
  on conflict ("npcKind", "npcId") do update
    set "race" = excluded."race", "gender" = excluded."gender", "flavor" = excluded."flavor",
        "provenance" = 'client', "confirmed" = false, "updatedAt" = now()
    where n."provenance" = 'none'
$$;
