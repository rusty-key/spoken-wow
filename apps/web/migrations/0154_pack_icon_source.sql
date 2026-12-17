-- The 512x512 PNG a pack icon was made from, so a later, larger size can be made without asking
-- every team again. Null for an icon set before it was kept.
alter table "pack_icon" add column if not exists "source" bytea check (octet_length("source") <= 4 * 1024 * 1024);
