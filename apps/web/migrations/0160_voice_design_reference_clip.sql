-- A version's take of its slot's fish.audio reference transcript, heard beside the game clip it was
-- cut from. Designers only: showings copy 'sample' rows alone, so players never hear it.
--
-- Widens a check, so the previous release keeps working: it reads and deletes only the kinds it names.
-- A voice saved again under that release keeps the old voice's reference take.
alter table "voice_design_clip" drop constraint "voice_design_clip_kind_check";
alter table "voice_design_clip" add constraint "voice_design_clip_kind_check" check ("kind" in ('preview', 'sample', 'reference'));
