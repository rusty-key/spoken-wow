# Spoken Stories

Campfire stories: a player picks a lore story in Azeroth's Compendium and tells it line by line in
/say. Spoken plays each line in a voice of the teller's race and sex, for the teller and for every
player near who has Spoken.

`Spoken_Stories` is not in Spoken's zip yet (`scripts/spoken/package.sh`), and production has no
stories: `Data/Stories.lua` is an empty export, with which the module adds nothing to the game.

## How a line is heard

Tell only sends the line to chat. When it comes back in `CHAT_MSG_SAY`, `CHAT_MSG_YELL` or
`CHAT_MSG_EMOTE`, the teller's client plays it by the same code as everybody else's (`Listen.lua`),
so the teller hears what the others hear. There are no addon messages. Outdoors the game lets
an addon use /say and /yell only on a click or a key press. Emotes, and instances, have no such rule,
so it is the module that sends a line only from the Tell button or its key.

A line is known by its words (`Match.lua`), without letter case, punctuation and extra spaces. Two
players may have two releases: a line keeps its older wordings (`was`), and where it is the next line
of a story being told, up to two words of a line of eight or more may differ.

The voice is the teller's race and sex, from `GetPlayerInfoByGUID`. A line no installed pack has is
words alone, for the time it takes to read. An emote is always words alone.

## What a listener's game refuses

Anyone can type a story line, so each listener's own game decides (`Session.lua`, `Listen.lua`). The
Tell button follows the same rules, so an honest teller never meets them.

| Rule | |
| --- | --- |
| No stories in the six capital cities | fixed |
| No stories where the game hides chat from addons | fixed |
| No stories in combat; a fight stops one | fixed |
| Dungeons, raids and battlegrounds | off, a setting each; arenas and scenarios never |
| One teller at a time, until the story ends, its closing emote included, or a minute passes in silence | fixed |
| A minute's rest for the teller after a story | fixed |
| Lines in order, up to two missed | fixed |
| A line said before the one before it ends waits in the queue, as all do while it is stopped | fixed |
| A line played is not played again from the same teller for ten minutes | fixed, until /reload |
| A yell only in a story the listener heard begin in /say | fixed |
| Whom to hear | everyone; friends, guild and group; nobody |
| Muted players, and the game's ignore list | the Mute button on the narrator |
| Another player's line waits for nothing of Spoken's own, and is dropped for all of it | fixed |

What the game hides (`issecretvalue`) counts as a no.

## The data

`Data/Stories.lua` is exported from `story` and `story_version` by `make stories-export`
(`pipelines/places/tools/stories`): every current version of a story that is not archived. Never edit
it by hand. The line keys and clip names are frozen (`apps/web/src/lib/stories/naming.ts`).

```lua
SpokenStories = {
  ["mankriks-wife"] = {
    teller = "horde", kind = "local", length = "short",
    races = { "orc" },                       -- the client's names: the undead are "scourge"
    zones = { 1413 },
    sources = { { "Mankrik", "https://warcraft.wiki.gg/wiki/Mankrik" } },
    text = { enUS = { title = "...", teaser = "...", parts = {
      { title = "He Asks Everybody", lines = {
        { "k3f9x2ma", say = "...", was = { "an older wording" } },
        { "p0c4d8zz", emote = "pokes at the embers with a stick." },
      } },
    } } },
  },
}
```

## The sound pack

The site voices each spoken line once per teller and files the take under the clip's name
(`apps/web/src/lib/stories/clips.ts`). Release on the site's Release page builds `SpokenStoriesAudio`
from the live takes and publishes it to the Manager channel, its only store. Until the stories are
released on the site (`apps/web/src/lib/features.ts`), only site admins see it there.

The pack holds the clips of the current stories (`pipelines/lib/stories.mjs`): every said or yelled
line of a story that is not archived, in each enabled voice of its side. A clip with no take is left
out and its line is shown as words; the release's log counts them. Every clip ships whole, never as
sentence pieces.

`MIN_SPOKEN` in `scripts/lib/packs.mjs` names the first Spoken that ships the module, and a release of
the pack is refused until that Spoken is out. To launch:

1. Release a Spoken Manager that knows `Spoken_Stories` and the stories' section. An older one
   refuses a Spoken zip holding a folder it does not know, so players need it before step 2.
2. Export the stories (`make stories-export`), add `Spoken_Stories` to `scripts/spoken/package.sh`, set
   `MIN_SPOKEN.stories` to the Spoken that ships it, and release that Spoken.
3. Press Release for Stories.

To try all of it first, with only players on the Manager's Preview channel seeing it:

1. Release the Manager as above, with the Preview channel in it.
2. On a branch, do step 2 for a beta: tag `spoken/v<version>-beta.1`, and mark the GitHub release as a
   pre-release before publishing its draft. `MIN_SPOKEN.stories` is the stable version, which its beta
   satisfies.
3. Press Release to Preview for Stories (`docs/platform/TEAMS.md`, *Preview*).
4. Once the stable Spoken is out, approve the version on the site's Team releases page. Players get
   the files that were tested.

Only a site that runs its own releases (`SPOKEN_RELEASE_ENV`) can release the pack: the
`release-packs.yaml` workflow another site starts has no stories section.

`pipelines/places/tools/stories/build-lookup.mjs` writes the pack's `Data/Sounds.lua`, which registers
it with the module (`Audio.lua`):

```lua
SpokenStoriesAudioPacks[ADDON_NAME] = {
  version = 1, format = "ogg", language = "enUS", bitrate = 128,
  stories = { ["mankriks-wife"] = { ["k3f9x2ma"] = {
    ["orc-male"] = { file = "mankriks-wife\\k3f9x2ma-orc-male", len = 12.24, times = "0 .2 .4" },
  } } },
}
```

`file` is the take's own, in the pack's `Sounds` folder, `len` its seconds and `times` its word times
(`packTimes`, `pipelines/lib/word-times.mjs`). A line is played from a pack in the language it was said
in, the player's chosen voices first.

## The windows

The Stories tab has the list, by continent and zone, and the story's page. Minimize folds it to a small
window with the next line and the buttons. Spoken's minimap menu opens whichever was open last. The key
Tell the Next Story Line, under Spoken in the game's key bindings, is unbound.

Progress is kept by line key, with the times told, favorites and filters, in `SpokenStoriesSettings`,
for the account.
