# Content packs

A content pack is an addon that brings a client's dungeons, bosses, quests, books and places, with
no voice and no code. Spoken carries only the player and its modules' code; what a client has to tell comes
beside it, so an expansion ships and updates on its own, and its voices come in voice packs as
before. Retail's expansions are the reason: each is a content pack of its own.

On Retail, Spoken and its modules drop the Classic data they ship before the packs are laid over
them, so a player there sees only what the packs bring. Elsewhere a pack adds to that data.

Spoken merges a pack's tables by id over its own and every other pack's, before its modules read
them. A pack never replaces a module's data whole, and two packs can each bring part of one section.

## The .toc

```
## Title: Spoken Midnight
## Version: 1.0
## Dependencies: Spoken
## LoadOnDemand: 1
## X-Spoken-Content: midnight
## X-Spoken-ContentFormat: 1
## X-Spoken-Needs: content-packs, content-quests

Dungeons.lua
Bosses.lua
Quests.lua
Readables.lua
Places.lua
```

| Key | What it is |
| --- | --- |
| `X-Spoken-Content` | A name for the content, such as `midnight`. Its presence makes the addon a content pack. |
| `X-Spoken-ContentFormat` | `1`. Spoken skips a pack whose format it cannot read. |
| `X-Spoken-Needs` | Optional. Features of Spoken the pack needs, comma-separated, each a name `Spoken:Supports` knows (`docs/spoken/API.md`). A Spoken without one of them does not load the pack and tells the player at login to update Spoken. `story:<kind>` names are not accepted here: the modules register them after content packs load. A pack with quests needs `content-quests`: an older Spoken takes the rest of the pack and drops its quests without telling the player. |

`LoadOnDemand` and `Dependencies: Spoken` are required. Spoken loads every installed content pack
while it loads, after its own files and before its modules, so a module finds the pack's tables as
its own files run. A pack that loads on its own skips the format and `X-Spoken-Needs` checks, and if
the game loads it after a module, that module has already taken its content.

List the client's interface number in `## Interface:`. A pack for Retail lists only Retail's.

## Registering

Each file calls `Spoken:RegisterContent(section, data)`. `data` is a table of kinds, each a table
keyed by the same ids Spoken's own data uses:

| Section | Kind | Merged into |
| --- | --- | --- |
| `dungeons` | `dungeons`, `worldBosses` | `SpokenDungeons` (`Spoken/Data/Dungeons.lua`) |
| `bosses` | `maps`, `creatures`, `stories`, `cameraGroups`, `cameraNudges` | `SpokenBosses.maps`, `SpokenBossCreatures`, `SpokenBossStories`, `SpokenBossCameraGroups`, `SpokenBossCameraNudges` (`Spoken_Bosses/Data/`) |
| `readables` | `index`, `loose`, `pages`, `books`, `owners`, `places` | `SpokenReadablesData.<kind>`, and `SpokenReadablesBookInfo.books` for `places` (`Spoken_Readables/Data/`) |
| `places` | `zones`, `subzones` | Places' lore, keyed by language first: `zones = { enUS = { [uiMapID] = entry } }` |
| `places` | `pictures` | Places' pictures, as `Spoken_Places/Data/Pictures.lua`, each with `folder`: the path of the pack's own picture folder |
| `quests` | `quests` | The Quests tab: `SpokenQuestsCompendium.quests` (`Spoken_Quests/Data/Compendium.lua`), by quest id: its title, its `zones` or `sort`, `prev`, `dungeon` and the rest that file's header lists |
| `quests` | `sorts` | The names of the `sort` ids: `SpokenQuestsCompendium.sorts` |
| `quests` | `text` | `SpokenQuestsText` (`Spoken_Quests/Data/QuestText.lua`): each quest's `accept`, `progress` and `complete` |
| `quests` | `faces` | `SpokenQuestFaces` (`Spoken_Quests/Data/QuestFaces.lua`): a creature's display id, for its portrait |

The shape under each kind is the shape of the file it is merged into; read that file for it.

