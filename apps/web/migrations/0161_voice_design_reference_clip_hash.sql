-- The fish_reference."clipHash" a reference take was voiced from. Pinning a reference moves its
-- "updatedAt" without changing a word, so the date cannot tell that the clip changed.
--
-- Additive and nullable: takes voiced before it carry none, and the previous release ignores it.
alter table "voice_design_clip" add column "clipHash" text;
