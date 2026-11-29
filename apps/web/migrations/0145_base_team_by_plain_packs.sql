-- English's base team is the one with its plain packs, whatever its slug: the team named english
-- can be renamed and hand those packs to another. Same result while English has one team.

create or replace function "voice_for"(r text, g text, f text) returns text
language sql stable as $$
  select case when r ~ '^model-\d+$' then r else (
    select a."voice" from "voice_assignment" a
     where a."teamId" = coalesce(spoken_team(), team_of_lang('enUS'))
       and a."race" = r
       and (a."gender" is null or a."gender" = g)
       and (a."flavor" is null or a."flavor" = f)
     order by (a."gender" is not null) desc, (a."flavor" is not null) desc
     limit 1) end
$$;

create or replace function "found_lang_team"(p_lang text) returns uuid
language plpgsql as $$
declare
  v_team   uuid;
  v_caller text := current_setting('spoken.team', true);
begin
  perform set_config('spoken.team', '*', true);
  v_team := new_team(free_team_slug(lower(p_lang)), p_lang);
  perform copy_team_roster(team_of_lang('enUS'), v_team);
  insert into "team_language" ("teamId", "lang", "packName") values (v_team, p_lang, 'plain');
  perform pg_notify('spoken_team_language', p_lang);
  perform set_config('spoken.team', coalesce(v_caller, ''), true);
  return v_team;
end
$$;
