-- `stories`: works on the campfire stories, held in a team like every audio capability.
alter table "team_member" drop constraint "team_member_capability_check";
alter table "team_member" add constraint "team_member_capability_check"
  check ("capability" in ('edit', 'regenerate', 'configure', 'ignore', 'admin', 'record', 'stories'));

alter table "invite" drop constraint "invite_capabilities_check";
alter table "invite" add constraint "invite_capabilities_check" check (
  cardinality("capabilities") >= 1
  and "capabilities" <@ array['text', 'edit', 'regenerate', 'configure', 'ignore', 'admin', 'record', 'stories']
);
