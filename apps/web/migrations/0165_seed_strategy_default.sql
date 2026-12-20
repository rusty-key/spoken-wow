-- The site no longer sends ElevenLabs a seed, so it stops writing this column. A fixed seed
-- per NPC made every regeneration of a line repeat the same take, flaws included.
-- The column stays for the previous release, which still reads and writes it.
alter table "generation_setting" alter column "seedStrategy" set default 'none';
alter table "generation_setting_locale" alter column "seedStrategy" set default 'none';
