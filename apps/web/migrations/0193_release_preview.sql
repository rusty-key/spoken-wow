-- A site owner's release to the Manager's Preview channel (docs/platform/TEAMS.md, *Preview*).
-- Additive.
--
-- It stages like the release of a team that is not official, and the Preview channel lists what it
-- staged until it is approved or rejected. Rejecting inserts a `withdraw` run naming it (`promotes`),
-- which takes it off that channel.

alter table "release_run" add column if not exists "preview" boolean not null default false;

-- Replaced whole to widen it, as 0121_release_review.sql did for the states.
alter table "release_run" drop constraint "release_run_kind_check";
alter table "release_run" add constraint "release_run_kind_check" check ("kind" in ('release', 'promote', 'withdraw', 'delist'));
