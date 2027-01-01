-- WHO SHARED A BROADCASTTEXT ROW. Spoken Manager shares cache rows with no account, so the
-- upload log names nobody for them. When a shared row turns out wrong, the install is the only
-- way to the other rows it sent.
--
-- Additive: tables the previous release never reads.

create table "broadcast_text_share" (
  "lang"            text        not null,
  "broadcastTextId" integer     not null,
  "installId"       uuid        not null,
  -- The client build the install read the row from. "broadcast_text"."build" stays null for a
  -- shared row, so that any signed-in cache replaces it.
  "build"           integer     not null,
  "createdAt"       timestamptz not null default now(),
  primary key ("lang", "broadcastTextId")
);
create index "broadcast_text_share_install_idx" on "broadcast_text_share" ("installId");

create table "retail"."broadcast_text_share" (like public."broadcast_text_share" including all);
