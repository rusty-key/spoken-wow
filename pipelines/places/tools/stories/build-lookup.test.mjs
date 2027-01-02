import test from "node:test";
import assert from "node:assert/strict";

import { checkClips, renderLookup } from "./build-lookup.mjs";

const clip = (over = {}) => ({ story: "wolf", key: "aaaaaaaa", teller: "orc-male", file: "wolf/aaaaaaaa-orc-male", durationSec: 12.24, wordTimes: null, ...over });

test("a clip is listed by story, line and teller, with its path as WoW writes one", () => {
  const lua = renderLookup([
    clip({ teller: "troll-male", file: "wolf/aaaaaaaa-troll-male", wordTimes: [0, 0.2] }),
    clip(),
    clip({ story: "mankriks-wife", key: "bbbbbbbb", file: "mankriks-wife/bbbbbbbb-orc-male" }),
  ]);
  const order = ['["mankriks-wife"] = {', '["wolf"] = {', '["aaaaaaaa"] = {', '["orc-male"] = { file = "wolf\\\\aaaaaaaa-orc-male", len = 12.24 }',
    '["troll-male"] = { file = "wolf\\\\aaaaaaaa-troll-male", len = 12.24, times = "'].map((text) => lua.indexOf(text));
  assert.ok(order.every((at) => at >= 0), lua);
  assert.deepEqual(order, order.toSorted((a, b) => a - b));
  assert.equal(lua.split('["wolf"] = {').length, 2);
  assert.match(lua, /SpokenStoriesAudioPacks\[ADDON_NAME\] = \{\n(\t--.*\n)?\tversion = 1,/);
});

test("a pack is refused when its lookup and its clips disagree", () => {
  checkClips([clip()], ["wolf/aaaaaaaa-orc-male"], "enUS");
  assert.throws(() => checkClips([], [], "enUS"), /no live story takes/);
  assert.throws(() => checkClips([clip()], [], "enUS"), /wolf\/aaaaaaaa-orc-male\.ogg is not on disk/);
  assert.throws(() => checkClips([clip()], ["wolf/aaaaaaaa-orc-male", "wolf/old"], "enUS"), /wolf\/old\.ogg is on disk, but no live take names it/);
  assert.throws(() => checkClips([clip({ durationSec: 0 })], ["wolf/aaaaaaaa-orc-male"], "enUS"), /has no length/);
});
