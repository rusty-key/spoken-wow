-- RETAIL'S TABLES. Retail shares Classic's quest, NPC and book ids but not their words, so its
-- text lives in a schema of its own with the same shapes (docs/platform/GAMES.md).
-- Additive: a previous release names no table of this schema.
create schema "retail";
grant usage on schema "retail" to "spoken_app";
-- For the tables later migrations add.
alter default privileges in schema "retail" grant select, insert, update, delete on tables to "spoken_app";

-- LIKE keeps each id's default, which draws from Classic's sequence, so no id is ever in both
-- schemas and a merge renumbers nothing. It leaves foreign keys out, so they are rebuilt from
-- Classic's: one between two game tables stays inside the game, any other keeps its target.
do $$
declare
  game_tables constant text[] := array[
    'book_line', 'book_page', 'boss', 'boss_instance', 'boss_line',
    'broadcast_text', 'broadcast_text_upload', 'gossip_broadcast', 'gossip_merge',
    'contribution', 'contribution_hit', 'contribution_sender',
    'name_contribution', 'name_contribution_uploader',
    'entity_name', 'lore_line', 'missing_audio_hit',
    'npc', 'npc_body', 'npc_body_suggestion', 'npc_body_suggestion_contribution',
    'npc_direction_locale', 'npc_resolution', 'npc_sex', 'npc_sighting',
    'quest_class_word', 'quest_corpus_meta', 'quest_level', 'quest_line', 'quest_line_speaker',
    'quest_line_speaker_removed', 'quest_spawn'
  ];
  t  text;
  fk record;
begin
  foreach t in array game_tables loop
    execute format('create table "retail".%I (like public.%I including all)', t, t);
  end loop;

  for fk in
    select c.conname, child.relname as child, parent.relname as parent,
           case when parent.relname = any (game_tables) then 'retail' else 'public' end as home,
           -- From the referenced column list on, which names no table.
           substring(pg_get_constraintdef(c.oid) from '^(FOREIGN KEY \([^)]*\)) REFERENCES') as keys,
           substring(pg_get_constraintdef(c.oid) from 'REFERENCES [^(]*(\(.*)$') as target
      from pg_constraint c
      join pg_class child on child.oid = c.conrelid
      join pg_class parent on parent.oid = c.confrelid
     where c.contype = 'f' and child.relnamespace = 'public'::regnamespace
       and child.relname = any (game_tables)
  loop
    execute format('alter table "retail".%I add constraint %I %s references %I.%I %s',
                   fk.child, fk.conname, fk.keys, fk.home, fk.parent, fk.target);
  end loop;
end
$$;

grant select, insert, update, delete on all tables in schema "retail" to "spoken_app";

alter table "retail"."npc_direction_locale" enable row level security;
alter table "retail"."npc_direction_locale" force row level security;
create policy "team_isolation" on "retail"."npc_direction_locale"
  using ("teamId" = spoken_team() or spoken_all_teams())
  with check ("teamId" = spoken_team() or spoken_all_teams());

-- Retail's text names Retail's entities. Classic's functions name their tables without a schema,
-- so running them here would write Retail's names into Classic.
create function "retail"."entity_name_set"(k text, eid text, l text, n text) returns void
language plpgsql as $$
declare
  current_name text;
  current_origin text;
begin
  if n is null or n = '' then
    return;
  end if;

  perform pg_advisory_xact_lock(hashtext('retail.entity_name:' || k || ':' || eid || ':' || l));

  select "name", "origin" into current_name, current_origin from "retail"."entity_name"
   where "kind" = k and "entityId" = eid and "lang" = l and "isCurrent";
  if current_name is not distinct from n or current_origin = 'edited' then
    return;
  end if;

  update "retail"."entity_name" set "isCurrent" = false
   where "kind" = k and "entityId" = eid and "lang" = l and "isCurrent";
  insert into "retail"."entity_name" ("kind", "entityId", "lang", "version", "isCurrent", "origin", "name")
  select k, eid, l, coalesce(max("version"), 0) + 1, true, 'extracted', n
    from "retail"."entity_name" where "kind" = k and "entityId" = eid and "lang" = l;
end;
$$;

create function "retail"."entity_name_from_quest_line"() returns trigger
language plpgsql as $$
begin
  if new."lang" = 'enUS' and new."isCurrent" and new."questId" is not null
     and not exists (
       select 1 from "retail"."entity_name" e
         join "retail"."quest_line" q on q."questTitle" = e."name"
        where e."kind" = 'quest' and e."entityId" = new."questId"::text
          and e."lang" = 'enUS' and e."isCurrent"
          and q."questId" = new."questId" and q."lang" = 'enUS' and q."isCurrent")
  then
    perform "retail"."entity_name_set"('quest', new."questId"::text, 'enUS', new."questTitle");
  end if;
  return null;
end;
$$;

create function "retail"."entity_name_from_speaker"() returns trigger
language plpgsql as $$
begin
  if new."lang" = 'enUS'
     and not exists (
       select 1 from "retail"."entity_name" e
         join "retail"."quest_line_speaker" s on s."npcName" = e."name"
        where e."kind" = new."npcType" and e."entityId" = new."npcId"::text
          and e."lang" = 'enUS' and e."isCurrent"
          and s."npcType" = new."npcType" and s."npcId" = new."npcId" and s."lang" = 'enUS')
  then
    perform "retail"."entity_name_set"(new."npcType", new."npcId"::text, 'enUS', new."npcName");
  end if;
  return null;
