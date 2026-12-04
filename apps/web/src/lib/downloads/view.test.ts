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
  firstHour: "2026-12-01T00:00:00.000Z",
  lastHour: "2026-12-04T00:00:00.000Z",
});

describe("downloadsView", () => {
  it("groups manifests by pack, newest revision first, and lists the zips by version", () => {
    const view = downloadsView([
      totals("/packs/SpokenQuestsAudio_deDE/20261001T000000Z.json", 5),
      totals("/packs/SpokenQuestsAudio_deDE/20261101T000000Z.json", 7),
      totals("/packs/SpokenZonesAudio/20261001T000000Z.json", 20),
      totals(`/blobs/${"a".repeat(64)}`, 3, "spoken 3.9.0"),
      totals(`/blobs/${"b".repeat(64)}`, 4, "spoken 3.10.0"),
    ]);
    expect(view.packs.map((p) => [p.id, p.total])).toEqual([
      ["SpokenZonesAudio", 20],
      ["SpokenQuestsAudio_deDE", 12],
    ]);
    expect(view.packs[1]!.revs.map((r) => r.rev)).toEqual(["20261101T000000Z", "20261001T000000Z"]);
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
