-- A TEAM'S GAME. Quest 783 is one quest in Classic and another in Retail, so everything a team
-- keeps by line id (takes, recordings, text overrides) belongs to one game.
-- Additive: a previous release never reads the column, and its inserts take the default.
alter table "team" add column "game" text not null default 'classic' check ("game" in ('classic', 'retail'));

-- Once a team has work, another game would read it as another game's lines. Until then a site
-- owner can still set the game of a team founded before its game could be chosen. Read as every
-- team, since row-level security hides the work of a team the update does not act as, and put
-- back after, so the rest of the transaction keeps its team.
create function "team_game_frozen"() returns trigger
language plpgsql as $$
declare
  acting text := coalesce(current_setting('spoken.team', true), '');
  worked boolean;
begin
  if new."game" is not distinct from old."game" then
    return new;
  end if;
  perform set_config('spoken.team', '*', true);
  worked := exists (select 1 from "take" where "teamId" = old."id")
    or exists (select 1 from "recording" where "teamId" = old."id")
    or exists (select 1 from "text_override" where "teamId" = old."id");
  perform set_config('spoken.team', acting, true);
  if worked then
    raise exception 'a team with work keeps its game';
  end if;
  return new;
end
$$;

create trigger "team_game_frozen"
  before update on "team"
  for each row execute function "team_game_frozen"();
