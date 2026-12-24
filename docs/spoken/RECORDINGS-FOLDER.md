# Keeping the recordings out of AddOns

The game goes over every file under `Interface\AddOns` before a `/reload`, whether its addon is on or
off. The voice packs are tens of thousands of small files, so the game can freeze for many seconds
before the loading screen shows ([#1748](https://github.com/rusty-key/spoken-wow/issues/1748)). It goes
over no other folder, and it can play sounds from one.

Measured on Windows with an NVMe disk:

| Files in `Interface\AddOns` | `/reload` |
|---|---|
| 168,555: English and Spanish packs | about 31 s |
| 66,360: Spanish packs, without Alliance quests | 19 s |
| 7,384: the same Spanish packs, recordings moved out | 10 s |

This is optional. Without it Spoken plays from the packs, as always.

## Set it up

1. Close the game.
2. Move the recordings. From a copy of this repository:

   ```powershell
   # Windows, in PowerShell (as administrator if the game is in Program Files)
   powershell -ExecutionPolicy Bypass -File scripts\spoken\move-recordings.ps1 -Game "C:\Program Files (x86)\World of Warcraft\_forever_"
   ```

   ```sh
   # macOS and Linux
   scripts/spoken/move-recordings.sh "/path/to/World of Warcraft/_forever_"
   ```

3. Start the game and type `/sp folder Interface\SpokenAudio`. It is set once, for every character.
4. Play a line, then `/reload`.

By hand, step 2 is moving each pack's `Sounds` or `generated\sounds` folder, keeping its place under the
pack's name. Everything else in the pack stays where it is:

```
Interface\AddOns\SpokenPlacesAudio\Sounds                     -> Interface\SpokenAudio\SpokenPlacesAudio\Sounds
Interface\AddOns\SpokenQuestsAudioShared\generated\sounds     -> Interface\SpokenAudio\SpokenQuestsAudioShared\generated\sounds
```

## Keep it up

- **After a voice pack updates, run step 2 again.** CurseForge and the Spoken Manager install into
  `Interface\AddOns`, so an updated pack's recordings are back there. They play, and the newer ones win
  over those you moved before; only the freeze is back until you move them.
- **After removing a voice pack,** delete its folder in `Interface\SpokenAudio` too. The script names any
  it finds without its pack.
- Updating Spoken itself needs nothing.

## Undo it

Run step 2 with `-Back` (`--back` on macOS and Linux), then type `/sp folder off`.

## If a line is silent

- `/sp folder` alone says where recordings are looked for.
- The game finds new files only as it starts: close it and open it again after moving them.
- The folder has to be inside the game's own. Another drive is refused.
