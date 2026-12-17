-- A take can be audio a team brought in from a pack it built before joining (provider 'import'):
-- recording it as ElevenLabs or fish would claim a generator, settings and credits it never had.
-- Additive: the previous release writes neither value it does not know.
alter table "take" drop constraint "take_provider_check";
alter table "take" add constraint "take_provider_check" check ("provider" in ('elevenlabs', 'fish', 'import'));
