-- Pack icons ship at 128x128, so they stay sharp where the Spoken Manager draws them large. Icons
-- set at 64x64 before stay valid: the game and the Manager load either.
alter table "pack_icon" drop constraint "pack_icon_tga_check";
alter table "pack_icon" add constraint "pack_icon_tga_check"
  check (octet_length("tga") in (18 + 64 * 64 * 4, 18 + 128 * 128 * 4));

-- The 512x512 PNG the icon was made from, so a later, larger size can be made without asking every
-- team again. Null for an icon set before it was kept.
alter table "pack_icon" add column "source" bytea check (octet_length("source") <= 4 * 1024 * 1024);
