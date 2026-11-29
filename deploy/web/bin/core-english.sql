-- Gives English a second team, en ("Core English"), with English's plain packs, and renames the
-- team that voiced English until now to og ("OG"). og keeps its voices, takes, members and
-- history; from its next release its packs carry its slug (SpokenPlacesAudio_enUS_og). Players'
-- installed plain packs keep og's audio until Core English releases over them.
--
-- A one-time exception to "a team's pack name never changes": og has never released a slug pack,
-- so no installed pack is renamed. Needs migration 0145, so English's base team is found by its
-- plain packs and not by the slug english.
--
-- Read-only by default: it reports what it would change and rolls back. Run as the owner:
--
--   psql "$PROD_DATABASE_URL" -f deploy/web/bin/core-english.sql
--
-- APPLY with `-v apply=on`:
--
--   psql "$PROD_DATABASE_URL" -v apply=on -f deploy/web/bin/core-english.sql
\set ON_ERROR_STOP on

begin;
set local spoken.team = '*';

do $$
declare
  v_og uuid := (select "id" from "team" where "slug" = 'english');
  v_en uuid;
begin
  if v_og is null or v_og is distinct from team_of_lang('enUS') then
    raise exception 'no team english with English''s plain packs: already applied?';
  end if;
  if not exists (select 1 from pg_proc where "proname" = 'voice_for' and "prosrc" like '%team_of_lang(''enUS'')%') then
    raise exception 'migration 0145 is not applied';
  end if;

  update "team" set "slug" = 'og', "name" = 'OG' where "id" = v_og;
  insert into "team" ("slug", "name", "official") values ('en', 'Core English', true)
  returning "id" into v_en;

  -- One team per language may have plain packs, so og gives them up first. The freeze trigger
  -- is off for this one row only; the trigger that mirrors "privileged" runs only on insert.
  alter table "team_language" disable trigger "team_language_pack_name_frozen";
  update "team_language" set "packName" = 'slug', "privileged" = false
   where "teamId" = v_og and "lang" = 'enUS';
  alter table "team_language" enable trigger "team_language_pack_name_frozen";
  insert into "team_language" ("teamId", "lang", "packName") values (v_en, 'enUS', 'plain');

  -- Settings and lexicon only: Core English voices afresh.
  perform copy_team_settings(v_og, v_en, 'enUS');

  -- The dictionary ../wow-lore pins goes with the plain packs. Left on og, og's next lexicon save
  -- would overwrite it with og's entries; og uploads a dictionary of its own instead.
  update "pronunciation_lexicon" en
     set "dictionaryId" = og."dictionaryId", "versionId" = og."versionId", "syncedAt" = og."syncedAt",
         "syncedDigest" = og."syncedDigest", "rulesSent" = og."rulesSent", "rulesKept" = og."rulesKept"
    from "pronunciation_lexicon" og
   where en."teamId" = v_en and og."teamId" = v_og;
  update "pronunciation_lexicon"
     set "dictionaryId" = null, "versionId" = null, "syncedAt" = null, "syncedDigest" = null,
         "rulesSent" = null, "rulesKept" = null
   where "teamId" = v_og;
  update "team_lexicon_dictionary" set "teamId" = v_en where "teamId" = v_og and "lang" = 'enUS';

  perform pg_notify('spoken_team_language', 'enUS');
end
$$;

select t."slug", t."name", tl."packName",
       (select count(*) from "team_member" m where m."teamId" = t."id") as "members",
       (select count(*) from "voice" v where v."teamId" = t."id") as "voices",
       (select jsonb_array_length("entries") from "pronunciation_lexicon" p where p."teamId" = t."id") as "lexicon",
       (select "dictionaryId" is not null from "pronunciation_lexicon" p where p."teamId" = t."id") as "pinnedDictionary"
  from "team" t join "team_language" tl on tl."teamId" = t."id" and tl."lang" = 'enUS'
 order by tl."packName";

\if :{?apply}
commit;
\echo 'applied'
\else
rollback;
\echo 'rolled back: nothing changed. Run again with -v apply=on to apply.'
\endif
