-- A stamp for the takes the site keeps in memory: every statement that changes takes leaves a new
-- row here, so a section and language's set of ids always moves.
--
-- Rows rather than a counter, whose row lock would hold up every other take of the language until
-- commit, and could deadlock. Compare every id, not max("id"): a transaction can commit after one
-- with a higher id. Each change clears the older rows no other transaction holds.
--
-- No team, so no row-level security: a row says only that some team's takes moved.
create table "take_change" (
  "id"     bigint generated always as identity primary key,
  "source" text   not null,
  "lang"   text   not null
);

create index "take_change_lang_idx" on "take_change" ("source", "lang", "id");

create function "note_take_change"() returns trigger
language plpgsql as $$
begin
  delete from "take_change" where "id" in (
    select "id" from "take_change"
     where ("source", "lang") in (select "source", "lang" from "changed_take")
       for update skip locked
  );
  insert into "take_change" ("source", "lang") select distinct "source", "lang" from "changed_take";
  return null;
end
$$;

create trigger "take_inserted" after insert on "take"
  referencing new table as "changed_take"
  for each statement execute function "note_take_change"();
create trigger "take_deleted" after delete on "take"
  referencing old table as "changed_take"
  for each statement execute function "note_take_change"();
-- Both sides of an update: moving a take to another language changes the one it left too.
create trigger "take_updated_from" after update on "take"
  referencing old table as "changed_take"
  for each statement execute function "note_take_change"();
create trigger "take_updated_to" after update on "take"
  referencing new table as "changed_take"
  for each statement execute function "note_take_change"();
