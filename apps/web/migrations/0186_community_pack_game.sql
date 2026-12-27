-- The game a community pack is made for. Spoken Manager offers a pack that names no game to every
-- Classic client, so a Retail pack was offered to them and to no Retail player.
--
-- Additive: the previous release reads no "game".
alter table "community_pack"
  add column "game" text not null default 'classic' check ("game" in ('classic', 'retail'));

update "community_pack" set "game" = 'retail' where "id" = 'speakstonequests1';
