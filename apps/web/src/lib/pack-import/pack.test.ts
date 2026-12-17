import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { describePack, parseLengthTable, readPacks, zipEntries, type PackEntry } from "./pack";

const TABLE = `if not VoiceOver or not VoiceOver.DataModules then return end
SpokenQuestsAudioShared.SoundLengthLookupByFileName = {
    ["8052-complete"] = 3.76,
    ["1718-accept-dwarf-male-guard"] = 34.32,
    ["1022-goblin-male-gruff"] = 5,
}
`;

const TOC = "## Title: Spoken Audio: Quests - Shared\n## Version: 2.4.0\n## X-SpokenQuests-DataModule-Version: 1\n";

const MODIFIED = Date.parse("2026-01-02T03:04:05Z");

function entry(path: string, text = "x"): PackEntry {
  const bytes = strToU8(text);
  return { path, size: bytes.byteLength, modifiedAt: MODIFIED, read: async () => bytes };
}

function shared(folder = "SpokenQuestsAudioShared", files: Record<string, string> = {}): PackEntry[] {
  const all: Record<string, string> = {
    [`${folder}/${folder}.toc`]: TOC,
    [`${folder}/generated/sound_length_table.lua`]: TABLE,
    [`${folder}/generated/sounds/quests/8052-complete.ogg`]: "a",
    [`${folder}/generated/sounds/quests/1718-accept-dwarf-male-guard.ogg`]: "b",
    [`${folder}/generated/sounds/followup/1022-goblin-male-gruff.ogg`]: "c",
    ...files,
  };
  return Object.entries(all).map(([path, text]) => entry(path, text));
}

describe("parseLengthTable", () => {
  it("reads every stem the pack lists, with its length", () => {
    expect(parseLengthTable(TABLE)).toEqual(
      new Map([
        ["8052-complete", 3.76],
        ["1718-accept-dwarf-male-guard", 34.32],
        ["1022-goblin-male-gruff", 5],
      ]),
    );
  });
});

describe("describePack", () => {
  it("reads an English pack, which carries no language", () => {
    expect(describePack("SpokenQuestsAudioHorde")).toEqual({ pack: "horde", lang: "enUS" });
  });

  it("reads a team's pack in another language", () => {
    expect(describePack("SpokenQuestsAudioHorde_deDE_stimmen")).toEqual({ pack: "horde", lang: "deDE" });
  });

  it("is no quests pack for another section's folder", () => {
    expect(describePack("SpokenPlacesAudio")).toBeNull();
    expect(describePack("SpokenQuestsAudio")).toBeNull();
  });
});

describe("readPacks", () => {
  it("names each clip by the take file it replaces", async () => {
    const [pack] = await readPacks(shared(), "enUS");
    expect(pack).toMatchObject({ folder: "SpokenQuestsAudioShared", version: "2.4.0", lang: "enUS", skipped: [] });
    expect(pack.error).toBeUndefined();
    expect(pack.clips.map((c) => [c.file, c.entry.modifiedAt])).toEqual([
      ["followup/1022-goblin-male-gruff.mp3", MODIFIED],
      ["quests/1718-accept-dwarf-male-guard.mp3", MODIFIED],
      ["quests/8052-complete.mp3", MODIFIED],
    ]);
  });

  it("reads a pack inside the folder that was picked", async () => {
    const nested = shared().map((e) => ({ ...e, path: `dist/${e.path}` }));
    const [pack] = await readPacks(nested, "enUS");
    expect(pack.clips).toHaveLength(3);
  });

  it("lists stems without files and files without stems", async () => {
    const entries = shared().filter((e) => !e.path.endsWith("8052-complete.ogg"));
    entries.push(entry("SpokenQuestsAudioShared/generated/sounds/gossip/stray.ogg"));
    const [pack] = await readPacks(entries, "enUS");
    expect(pack.clips.map((c) => c.file)).not.toContain("quests/8052-complete.mp3");
    expect(pack.skipped).toEqual([
      { path: "SpokenQuestsAudioShared/generated/sounds/gossip/stray.ogg", reason: "not in the length table" },
      { path: "8052-complete", reason: "no clip for this stem" },
    ]);
  });

  it("refuses a pack in another language", async () => {
    const [pack] = await readPacks(shared(), "deDE");
    expect(pack.error).toBe("This pack is enUS; open the import for enUS instead.");
    expect(pack.clips).toEqual([]);
  });

  it("refuses a folder that is not a quests pack", async () => {
    const [pack] = await readPacks([entry("SpokenPlacesAudio/SpokenPlacesAudio.toc", "## X-SpokenPlaces-Language: enUS")], "enUS");
    expect(pack.error).toMatch(/not a Spoken quests pack/);
  });

  it("refuses a quests folder whose .toc is no data module", async () => {
    const entries = shared().map((e) => (e.path.endsWith(".toc") ? entry(e.path, "## Title: x\n") : e));
    const [pack] = await readPacks(entries, "enUS");
    expect(pack.error).toMatch(/X-SpokenQuests-DataModule-Version/);
  });

  it("reads each pack of a folder holding several", async () => {
    const packs = await readPacks([...shared(), ...shared("SpokenQuestsAudioHorde")], "enUS");
    expect(packs.map((p) => p.folder)).toEqual(["SpokenQuestsAudioHorde", "SpokenQuestsAudioShared"]);
  });
});

describe("zipEntries", () => {
  it("reads a zipped pack as the folder reads", async () => {
    const zipped = zipSync(
      Object.fromEntries(shared().map((e) => [e.path, [strToU8(e.path.endsWith(".toc") ? TOC : e.path.endsWith(".lua") ? TABLE : "z"), { mtime: MODIFIED }]])),
    );
    const file = new File([zipped], "pack.zip");
    const [pack] = await readPacks(await zipEntries(file), "enUS");
    expect(pack.clips.map((c) => c.file)).toEqual([
      "followup/1022-goblin-male-gruff.mp3",
      "quests/1718-accept-dwarf-male-guard.mp3",
      "quests/8052-complete.mp3",
    ]);
    expect(new TextDecoder().decode(await pack.clips[0].entry.read())).toBe("z");
    // A zip keeps local time to two seconds.
    expect(Math.abs(pack.clips[0].entry.modifiedAt - MODIFIED)).toBeLessThan(24 * 3600 * 1000);
  });
});