end;
$$;

create function "retail"."entity_name_from_lore_line"() returns trigger
language plpgsql as $$
begin
  if new."lang" = 'enUS' and new."isCurrent" then
    perform "retail"."entity_name_set"(new."kind", new."lineId", 'enUS', new."name");
  end if;
  return null;
end;
$$;

create function "retail"."entity_name_from_book_line"() returns trigger
language plpgsql as $$
declare
  owner integer;
begin
  if new."ownerKind" is null then return new; end if;
  if new."lang" = 'enUS' and new."isCurrent" then
    foreach owner in array new."ownerIds" loop
      perform "retail"."entity_name_set"(
        case new."ownerKind" when 'object' then 'gameobject' else 'item' end,
        owner::text, 'enUS', new."title");
    end loop;
  end if;
  return null;
end;
$$;

create trigger "entity_name_quest_line"
  after insert or update of "isCurrent", "questTitle" on "retail"."quest_line"
  for each row execute function "retail"."entity_name_from_quest_line"();
create trigger "entity_name_speaker"
  after insert or update of "npcName" on "retail"."quest_line_speaker"
  for each row execute function "retail"."entity_name_from_speaker"();
create trigger "entity_name_lore_line"
  after insert or update of "isCurrent", "name" on "retail"."lore_line"
  for each row execute function "retail"."entity_name_from_lore_line"();
create trigger "entity_name_book_line"
  after insert or update of "isCurrent", "title" on "retail"."book_line"
  for each row execute function "retail"."entity_name_from_book_line"();

-- A direction belongs to an NPC of one game, so only a team of the same game takes it along.
create or replace function "copy_team_settings"(p_from uuid, p_to uuid, p_lang text) returns void
language plpgsql security invoker as $$
declare
  v_game text := (select f."game" from "team" f join "team" t on t."game" = f."game"
                   where f."id" = p_from and t."id" = p_to);
begin
  perform copy_team_roster(p_from, p_to);
  insert into "generation_setting_locale"
    ("teamId", "lang", "modelId", "voiceSettings", "seedStrategy", "raceTags", "updatedBy")
  select p_to, "lang", "modelId", "voiceSettings", "seedStrategy", "raceTags", "updatedBy"
    from "generation_setting_locale" where "teamId" = p_from and "lang" = p_lang
  on conflict do nothing;
  insert into "pronunciation_lexicon_locale" ("teamId", "lang", "entries", "updatedBy")
  select p_to, "lang", "entries", "updatedBy"
    from "pronunciation_lexicon_locale" where "teamId" = p_from and "lang" = p_lang
  on conflict do nothing;
  if v_game = 'classic' then
    insert into "npc_direction_locale" ("teamId", "lang", "npcKind", "npcId", "direction", "updatedBy")
    select p_to, "lang", "npcKind", "npcId", "direction", "updatedBy"
      from "npc_direction_locale" where "teamId" = p_from and "lang" = p_lang
    on conflict do nothing;
  elsif v_game = 'retail' then
    insert into "retail"."npc_direction_locale" ("teamId", "lang", "npcKind", "npcId", "direction", "updatedBy")
    select p_to, "lang", "npcKind", "npcId", "direction", "updatedBy"
      from "retail"."npc_direction_locale" where "teamId" = p_from and "lang" = p_lang
    on conflict do nothing;
  end if;
  if p_lang = 'enUS' then
    insert into "generation_setting" ("teamId", "modelId", "voiceSettings", "seedStrategy", "raceTags", "updatedBy")
    select p_to, "modelId", "voiceSettings", "seedStrategy", "raceTags", "updatedBy"
      from "generation_setting" where "teamId" = p_from
    on conflict do nothing;
    insert into "pronunciation_lexicon" ("teamId", "entries", "updatedBy")
    select p_to, "entries", "updatedBy"
      from "pronunciation_lexicon" where "teamId" = p_from
    on conflict do nothing;
  end if;
end
$$;

-- Plain packs are the folders Classic players already have, and team_of_lang finds a language's
-- team by them. A Retail team holding one would ship Retail audio into Classic's folder.
create function "plain_packs_are_classic"() returns trigger
language plpgsql as $$
begin
  if new."packName" = 'plain'
     and exists (select 1 from "team" where "id" = new."teamId" and "game" <> 'classic') then
    raise exception 'plain packs are Classic''s';
  end if;
  return new;
end
$$;
create trigger "plain_packs_are_classic"
  before insert or update of "packName", "teamId" on "team_language"
  for each row execute function "plain_packs_are_classic"();

create function "team_game_plain_packs"() returns trigger
language plpgsql as $$
begin
  if new."game" <> 'classic'
     and exists (select 1 from "team_language" where "teamId" = new."id" and "packName" = 'plain') then
    raise exception 'plain packs are Classic''s';
  end if;
  return new;
end
$$;
create trigger "team_game_plain_packs"
  before update of "game" on "team"
  for each row execute function "team_game_plain_packs"();
