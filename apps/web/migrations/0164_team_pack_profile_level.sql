-- No team changes until a site owner sets it, after encoding the team's takes in the new profile.
-- Only widens the check, so the previous release keeps working until then: it refuses to encode
-- for a team on a profile it does not know.
alter table "team" drop constraint "team_packProfile_check";
alter table "team" add constraint "team_packProfile_check"
  check ("packProfile" in ('ogg-q0-44k', 'ogg-q0-44k-soft', 'ogg-q0-44k-level'));
