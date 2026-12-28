-- EACH GAME'S TYPES. One set for both games put the races of Retail's text into Classic's list.
-- Retail starts from every type there is, and Classic loses the ones only Retail uses. No voice,
-- take or NPC is touched.
-- A previous release still runs on this: it shows Retail's teams Classic's types until it is
-- replaced, and an edit it makes to the types is Classic's.
create table "retail"."race" (like public."race" including all);
create table "retail"."gender" (like public."gender" including all);
create table "retail"."flavor" (like public."flavor" including all);
alter table "retail"."gender"
  add constraint "gender_race_fkey" foreign key ("race") references "retail"."race" ("key");
alter table "retail"."flavor"
  add constraint "flavor_race_fkey" foreign key ("race") references "retail"."race" ("key"),
  add constraint "flavor_race_gender_fkey" foreign key ("race", "gender") references "retail"."gender" ("race", "gender");

insert into "retail"."race" select * from public."race";
insert into "retail"."gender" select * from public."gender";
insert into "retail"."flavor" select * from public."flavor";

-- An assignment's type is its team's game's, which a foreign key to one table cannot say. One for a
-- type that game lacks is left out rather than refused: a team of one game can start from the roster
-- of a team of the other, and a previous release assigns a new type to the teams of both.
alter table "voice_assignment" drop constraint "voice_assignment_race_fkey";
create function "voice_assignment_in_game"() returns trigger
language plpgsql as $$
begin
  if (select "game" from "team" where "id" = new."teamId") = 'retail' then
    perform 1 from "retail"."race" where "key" = new."race";
  else
    perform 1 from public."race" where "key" = new."race";
  end if;
  return case when found then new end;
end
$$;
create trigger "voice_assignment_in_game"
  before insert or update of "teamId", "race" on "voice_assignment"
  for each row execute function "voice_assignment_in_game"();

-- Row-level security would hide the assignments that say Classic uses a type.
select set_config('spoken.team', '*', true);

-- An NPC only a later client sent does not make its type Classic's: players of Mists of Pandaria
-- Classic sent Pandaren and Worgen. One from Era, Forever or TBC does, though nobody confirmed it and
-- it speaks no line, as most Draenei.
create temporary table "classic_npc" on commit drop as
  select n."npcKind", n."npcId", n."race", n."gender", n."flavor" from public."npc" n
   where n."confirmed" or n."build" ~ '^[12]\.'
      or exists (select 1 from public."npc_client" c
                  where c."npcKind" = n."npcKind" and c."npcId" = n."npcId" and c."version" ~ '^[12]\.')
      or exists (select 1 from public."quest_line_speaker" s
                  where s."npcType" = n."npcKind" and s."npcId" = n."npcId");
create temporary table "classic_use" on commit drop as
  select "race", "gender", "flavor" from "classic_npc"
  union select b."race", b."gender", b."flavor" from public."npc_body" b
         where b."confirmed" or exists (select 1 from "classic_npc" n
                                         where n."npcKind" = b."npcKind" and n."npcId" = b."npcId")
  union select "race", "gender", "flavor" from public."quest_line_speaker"
  union select "race", "gender", "flavor" from public."npc_bark"
  union select a."race", a."gender", a."flavor" from "voice_assignment" a
          join "team" t on t."id" = a."teamId" where t."game" = 'classic';
create temporary table "retail_use" on commit drop as
  select "race", "gender", "flavor" from "retail"."npc"
  union select "race", "gender", "flavor" from "retail"."quest_line_speaker"
  union select a."race", a."gender", a."flavor" from "voice_assignment" a
          join "team" t on t."id" = a."teamId" where t."game" = 'retail';

delete from public."flavor" f
 where exists (select 1 from "retail_use" u where u."race" = f."race"
                  and u."gender" is not distinct from f."gender" and u."flavor" = f."flavor")
   and not exists (select 1 from "classic_use" u where u."race" = f."race"
                      and u."gender" is not distinct from f."gender" and u."flavor" = f."flavor");
delete from public."gender" g
 where exists (select 1 from "retail_use" u where u."race" = g."race" and u."gender" = g."gender")
   and not exists (select 1 from "classic_use" u where u."race" = g."race" and u."gender" = g."gender")
   and not exists (select 1 from public."flavor" f where f."race" = g."race" and f."gender" = g."gender");
delete from public."race" r
 where exists (select 1 from "retail_use" u where u."race" = r."key")
   and not exists (select 1 from "classic_use" u where u."race" = r."key")
   and not exists (select 1 from public."gender" g where g."race" = r."key")
   and not exists (select 1 from public."flavor" f where f."race" = r."key")
   -- A type older than Retail's tables is one an admin of Classic's made.
   and r."createdAt" > (select "applied_at" from "schema_migrations" where "name" = '0174_retail_tables.sql');
