---
curseforge: 1660199
wago: QNlz3YKe
release: quests-audio-shared
section: quests
lang: enUS
pack: shared
github: false
slug: spoken-audio-quests-shared
name: Spoken Audio: Quests - Shared
summary: Quest dialogue both factions can hear, voiced. Install alongside the Alliance or Horde pack. Needs Spoken.
categories:
  - Audio & Video
  - Roleplay
  - Quests & Leveling
license: MIT
---

## Share feedback on new voices: [https://spoken.quest/listen](https://spoken.quest/listen)

## Made a better voice? Send it to us: [https://spoken.quest/listen/offer](https://spoken.quest/listen/offer)

Voiced dialogue for the quests **both factions** can take. Neutral hubs like Booty Bay, Gadgetzan, Everlook and Ratchet live here, along with every other quest whose giver talks to either side.

**Everyone wants this pack**, and on its own it is only part of the story. Pair it with your side, and with the player:

1. **[Spoken](https://www.curseforge.com/wow/addons/spoken)** — the player. Without it no pack plays.
2. **[Spoken Audio: Quests - Alliance](https://www.curseforge.com/wow/addons/spoken-audio-quests-alliance)** or **[(Horde)](https://www.curseforge.com/wow/addons/spoken-audio-quests-horde)** — whichever side your character is on.

## The packs

| Pack | Holds | |
| --- | --- | --- |
<!-- only:curseforge -->
| [All](https://www.curseforge.com/wow/addons/spoken-audio-quests-all) | installs the four below | |
<!-- /only -->
| [Alliance](https://www.curseforge.com/wow/addons/spoken-audio-quests-alliance) | Alliance-only quests | |
| [Horde](https://www.curseforge.com/wow/addons/spoken-audio-quests-horde) | Horde-only quests | |
| **Shared** | quests both factions can take | **this pack** |
| [Gossip](https://www.curseforge.com/wow/addons/spoken-audio-gossip) | NPC gossip chatter | |

Gossip — the chatter NPCs give you when you talk to them without a quest — is optional on top.

<!-- only:wago -->
This pack is not installable from Wago: at several hundred megabytes it is over the upload limit here. Take it from CurseForge, or take all four packs in one download, [All](https://github.com/rusty-key/spoken-wow/releases?q=quests-audio), from GitHub; unzip it into `Interface/AddOns` and the addon finds them.
<!-- /only -->
<!-- only:curseforge -->
If you would rather have one install and not think about it, take **[All](https://www.curseforge.com/wow/addons/spoken-audio-quests-all)** instead. It holds no audio itself - it just tells your addon manager to fetch all four packs.
<!-- /only -->

## Why the pack is split

The whole thing is a large download, and a good part of it is dialogue your character can never reach. Quests only one side can take are in that side's pack. Quests both sides can take, such as those in Booty Bay, Gadgetzan and other neutral hubs, are in Shared.

## Compatibility

For **WoW Forever**, Classic Era and Anniversary, with Spoken 3.15.0 or later. This pack does not load on Retail, where Spoken plays packs made by the community.

## What this is

A rework of the original [AI VoiceOver](https://github.com/mrthinger/wow-voiceover) addon, which makes NPCs speak their quest text. Main changes:

- voices are matched per NPC flavor, instead of just race and gender, so a dwarf warrior and a dwarf official don't sound alike
- object quests are also voiced now, using a narrator voice
- stage directions (`<Advisor Belgrum opens the note.>`) are read by the narrator
- proper voicing of sounds — `<hic>` produces the sound of a hiccup, not the word
- tons of pronunciation fixes
- more natural-sounding performance
