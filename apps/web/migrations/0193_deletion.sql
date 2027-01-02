-- WHAT AN ADMIN DELETED, so a delete made by accident can be undone. "snapshot" holds the deleted
-- rows as they stood (lib/lines/deletion-log.ts). A row stays after its undo, marked "undoneAt",
-- so one delete is never undone twice.
--
-- Additive: a table the previous release never reads.

create table "deletion" (
  "id"        uuid        primary key default gen_random_uuid(),
  "kind"      text        not null check ("kind" in ('line', 'speaker')),
  "game"      text        not null,
  "lang"      text        not null,
  "source"    text        not null,
  -- The line's id, or for a speaker the moment it was taken off.
  "subject"   text        not null,
  "snapshot"  jsonb       not null,
  "deletedBy" text        references "user" ("id") on delete set null,
  "deletedAt" timestamptz not null default now(),
  "undoneBy"  text        references "user" ("id") on delete set null,
  "undoneAt"  timestamptz
);
create index "deletion_subject_idx" on "deletion" ("subject");
