-- An NPC's barks follow its type, as its quest lines do. A creature whose type differs from the
-- one its voice set is read by (Varimathras, made a Nathrezim) gets barks of its own type for
-- that set's clips, and plays them once they are voiced; until then it plays the set's. A set the
-- game names no type for (a named NPC's own) is read by the type most of its creatures have.

-- What each of the game's clips says, transcribed from its audio, every clip whether a type reads
-- it yet or not. Game data, written by make quests-import-barks, never edited: a bark's own text
-- is edited in npc_bark.
create table "npc_bark_clip" (
  "gameFile" integer not null,
  "lang"     text    not null default 'enUS',
  "text"     text    not null,
  primary key ("gameFile", "lang")
);

-- Every (set, type) whose barks are wanted. `regular` is the type the set itself is read by: the
-- game's, or else its creatures' commonest; the others are its creatures' own. Only a type the
-- roster can voice (its race-gender in "gender") reads barks.
create view "npc_bark_pair" as
with "typed" as (
  select c."setId", n."race", n."gender", n."flavor"
    from "npc_bark_creature" c
    join "npc" n on n."npcKind" = 'creature' and n."npcId" = c."npcId"
    join "gender" g on g."race" = n."race" and g."gender" = n."gender"
    join "npc_bark_set" s on s."setId" = c."setId"
), "regular" as (
  select s."setId", s."race", s."gender", s."flavor", false as "derived"
    from "npc_bark_set" s join "gender" g on g."race" = s."race" and g."gender" = s."gender"
  union all
  (select distinct on (t."setId") t."setId", t."race", t."gender", t."flavor", true
     from "typed" t join "npc_bark_set" s on s."setId" = t."setId" and s."race" is null
    group by t."setId", t."race", t."gender", t."flavor"
    order by t."setId", count(*) desc, t."race", t."gender", t."flavor" nulls first)
)
select "setId", "race", "gender", "flavor", true as "regular", "derived" from "regular"
union
select t."setId", t."race", t."gender", t."flavor", false, false
  from "typed" t
 where not exists (select 1 from "regular" r
                    where r."setId" = t."setId" and r."race" = t."race" and r."gender" = t."gender"
                      and r."flavor" is not distinct from t."flavor");

-- A bark for every clip a wanted (set, type) plays that the type has none for, from the clip's
-- transcript, of the first kind any of its sets plays it as. Returns how many were written.
create function "npc_bark_fill"() returns integer
language plpgsql as $$
declare
  written integer;
begin
  insert into "npc_bark" ("gameFile", "race", "gender", "flavor", "kind", "lang", "version",
                          "isCurrent", "origin", "text", "originalText")
  select distinct on (f."gameFile", p."race", p."gender", p."flavor")
         f."gameFile", p."race", p."gender", p."flavor", f."kind", c."lang", 1, true, 'extracted',
         c."text", c."text"
    from "npc_bark_pair" p
    join "npc_bark_set" s on s."setId" = p."setId"
    cross join lateral (select g, 'greeting', 1 from unnest(s."greeting") g
                        union all select g, 'farewell', 2 from unnest(s."farewell") g
                        union all select g, 'pissed', 3 from unnest(s."pissed") g) f("gameFile", "kind", "rank")
    join "npc_bark_clip" c on c."gameFile" = f."gameFile"
   where not exists (select 1 from "npc_bark" b
                      where b."gameFile" = f."gameFile" and b."race" = p."race" and b."gender" = p."gender"
                        and b."flavor" is not distinct from p."flavor" and b."lang" = c."lang")
   order by f."gameFile", p."race", p."gender", p."flavor", f."rank"
  -- Two transactions typing two NPCs at once can both want one bark.
  on conflict do nothing;
  get diagnostics written = row_count;
  return written;
end $$;

-- Whatever changes an NPC's type, its set or the clips, the barks it needs are there after: an
-- NPC's type is written from many places (/npcs, imports, contributions), and none should have
-- to remember this.
create function "npc_bark_fill_trigger"() returns trigger
language plpgsql as $$
begin
  perform "npc_bark_fill"();
  return null;
end $$;

create trigger "npc_bark_fill_npc" after insert or update of "race", "gender", "flavor" on "npc"
  for each statement execute function "npc_bark_fill_trigger"();
create trigger "npc_bark_fill_creature" after insert or update on "npc_bark_creature"
  for each statement execute function "npc_bark_fill_trigger"();
create trigger "npc_bark_fill_set" after insert or update on "npc_bark_set"
  for each statement execute function "npc_bark_fill_trigger"();
create trigger "npc_bark_fill_clip" after insert or update on "npc_bark_clip"
  for each statement execute function "npc_bark_fill_trigger"();
