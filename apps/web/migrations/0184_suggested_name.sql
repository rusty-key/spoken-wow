-- The name players' clients showed for an NPC whose body waits for review. Uploads are
-- unauthenticated, so it waits beside the body until the site admin accepts it into entity_name.
--
-- Additive: the previous release reads neither column.
alter table "npc_body_suggestion" add column "name" text, add column "nameLang" text;
alter table "retail"."npc_body_suggestion" add column "name" text, add column "nameLang" text;
