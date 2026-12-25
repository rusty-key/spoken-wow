-- Which of the game's voice sets each creature greets in (NPCSounds id), from its displays in
-- Forever's tables. A bark plays only for a creature whose own set is muted: an NPC with a voice
-- of its own (most named NPCs) is never muted, and guessing its set from its race would play our
-- voice over the game's. Set 0 is a creature the game gives no voice. Game data, written by make
-- quests-import-npc-types, never edited.
create table "npc_bark_creature" (
  "npcId" integer primary key,
  "setId" integer not null
);
