# Content packs

A content pack is an addon that brings a client's dungeons, bosses, books and places, with no voice
and no code. Spoken carries only the player and its modules' code; what a client has to tell comes
beside it, so an expansion ships and updates on its own, and its voices come in voice packs as
before. Retail's expansions are the reason: each is a content pack of its own.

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
## X-Spoken-Needs: content-packs

Dungeons.lua
Bosses.lua
Readables.lua
Places.lua
```

| Key | What it is |
| --- | --- |
| `X-Spoken-Content` | A name for the content, such as `midnight`. Its presence makes the addon a content pack. |
| `X-Spoken-ContentFormat` | `1`. Spoken skips a pack whose format it cannot read. |
| `X-Spoken-Needs` | Optional. Features of Spoken the pack needs, comma-separated, each a name `Spoken:Supports` knows (`docs/spoken/API.md`). A Spoken without one of them does not load the pack and tells the player at login to update Spoken. `story:<kind>` names are not accepted here: the modules register them after content packs load. |

`LoadOnDemand` and `Dependencies: Spoken` are required. Spoken loads every installed content pack
while it loads, after its own files and before its modules, so a module finds the pack's tables as
its own files run. A pack that loads on its own skips the format and `X-Spoken-Needs` checks, and if
the game loads it after Spoken Places, its places arrive too late to be read.

List the client's interface number in `## Interface:`. A pack for Retail lists only Retail's.

## Registering

Each file calls `Spoken:RegisterContent(section, data)`. `data` is a table of kinds, each a table
keyed by the same ids Spoken's own data uses:

| Section | Kind | Merged into |
| --- | --- | --- |
| `dungeons` | `dungeons`, `worldBosses` | `SpokenDungeons` (`Spoken/Data/Dungeons.lua`) |
| `bosses` | `maps`, `creatures`, `stories`, `cameraGroups`, `cameraNudges` | `SpokenBosses.maps`, `SpokenBossCreatures`, `SpokenBossStories`, `SpokenBossCameraGroups`, `SpokenBossCameraNudges` (`Spoken_Bosses/Data/`) |
| `readables` | `index`, `loose`, `pages`, `books`, `owners`, `places` | `SpokenReadablesData.<kind>`, and `SpokenReadablesPlaces.books` for `places` (`Spoken_Readables/Data/`) |
| `places` | `zones`, `subzones` | Places' lore, keyed by language first: `zones = { enUS = { [uiMapID] = entry } }` |
| `places` | `pictures` | Places' pictures, as `Spoken_Places/Data/Pictures.lua`, each with `folder`: the path of the pack's own picture folder |

The shape under each kind is the shape of the file it is merged into; read that file for it.

```lua
Spoken:RegisterContent("dungeons", {
    dungeons = { [2805] = { zone = 2405, "Voidscar Arena" } },
})
```

A section or kind Spoken does not know is skipped and said in the debug log. `RegisterContent`
returns whether anything was taken, and never raises.

## How tables merge

A key both sides have is merged in turn when both values are tables, so a pack adds areas to a zone
Spoken already tells. A list (a table whose `[1]` is set) is taken whole: a boss list or a book's
pages from a later pack replaces the earlier one rather than mixing with it. Packs load in the order
the game lists the addons; a later pack wins where two give the same id.

A module's tables are merged when the module has finished loading, since its own data file assigns
them afresh. A module not installed takes nothing. Places reads its kinds through
`Spoken:ContentIn("places", kind)` as its lore and pictures load. Places' lore is taken only in a language
Places already has lore in, built in or from a text pack: a pack's zones in a language of its own
are not read. A text pack's translation of a place wins over a content pack's.

## Ids

The ids are Spoken's frozen ones (`AGENTS.md`): uiMapIDs, instance map ids, encounter ids, page
ids. A book page the game gives no id for takes a minted `n{uuid}` id from spoken.quest, so every
pack names the page the same way.
