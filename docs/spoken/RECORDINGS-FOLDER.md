# Move voice files out of AddOns by hand

The game looks through every file under `Interface\AddOns` on each `/reload`, even in addons that are
switched off. Voice packs hold tens of thousands of files, so a few of them can freeze the game for many
seconds. The game does not look through its `Sound` folder, and Spoken 3.17.0 and later also plays voice
files from `Sound\Spoken`.

**With Spoken Manager you need none of this.** Turn on **Keep Voice Files Outside AddOns** under Settings,
Game Folders. It moves the files and keeps them there through updates.

Measured on Windows with an NVMe disk ([#1748](https://github.com/rusty-key/spoken-wow/issues/1748)):

| Files in `Interface\AddOns` | `/reload` |
|---|---|
| 168,555: English and Spanish packs | about 31 s |
| 66,360: Spanish packs, without Alliance quests | 19 s |
| 7,384: the same Spanish packs, voice files moved out | 10 s |

## Move them

You need Spoken 3.17.0 or later; older versions go silent.

1. Close the game.
2. Open your game's folder, such as `World of Warcraft\_forever_`. Make a folder named `Sound` in it if
   there is none, and a folder named `Spoken` in that.
3. For each voice pack in `Interface\AddOns` (its name starts with `Spoken` and has `Audio` in it), make a
   folder with exactly the same name in `Sound\Spoken`.
4. Move the pack's sound folder there. Quests and Gossip packs have `generated\sounds`; Places, Readables
   and Bosses packs have `Sounds`. Leave everything else in the pack where it is.
5. Start the game and play a line. `/reload` is not enough: the game finds moved files only as it starts.

```
Interface\AddOns\SpokenPlacesAudio\Sounds                  goes to  Sound\Spoken\SpokenPlacesAudio\Sounds
Interface\AddOns\SpokenQuestsAudioShared\generated\sounds  goes to  Sound\Spoken\SpokenQuestsAudioShared\generated\sounds
```

## Or let a script move them

The script does steps 2 to 4 for every pack. It moves only the voice packs' files, and stops without
changing anything if the game is open or a folder is a link. Close the game, then run both lines, with your
own game folder in the second.

Windows, in PowerShell ([read the script](https://github.com/rusty-key/spoken-wow/blob/master/scripts/spoken/move-recordings.ps1)):

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/rusty-key/spoken-wow/master/scripts/spoken/move-recordings.ps1 -UseBasicParsing -OutFile "$HOME\move-recordings.ps1"
powershell -ExecutionPolicy Bypass -File "$HOME\move-recordings.ps1" -Game "C:\Program Files (x86)\World of Warcraft\_forever_"
```

macOS and Linux, in a terminal ([read the script](https://github.com/rusty-key/spoken-wow/blob/master/scripts/spoken/move-recordings.sh)):

```sh
curl -fL -o ~/move-recordings.sh https://raw.githubusercontent.com/rusty-key/spoken-wow/master/scripts/spoken/move-recordings.sh
bash ~/move-recordings.sh "/Applications/World of Warcraft/_forever_"
```

## After a voice pack updates

CurseForge puts an updated pack's files back in `Interface\AddOns`. The new files play, but the freeze is
back until you move them again. By hand, delete the pack's old folder in `Sound\Spoken` first, so old files
do not stay behind. The script can simply be run again.

## After you remove a voice pack

Delete its folder in `Sound\Spoken` too. Spoken does not play it any more, but it still takes disk space.
The script names any it finds.

## Undo it

Close the game and move the folders back, or run the second line again with `-Back` at the end (`--back` on
macOS and Linux). Reinstalling a pack also puts its files back in `Interface\AddOns`; delete its folder in
`Sound\Spoken` afterwards.

## If you use Spoken Manager later

Turn on **Keep Voice Files Outside AddOns** and the Manager takes over the files you moved. With it off, the
next update or repair of a pack puts them back in `Interface\AddOns`. It downloads nothing twice either way.
