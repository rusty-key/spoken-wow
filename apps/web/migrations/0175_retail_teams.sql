-- WHO WORKS ON RETAIL. A request for a team says which game it is for, and a text maintainer looks
-- after one game's text: Classic's are in language_grant, Retail's in a table of the same shape.
-- A table rather than a column, because a previous release reads every row of language_grant as a
-- right to edit Classic's text, and a rollback keeps the rows.
alter table "team_request" add column "game" text not null default 'classic' check ("game" in ('classic', 'retail'));

create table "retail"."language_grant" (like public."language_grant" including all);
alter table "retail"."language_grant"
  add constraint "language_grant_userId_fkey" foreign key ("userId") references "user" ("id") on delete cascade,
  add constraint "language_grant_grantedBy_fkey" foreign key ("grantedBy") references "user" ("id") on delete set null;
