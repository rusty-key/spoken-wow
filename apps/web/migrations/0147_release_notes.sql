-- What a release's notes tell players: the Manager shows them beside the pack, and a contributor
-- sending the pack to CurseForge or GitHub sends them as its changelog. Null is a release with none.
alter table "release_run" add column if not exists "notes" text;
