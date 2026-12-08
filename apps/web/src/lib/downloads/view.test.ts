import { describe, expect, it } from "vitest";

import { zipsOf } from "./channel";
import { downloadsView } from "./view";

const totals = (path: string, total: number, label: string | null = null) => ({
  path,
  label,
  day: 1,
  week: total,
  month: total,
  total,
});

describe("downloadsView", () => {
  it("gives a language row per language and team, Quests its busiest folder", () => {
    const view = downloadsView(
      [
      totals("/packs/SpokenQuestsAudioAlliance_deDE/20261101T000000Z.json", 5),
      totals("/packs/SpokenQuestsAudioAlliance_deDE/20261201T000000Z.json", 7),
      totals("/packs/SpokenQuestsAudioHorde_deDE/20261201T000000Z.json", 9),
      totals("/packs/SpokenZonesAudio_deDE/20261001T000000Z.json", 2),
      totals("/packs/SpokenPlacesAudio_deDE/20261201T000000Z.json", 3),
      totals("/packs/SpokenPlacesAudio/20261201T000000Z.json", 20),
      totals("/packs/SpokenBossesAudio_plPL_wowpopolsku-2-0/20261201T000000Z.json", 4),
      totals("/packs/stray.json", 6),
      ],
      "total",
    );
    expect(view.zips).toEqual([]);
    // Busiest Quests first, then by language code.
    expect(view.languages.map((l) => [l.lang, l.team])).toEqual([
      ["deDE", null],
      ["enUS", null],
      ["plPL", "wowpopolsku-2-0"],
    ]);
    const de = view.languages[0]!;
    expect(de.sections.quests.total).toBe(12);
    expect(de.questFolders.horde?.total).toBe(9);
    expect(de.sections.places.total).toBe(5);
    expect(view.languages[2]!.sections.bosses.total).toBe(4);
  });

  it("counts the folders packs shipped under before with today's sections", () => {
    const [fr] = downloadsView(
      [
        totals("/packs/SpokenQuestsAudio_frFR/20261001T000000Z.json", 2),
        totals("/packs/SpokenBooksAudio_frFR/20261001T000000Z.json", 3),
      ],
      "total",
    ).languages;
    expect(fr!.questFolders.shared?.total).toBe(2);
    expect(fr!.sections.quests.total).toBe(2);
    expect(fr!.sections.readables.total).toBe(3);
  });

  it("lists Spoken's zips by version, newest first", () => {
    const view = downloadsView([totals(`/blobs/${"a".repeat(64)}`, 3, "spoken 3.9.0"), totals(`/blobs/${"b".repeat(64)}`, 4, "spoken 3.10.0")], "week");
    expect(view.zips.map((z) => z.label)).toEqual(["spoken 3.10.0", "spoken 3.9.0"]);
  });
});

describe("zipsOf", () => {
  it("names each zip of the index by product and version, and skips a malformed one", () => {
    const sha = "c".repeat(64);
    expect(zipsOf({ addons: { spoken: [{ version: "3.13.2", sha256: sha }, { version: "x", sha256: "nope" }] } })).toEqual([
      { path: `/blobs/${sha}`, label: "spoken 3.13.2" },
    ]);
  });
});
