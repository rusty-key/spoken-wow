-- A line voiced again in a version with stage directions written from the original take, kept beside
-- the plain take so the two are heard side by side. 'directed' rows share their sample line's
-- position and name its line; 'directed-reference' is the reference text's, at position 0.
-- Designers only: showings copy 'sample' rows alone, so players never hear them.
--
-- Widens a check, so the previous release keeps working: it reads and deletes only the kinds it names.
alter table "voice_design_clip" drop constraint "voice_design_clip_kind_check";
alter table "voice_design_clip" add constraint "voice_design_clip_kind_check"
  check ("kind" in ('preview', 'sample', 'reference', 'directed', 'directed-reference'));
