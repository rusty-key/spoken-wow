-- A TEAM'S KIND. An 'ai' team generates its audio (every team before this); a 'va' team is
-- voice actors, whose packs are built from what they recorded and who have nothing generated.
-- Additive: a previous release never reads the column, and its inserts take the default.
alter table "team" add column "kind" text not null default 'ai' check ("kind" in ('ai', 'va'));

-- A kind that changed would leave a team holding takes or recordings the other kind cannot ship.
create function "team_kind_frozen"() returns trigger
language plpgsql as $$
begin
  if new."kind" is distinct from old."kind" then
    raise exception 'a team''s kind never changes';
  end if;
  return new;
end
$$;

create trigger "team_kind_frozen"
  before update on "team"
  for each row execute function "team_kind_frozen"();

-- A voice actor team has no generator, so nobody in it may regenerate or configure one.
create function "team_member_va_capability"() returns trigger
language plpgsql as $$
begin
  if new."capability" in ('regenerate', 'configure')
     and (select "kind" from "team" where "id" = new."teamId") = 'va' then
    raise exception 'a voice actor team has no % capability', new."capability";
  end if;
  return new;
end
$$;

create trigger "team_member_va_capability"
  before insert or update on "team_member"
  for each row execute function "team_member_va_capability"();

-- THE CLIPS A TEAM'S PACKS SHIP, one per file. An ai team ships its current takes; a va team its
-- newest recording not deleted. Security invoker, so row-level security still limits each table
-- to the caller's team. A recording's "sha256" is null on rows from before 0085.
create function "live_clip"(p_source text, p_lang text, p_team uuid)
returns table (
  "file"        text,
  "lineId"      text,
  "sha256"      text,
  "archiveFile" text,
  "version"     integer,
  "durationSec" numeric,
  "wordTimes"   jsonb,
  "shownText"   jsonb,
  "createdAt"   timestamptz,
  "recorded"    boolean,
  "credit"      text,
  "format"      text
)
language sql stable security invoker as $$
  select t."file", t."lineId", t."sha256", t."archiveFile", t."version", t."durationSec",
         to_jsonb(t."wordTimes"), to_jsonb(t."shownText"), t."createdAt", false, null::text, null::text
    from "take" t
   where t."teamId" = p_team and t."source" = p_source and t."lang" = p_lang and t."isCurrent"
     and (select "kind" from "team" where "id" = p_team) = 'ai'
  union all
  select * from (
    select distinct on (r."file")
           r."file", r."lineId", r."sha256", r."archiveFile", r."version", r."durationSec",
           null::jsonb, null::jsonb, r."createdAt", true, r."credit", r."format"
      from "recording" r
     where r."teamId" = p_team and r."source" = p_source and r."lang" = p_lang and r."deletedAt" is null
       and (select "kind" from "team" where "id" = p_team) = 'va'
     order by r."file", r."version" desc
  ) newest
$$;
