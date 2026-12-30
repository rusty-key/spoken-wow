-- Campfire stories: tales a player tells line by line in /say, voiced in the teller's race and sex.
--
-- A story is one document per version, because its lines are written, moved and dropped together.
-- Rows per line would make restoring yesterday's story a matter of piecing it together.
--
-- "story_line_key" is every line key a story ever had. A take is filed under its line's key, so a
-- key handed to another line would put old audio on new words. Rows are never deleted.
--
-- "origin" is 'uploaded' for a document sent through the API, 'edited' for one saved on the site.
--
-- Stories are Classic's, as barks are, so the tables have no retail copy.

create table "story" (
  "id"         text        primary key
    check ("id" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length("id") <= 64),
  "archivedAt" timestamptz,
  "createdBy"  text        references "user" ("id") on delete set null,
  "createdAt"  timestamptz not null default now()
);

create table "story_version" (
  "storyId"   text        not null references "story" ("id"),
  "lang"      text        not null,
  "version"   integer     not null,
  "isCurrent" boolean     not null default false,
  "doc"       jsonb       not null,
  "origin"    text        not null check ("origin" in ('uploaded', 'edited')),
  "editedBy"  text        references "user" ("id") on delete set null,
  "note"      text,
  "createdAt" timestamptz not null default now(),
  primary key ("storyId", "lang", "version")
);

-- Two current versions would make the words a clip is voiced from ambiguous.
create unique index "story_version_current_idx"
  on "story_version" ("storyId", "lang") where "isCurrent";

create table "story_line_key" (
  "storyId"   text        not null references "story" ("id"),
  "key"       text        not null check ("key" ~ '^[a-z0-9]{8}$'),
  "createdAt" timestamptz not null default now(),
  primary key ("storyId", "key")
);

-- Who can tell a story. "flavor" picks the voice among the roster's for the race and sex; null is
-- not chosen yet, which leaves the teller without a voice until an admin picks one.
create table "story_teller" (
  "race"     text    not null,
  "gender"   text    not null check ("gender" in ('male', 'female')),
  "side"     text    not null check ("side" in ('horde', 'alliance')),
  "flavor"   text,
  "enabled"  boolean not null,
  "position" integer not null unique,
  primary key ("race", "gender")
);

insert into "story_teller" ("race", "gender", "side", "flavor", "enabled", "position") values
  ('orc',      'male',   'horde',    'standard', true,  1),
  ('orc',      'female', 'horde',    'standard', true,  2),
  ('troll',    'male',   'horde',    'standard', true,  3),
  ('troll',    'female', 'horde',    'standard', true,  4),
  ('tauren',   'male',   'horde',    null,       true,  5),
  ('tauren',   'female', 'horde',    'standard', true,  6),
  ('scourge',  'male',   'horde',    'standard', true,  7),
  ('scourge',  'female', 'horde',    'standard', true,  8),
  ('human',    'male',   'alliance', 'standard', false, 9),
  ('human',    'female', 'alliance', 'standard', false, 10),
  ('dwarf',    'male',   'alliance', 'standard', false, 11),
  ('dwarf',    'female', 'alliance', null,       false, 12),
  ('nightelf', 'male',   'alliance', 'standard', false, 13),
  ('nightelf', 'female', 'alliance', 'standard', false, 14),
  ('gnome',    'male',   'alliance', 'standard', false, 15),
  ('gnome',    'female', 'alliance', 'standard', false, 16);

-- Stories joins the sections every take, job, report and recording is keyed by, as 0084 did for
-- bosses. The site files no reports, contributions or recordings for it.

alter table "take"
  drop constraint if exists "take_source_check",
  add constraint "take_source_check"
    check ("source" in ('quests', 'places', 'readables', 'zones', 'books', 'bosses', 'stories'));

alter table "regeneration_job"
  drop constraint if exists "regeneration_job_source_check",
  add constraint "regeneration_job_source_check"
    check ("source" in ('quests', 'places', 'readables', 'zones', 'books', 'bosses', 'stories'));

alter table "regeneration_batch"
  drop constraint if exists "regeneration_batch_source_check",
  add constraint "regeneration_batch_source_check"
    check ("source" in ('quests', 'places', 'readables', 'zones', 'books', 'bosses', 'stories'));

alter table "report"
  drop constraint if exists "report_source_check",
  add constraint "report_source_check"
    check ("source" in ('quests', 'places', 'readables', 'zones', 'books', 'bosses', 'stories'));

alter table "contribution"
  drop constraint if exists "contribution_source_check",
  add constraint "contribution_source_check"
    check ("source" in ('quests', 'places', 'readables', 'zones', 'books', 'bosses', 'stories'));

alter table "take_ack"
  drop constraint if exists "take_ack_source_check",
  add constraint "take_ack_source_check"
    check ("source" in ('quests', 'places', 'readables', 'zones', 'books', 'bosses', 'stories'));

alter table "activity"
  drop constraint if exists "activity_source_check",
  add constraint "activity_source_check"
    check ("source" in ('quests', 'places', 'readables', 'zones', 'books', 'bosses', 'stories'));

alter table "recording"
  drop constraint if exists "recording_source_check",
  add constraint "recording_source_check"
    check ("source" in ('quests', 'places', 'readables', 'zones', 'books', 'bosses', 'stories'));

alter table "pack_icon"
  drop constraint if exists "pack_icon_section_check",
  add constraint "pack_icon_section_check"
    check ("section" in ('quests', 'places', 'readables', 'bosses', 'stories'));

alter table "retail"."contribution"
  drop constraint if exists "contribution_source_check",
  add constraint "contribution_source_check"
    check ("source" in ('quests', 'places', 'readables', 'zones', 'books', 'bosses', 'stories'));
