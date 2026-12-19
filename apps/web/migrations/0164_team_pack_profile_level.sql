-- Lets a team ship ogg-q0-44k-level (scripts/lib/encodings.mjs), which brings every take to one
-- loudness. No team changes until a site owner sets it, after encoding the team's takes in the new
-- profile (docs/platform/TEAMS.md, *Pack encoding*).
--
-- Widens a check, so the previous release keeps working until a team is switched: that release
-- refuses to encode for a team on a profile it does not know.
alter table "team" drop constraint "team_packProfile_check";
alter table "team" add constraint "team_packProfile_check"
  check ("packProfile" in ('ogg-q0-44k', 'ogg-q0-44k-soft', 'ogg-q0-44k-level'));
