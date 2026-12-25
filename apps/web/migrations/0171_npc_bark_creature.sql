-- Which of the game's voice sets each creature greets in; 0 is a creature the game gives no voice.
-- Guessing the set from an NPC's race would play our voice over the game's for one with a voice of
-- its own. Game data, written by make quests-import-npc-types, never edited.
create table "npc_bark_creature" (
  "npcId" integer primary key,
  "setId" integer not null
);
