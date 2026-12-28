-- The item or object a moderator says opens the new book they matched a readables contribution to.
-- Addons before Spoken 3.8.4 sent none, and without one the book's other pages find it only by title.
--
-- Additive: the previous release reads neither column.
alter table "contribution"
  add column "matchOwnerKind" text check ("matchOwnerKind" in ('object', 'item')),
  add column "matchOwnerId" integer;
alter table "retail"."contribution"
  add column "matchOwnerKind" text check ("matchOwnerKind" in ('object', 'item')),
  add column "matchOwnerId" integer;