```lua
Spoken:RegisterContent("dungeons", {
    dungeons = {
        [2805] = { zone = 2395, "Windrunner Spire" },
        [2912] = { zone = 2405, raid = true, "The Voidspire" },
    },
})
Spoken:RegisterContent("quests", {
    quests = { [86733] = { "The quest's title", zones = { 2395 } } },
    text = { [86733] = { accept = "The road burns, $N.", complete = "Well fought." } },
})
```

`raid = true` in a dungeon's entry makes it a raid. Without it an instance is a dungeon on Retail,
and elsewhere is one unless it is a raid Spoken knows.

A section or kind Spoken does not know is skipped and said in the debug log. `RegisterContent`
returns whether anything was taken, and never raises.

## How tables merge

A key both sides have is merged in turn when both values are tables, so a pack adds areas to a zone
Spoken already tells. A list (a table whose `[1]` is set) is taken whole: a boss list or a book's
pages from a later pack replaces the earlier one rather than mixing with it. Packs load in the order
the game lists the addons; a later pack wins where two give the same id.

Each module lays the packs over its own tables once its data files have run, since each data file
assigns its tables afresh (`Spoken:ApplyContent`). A module not installed takes nothing.

Places' lore is taken only in a language Places already has lore in, built in or from a text pack: a
pack's zones in a language of its own are not read. On Retail a client's own language is read where
a pack has places in it, else English. One place in that language is enough, and it hides every
place the packs have only in English, so translate all of a pack's places or none. A text pack with
places does the same for its language, even where it translates none of the pack's. A text pack's
translation of a place wins over a content pack's.

File quests, books and dungeons under a zone, not a continent: one filed under a continent's own map
gets a line of its own under Other Lands. A continent's story opens once the player has found one of
its zones, so a pack that tells a continent tells a zone on it too. Quel'Thalas is a continent of its
own here, and its zones do not count for the Eastern Kingdoms.

## A voice pack's own content

A voice pack can bring the items it voices that Spoken's data does not have yet, such as a book a
player contributed in one language only. It carries them as content, in the sections and shapes
above, through a global rather than `RegisterContent`, because a voice pack does not depend on
Spoken and may load before it:

```lua
SpokenPackContent = SpokenPackContent or {}
table.insert(SpokenPackContent, {
    addon = "SpokenReadablesAudio_esMX", language = "esMX", section = "readables",
    data = { books = { ... }, pages = { ... }, owners = { ... }, places = { ... } },
})
```

It differs from a content pack's in three ways:

- **Words only in the Text Language.** A kind holding words is taken only from an entry whose
  `language` is the player's Text Language (`Spoken:TextLanguage()`). The bosses' `maps`,
  `creatures` and cameras and the quests' `faces` hold none, so they are taken from a pack in any
  language: the boss is listed and found, and told where it has a story in the Text Language or English.
- **It only adds.** An entry Spoken has is kept whole: a voice pack adds a book, an item's owner or a
  boss's story, but never retitles a book, or adds its words to a quest that has some. A dungeon's
  boss list gains the bosses it lacks, by `key`. Words for items Spoken has come through each
  module's own pack lookups, as before.
- **It is taken whenever it arrives.** Spoken lays each entry over the module's tables when the
  module applies them and as each addon loads, and calls the `onAdded` the module passed to
  `Spoken:ApplyContent(section, tables, onAdded)` so it rebuilds what it built from them.
  `Spoken:ContentOrigin(section, kind, id)` names the pack that added an id.

Places takes no content from voice packs: a place's lore reaches Spoken only from Spoken's data,
content packs and text packs.

The pipelines write it from the same exporters as Spoken's own data; it is never written by hand. A
readables or quests pack carries the items Spoken's own files lack. A bosses pack carries every live
boss, as a player's Spoken may be older than the files it was built beside.

## Ids

The ids are Spoken's frozen ones (`AGENTS.md`): uiMapIDs, instance map ids, encounter ids, page
ids. A book page the game gives no id for takes a minted `n{uuid}` id from spoken.quest, so every
pack names the page the same way.
