-- A voice set given its NPC type on the site, such as a named NPC's own set given a flavor of its
-- own (orc-male-thrall). The game names no type for those sets, so without this their NPCs keep
-- the game's voice forever. An import never replaces a type given here.
alter table "npc_bark_set" add column "typeEdited" boolean not null default false;
alter table "npc_bark_set" add column "typeEditedBy" text references "user" ("id") on delete set null;

-- What each of the game's clips says, transcribed from its audio, every clip whether a type reads
-- it yet or not: a set given a type on the site takes its barks from here at once. Game data,
-- written by make quests-import-barks, never edited; a bark's own text is edited in npc_bark.
create table "npc_bark_clip" (
  "gameFile" integer not null,
  "lang"     text    not null default 'enUS',
  "text"     text    not null,
  primary key ("gameFile", "lang")
);
