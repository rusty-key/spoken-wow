-- Which reference a version's reference take was voiced from: the clip and transcript's hash
-- (fish_reference."clipHash"). Pinning a reference moves its "updatedAt" without changing a
-- word, so the date cannot tell What's different the take says other words than the clip.
--
-- Additive and nullable: takes voiced before it carry none, and the previous release ignores it.
alter table "voice_design_clip" add column "clipHash" text;
