-- A stamp for the takes the site keeps in memory: every statement that changes takes leaves a new
-- row here, so a section and language's set of ids always moves.
--
-- Rows rather than a counter, whose row lock would hold up every other take of the language until
-- commit, and could deadlock. Compare every id, not max("id"): a transaction can commit after one
-- with a higher id. Each change clears the older rows no other transaction holds.
--
-- No team, so no row-level security: a row says only that some team's takes moved.
--
-- Additive: the previous release reads nothing here.
create table "take_change" (
  "id"     bigint generated always as identity primary key,
  "source" text   not null,
  "lang"   text   not null
);

create index "take_change_lang_idx" on "take_change" ("source", "lang", "id");

create function "note_take_change"() returns trigger
language plpgsql as $$
declare
  changed record;
begin
  -- One query per branch: a transition table exists only for its own kind of statement.
  if tg_op = 'INSERT' then
    for changed in select distinct "source", "lang" from "new_take" loop
      perform "record_take_change"(changed."source", changed."lang");
    end loop;
  elsif tg_op = 'DELETE' then
    for changed in select distinct "source", "lang" from "old_take" loop
      perform "record_take_change"(changed."source", changed."lang");
    end loop;
  else
    for changed in
      select "source", "lang" from "new_take" union select "source", "lang" from "old_take"
    loop
      perform "record_take_change"(changed."source", changed."lang");
    end loop;
  end if;
  return null;
end
$$;

create function "record_take_change"(of_source text, of_lang text) returns void
language sql as $$
  delete from "take_change" where "id" in (
    select "id" from "take_change" where "source" = of_source and "lang" = of_lang
       for update skip locked
  );
  insert into "take_change" ("source", "lang") values (of_source, of_lang);
$$;

create trigger "take_inserted" after insert on "take"
  referencing new table as "new_take"
  for each statement execute function "note_take_change"();
create trigger "take_updated" after update on "take"
  referencing old table as "old_take" new table as "new_take"
  for each statement execute function "note_take_change"();
create trigger "take_deleted" after delete on "take"
  referencing old table as "old_take"
  for each statement execute function "note_take_change"();
