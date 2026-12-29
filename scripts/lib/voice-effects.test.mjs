import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { test } from "node:test";

import { afirRawFor, effectsGraph, EffectsError, effectsId, formatEffects, parseEffects } from "./voice-effects.mjs";

const CHAIN = "lowshelf=120:-1.5;double=-15:8:18:27;reverb=-20:60:0.35:3500";

test("reads every step with its values, in the order written", () => {
  assert.deepEqual(parseEffects(CHAIN), [
    { kind: "lowshelf", freqHz: 120, gainDb: -1.5 },
    { kind: "double", levelDb: -15, cents: 8, delayMs: 18, delay2Ms: 27 },
    { kind: "reverb", levelDb: -20, preDelayMs: 60, tailSec: 0.35, rollOffHz: 3500 },
  ]);
  assert.deepEqual(parseEffects(""), []);
  assert.deepEqual(parseEffects("  ;  "), []);
});

test("writes one spelling for strings that do the same thing", () => {
  assert.equal(formatEffects(parseEffects(" lowshelf = 120 : -1.50 ; reverb=-20:60:0.350:3500 ")), "lowshelf=120:-1.5;reverb=-20:60:0.35:3500");
  assert.equal(effectsId("lowshelf=120:-1.50"), effectsId(" lowshelf = 120 : -1.5 "));
  assert.notEqual(effectsId("lowshelf=120:-1.5"), effectsId("lowshelf=120:-2"));
  // The order is part of the sound: a doubled voice in a room is not a room that is doubled.
  assert.notEqual(effectsId("double=-15:8:18:27;reverb=-20:60:0.35:3500"), effectsId("reverb=-20:60:0.35:3500;double=-15:8:18:27"));
  assert.equal(effectsId(""), null);
});

test("refuses a step it does not know, a missing value, a non-number and a value out of range, naming it", () => {
  assert.throws(() => parseEffects("echo=-10:200"), (e) => e instanceof EffectsError && /unknown step "echo"/.test(e.message));
  assert.throws(() => parseEffects("reverb=-20:60:0.35"), /reverb takes 4 values/);
  assert.throws(() => parseEffects("lowshelf=low:-1.5"), /freqHz "low" is not a number/);
  assert.throws(() => parseEffects("lowshelf=120:"), /gainDb "" is not a number/);
  assert.throws(() => parseEffects("double=-15:8:18:200"), /delay2Ms 200 is outside 1 to 80/);
  assert.throws(() => parseEffects("reverb"), /is not <step>=<values>/);
});

test("passes audio through untouched when there is nothing to do", () => {
  assert.equal(effectsGraph([]), "[0:a]aformat=channel_layouts=mono,aresample=44100[v0];[v0]anull[fx]");
});

test("tells afir not to rescale the room in the spelling each ffmpeg understands", () => {
  const steps = parseEffects("reverb=-20:60:0.35:3500");
  assert.match(effectsGraph(steps), /afir=dry=1:wet=1:gtype=none,/);
  assert.match(effectsGraph(steps, { afirRaw: "irnorm=-1" }), /afir=dry=1:wet=1:irnorm=-1,/);
});

const ffmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** The RMS level ffmpeg's astats reports for a graph fed one second of pink noise and then silence. */
async function levels(graph) {
  const input = "anoisesrc=d=1:c=pink:r=44100:a=0.3:seed=3,apad=pad_dur=1";
  const run = (trim) =>
    spawnSync("ffmpeg", ["-hide_banner", "-nostdin", "-f", "lavfi", "-i", input, "-filter_complex", `${graph};[fx]${trim},astats=reset=0`, "-f", "null", "-"], { encoding: "utf8" });
  const rms = (trim) => {
    const { stderr, status } = run(trim);
    assert.equal(status, 0, stderr.slice(-400));
    return Number([...stderr.matchAll(/RMS level dB: (-?[\d.]+|-inf)/g)].at(-1)[1]);
  };
  return { during: rms("atrim=0.1:0.9"), after: rms("atrim=1.15:1.3") };
}

test("rings a room on after the voice stops, quieter than the voice, and nothing without one", { skip: !ffmpeg && "needs ffmpeg" }, async () => {
  const afirRaw = await afirRawFor();
  const dry = await levels(effectsGraph([], { afirRaw }));
  const room = await levels(effectsGraph(parseEffects("reverb=-20:60:0.35:3500"), { afirRaw }));
  assert.ok(!Number.isFinite(dry.after) || dry.after < -90, `dry after the noise: ${dry.after} dB`);
  assert.ok(room.after > -70 && room.after < room.during - 10, `room after the noise: ${room.after} dB, during: ${room.during} dB`);
  assert.ok(Math.abs(room.during - dry.during) < 1.5, `the room should barely change the level while the voice speaks: ${room.during} against ${dry.during} dB`);
});

test("adds two quiet copies when doubling, raising the level only a little", { skip: !ffmpeg && "needs ffmpeg" }, async () => {
  const dry = await levels(effectsGraph([]));
  const doubled = await levels(effectsGraph(parseEffects("double=-15:8:18:27")));
  const lift = doubled.during - dry.during;
  assert.ok(lift > 0 && lift < 1, `copies 15 dB under should add well under 1 dB, added ${lift.toFixed(2)} dB`);
});
