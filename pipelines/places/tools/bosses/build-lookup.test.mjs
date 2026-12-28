import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildEntries, renderContent, renderLookup } from "./build-lookup.mjs";
import { packContent } from "./shape.mjs";

test("renderLookup nests by map then key, maps ascending, keys in code-unit order", () => {
  const lua = renderLookup([
    { map: 109, key: "zeb", file: "109/zeb", len: 1 },
    { map: 36, key: "b boss", file: "36/b-boss", len: 2 },
    { map: 36, key: "B boss", file: "36/b-boss-1", len: 3 },
    { map: 36, key: "a boss", file: "36/a-boss", len: 4 },
  ]);
  const order = ['[36] = {', '["B boss"]', '["a boss"]', '["b boss"]', '[109] = {'].map((s) => lua.indexOf(s));
  assert.ok(order.every((i) => i >= 0), lua);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test("a file path uses a doubled backslash in Lua", () => {
  const lua = renderLookup([{ map: 36, key: "edwin vancleef", file: "36/edwin-vancleef", len: 41.2 }]);
  assert.ok(lua.includes('file = "36\\\\edwin-vancleef", len = 41.2'), lua);
  assert.ok(lua.includes("SpokenBossesAudioPacks[ADDON_NAME] = pack"));
  assert.ok(lua.includes('"X-SpokenBosses-Language"'));
});

test("a boss with no live take is absent", () => {
  const bosses = [
    { map: 36, key: "a", retired: false },
    { map: 36, key: "b", retired: false },
  ];
  const takes = [{ lineId: "boss:36:a", file: "36/a", durationSec: 5, wordTimes: null }];
  const { entries, skipped } = buildEntries(takes, bosses);
  assert.deepEqual(entries.map((e) => e.key), ["a"]);
  assert.deepEqual(skipped, []);
  assert.ok(!renderLookup(entries).includes('["b"]'));
});

test("a take for no live boss is skipped and reported", () => {
  const bosses = [{ map: 36, key: "a", retired: true }];
  const takes = [
    { lineId: "boss:36:a", file: "36/a", durationSec: 5 },
    { lineId: "boss:9:zz", file: "9/zz", durationSec: 5 },
  ];
  const { entries, skipped } = buildEntries(takes, bosses);
  assert.equal(entries.length, 0);
  assert.deepEqual(skipped, ["36/a", "9/zz"]);
});

test("a key that holds a colon is read back whole", () => {
  const { entries } = buildEntries(
    [{ lineId: "boss:36:a:b", file: "36/ab", durationSec: 5 }],
    [{ map: 36, key: "a:b", retired: false }],
  );
  assert.equal(entries[0].key, "a:b");
});

test("times are written only when the take has word times", () => {
  const withTimes = renderLookup([
    { map: 1, key: "a", file: "1/a", len: 1, times: [0, 0.42, 1.5] },
  ]);
  const without = renderLookup([{ map: 1, key: "a", file: "1/a", len: 1 }]);
  assert.ok(withTimes.includes('times = "0 .42 1.5"'), withTimes);
  assert.ok(!without.includes("times = "));
});

test("a take's text reaches its entry, and the lookup as one Lua string", () => {
  const { entries } = buildEntries(
    [{ lineId: "boss:36:a", file: "36/a", durationSec: 5, text: 'He said "go"\nnow' }],
    [{ map: 36, key: "a", retired: false }],
  );
  assert.equal(entries[0].text, 'He said "go"\nnow');
  assert.ok(renderLookup(entries).includes(', text = "He said \\"go\\"\\010now"'));
});

test("a take with no text has no text field", () => {
  const { entries } = buildEntries(
    [{ lineId: "boss:36:a", file: "36/a", durationSec: 5, text: null }],
    [{ map: 36, key: "a", retired: false }],
  );
  assert.equal(renderLookup(entries).includes("text ="), false);
});

test("the pack says its clips are Ogg, which Spoken_Bosses plays by that extension", () => {
  assert.match(renderLookup([{ map: 36, key: "a", file: "36/a", len: 1 }]), /^\tformat = "ogg",$/m);
});

test("a boss shipped as sentence pieces lists their lengths", () => {
  const lua = renderLookup([{ map: 36, key: "edwin vancleef", file: "36/edwin-vancleef", len: 41.2, pieces: "20 21.2" }]);
  assert.ok(lua.includes('file = "36\\\\edwin-vancleef", len = 41.2, pieces = "20 21.2" }'), lua);
});

// The boss tables as readBosses, readNames and readStories give them.
const boss = (id, map, key, over = {}) => ({
  id, map, key, position: id, encounterIds: [id], creatureId: null, displayId: null, zone: null, retired: false, ...over,
});
const nameMap = (entries) => new Map(Object.entries(entries).map(([id, langs]) => [id, new Map(Object.entries(langs))]));
const storyMap = (entries) => new Map(Object.entries(entries).map(([id, langs]) =>
  [Number(id), new Map(Object.entries(langs).map(([lang, text]) => [lang, { text }]))]));

const BOSSES = [
  boss(1, 36, "edwin vancleef"),
  boss(5, 36, "goblin foreman", { creatureId: 700, displayId: 800 }),
  // In the dungeon's order, as readBosses gives them, not by id.
  boss(9, 2805, "vexx"),
  boss(8, 2805, "tazrah"),
  boss(6, 36, "retired one", { retired: true }),
];
const NAMES = nameMap({
  1: { enUS: "Edwin VanCleef" }, 5: { enUS: "Goblin Foreman", deDE: "Goblinvorarbeiter" },
  9: { enUS: "Vexx" }, 8: { enUS: "Taz'rah" }, 6: { enUS: "Retired" },
});
const STORIES = storyMap({ 1: { enUS: "He led the Brotherhood." }, 5: { deDE: "Er leitet die Mine.", frFR: "Il dirige la mine." } });

test("a pack's content is every live boss with an English name, shaped as the export shapes them", () => {
  const content = packContent(BOSSES, NAMES, STORIES, "deDE");
  assert.deepEqual(Object.fromEntries(Object.entries(content.maps).map(([map, list]) => [map, list.map((b) => b.key)])),
    { 36: ["edwin vancleef", "goblin foreman"], 2805: ["vexx", "tazrah"] });
  assert.equal(content.names.deDE[5], "Goblinvorarbeiter");
  assert.deepEqual(content.stories, {
    36: { "edwin vancleef": "He led the Brotherhood.", "goblin foreman": { deDE: "Er leitet die Mine." } },
  });
  assert.deepEqual(content.creatures.filter((c) => c.creature).map((c) => c.key), ["goblin foreman"]);
});

test("a pack's stories are in its own language, in English only where it has none", () => {
  const stories = storyMap({ 1: { enUS: "He led the Brotherhood.", deDE: "Er führte sie." }, 5: { enUS: "He runs the mine." } });
  assert.deepEqual(packContent(BOSSES, NAMES, stories, "deDE").stories,
    { 36: { "edwin vancleef": { deDE: "Er führte sie." }, "goblin foreman": "He runs the mine." } });
  assert.deepEqual(packContent(BOSSES, NAMES, STORIES, "enUS").stories, { 36: { "edwin vancleef": "He led the Brotherhood." } });
});

test("a boss with no English name is left out of the content and named, not thrown on", () => {
  const content = packContent([...BOSSES, boss(7, 36, "nameless")], NAMES, STORIES, "deDE");
  assert.deepEqual(content.skipped, ["36\tnameless"]);
  assert.deepEqual(content.maps[36].map((b) => b.key), ["edwin vancleef", "goblin foreman"]);
});

test("a pack with no live boss carries no content", () => {
  const content = packContent([boss(6, 36, "retired one", { retired: true })], NAMES, STORIES, "deDE");
  assert.deepEqual(renderContent(content), []);
  assert.equal(renderLookup([], renderContent(content)).includes("SpokenPackContent"), false);
});

const hasLuajit = spawnSync("luajit", ["-v"]).status === 0;
test("the content loads as Spoken reads it: each dungeon's bosses as a list, in its order",
  { skip: !hasLuajit && "needs luajit" }, () => {
    const lua = renderLookup([], renderContent(packContent(BOSSES, NAMES, STORIES, "deDE")));
    const dir = mkdtempSync(join(tmpdir(), "bosses-content-"));
    writeFileSync(join(dir, "Sounds.lua"), lua);
    const script = `
      GetAddOnMetadata = function(_, key) return ({ ["X-SpokenBosses-Language"] = "deDE" })[key] or nil end
      assert(loadfile(${JSON.stringify(join(dir, "Sounds.lua"))}))("SpokenBossesAudio_deDE")
      local entry = SpokenPackContent[1]
      local maps = entry.data.maps
      print(entry.addon, entry.language, entry.section, maps[2805][1].key, maps[2805][2].key, maps[2805][1][1],
        maps[36][2][1], maps[36][2].deDE, maps[36][2].ids[1],
        entry.data.creatures[36]["goblin foreman"].display, entry.data.stories[36]["goblin foreman"].deDE)`;
    const run = spawnSync("luajit", ["-e", script], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.trim(), [
      "SpokenBossesAudio_deDE", "deDE", "bosses", "vexx", "tazrah", "Vexx",
      "Goblin Foreman", "Goblinvorarbeiter", "5", "800", "Er leitet die Mine.",
    ].join("\t"));
  });
