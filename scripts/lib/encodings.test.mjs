import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { cacheSuffix, filterArgs, LEVEL, LEVEL_LUFS, LEVEL_MAX_LIFT_DB, levelChain, parseLoudness, PLAIN, SOFT, SOFT_CEILING_LUFS, softChain } from "./encodings.mjs";

test("reads the integrated loudness from ebur128's summary, not its running lines", () => {
  const stderr = [
    "[Parsed_ebur128_0 @ 0x1] t: 0.4  TARGET:-23 LUFS    M: -20.1 S:-120.7     I: -20.1 LUFS       LRA:   0.0 LU",
    "[Parsed_ebur128_0 @ 0x1] Summary:",
    "  Integrated loudness:",
    "    I:         -16.9 LUFS",
    "    Threshold: -27.0 LUFS",
  ].join("\n");
  assert.equal(parseLoudness(stderr), -16.9);
  assert.equal(parseLoudness("no summary"), null);
});

test("turns a take louder than the ceiling down to it, and a quieter one not up", () => {
  assert.match(softChain(SOFT_CEILING_LUFS + 3), /volume=-3\.00dB/);
  assert.match(softChain(-25), /volume=0\.00dB/);
  assert.match(softChain(null), /volume=0\.00dB/);
});

test("levels a loud take down and a quiet one up, within limits, and silence not at all", () => {
  assert.match(levelChain(LEVEL_LUFS + 6), /volume=-6\.00dB/);
  assert.match(levelChain(LEVEL_LUFS - 9), /volume=9\.00dB/);
  assert.match(levelChain(LEVEL_LUFS - 40), new RegExp(`volume=${LEVEL_MAX_LIFT_DB}\\.00dB`));
  // What ebur128 reports for a clip it found nothing to measure in.
  assert.match(levelChain(-70), /volume=0\.00dB/);
  assert.match(levelChain(null), /volume=0\.00dB/);
});

test("filters nothing for the plain profile and refuses one it does not know", async () => {
  assert.deepEqual(await filterArgs(PLAIN, ["-i", "x.mp3"]), []);
  await assert.rejects(filterArgs("ogg-q9", ["-i", "x.mp3"]), /unknown encoding profile/);
  assert.notEqual(SOFT, PLAIN);
});

test("names a clip with voice effects apart in a build's cache, and a clip without them as before", () => {
  assert.equal(cacheSuffix(PLAIN), "");
  assert.match(cacheSuffix(`${PLAIN}+lowshelf=120:-1.5`), /^-[0-9a-f]{8}$/);
  assert.notEqual(cacheSuffix(`${PLAIN}+lowshelf=120:-1.5`), cacheSuffix(`${PLAIN}+lowshelf=120:-2`));
});

const ffmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

test("brings a loud stereo master to the ceiling once it is mono, as it ships", { skip: !ffmpeg && "needs ffmpeg" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "encodings-"));
  const master = join(dir, "stereo.mp3");
  execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "aevalsrc=0.5*sin(2*PI*1000*t)|0.5*sin(2*PI*1000*t):d=3:s=44100", master]);
  const [, chain] = await filterArgs(SOFT, ["-i", master]);
  const shipped = join(dir, "shipped.wav");
  execFileSync("ffmpeg", ["-loglevel", "error", "-i", master, "-af", chain, "-ac", "1", shipped]);
  const { stderr } = spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-nostats", "-i", shipped, "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" });
  assert.ok(Math.abs(parseLoudness(stderr) - SOFT_CEILING_LUFS) < 0.5, `shipped at ${parseLoudness(stderr)} LUFS`);
});

test("ships a hot voice and a quiet one at one loudness, under full scale", { skip: !ffmpeg && "needs ffmpeg" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "encodings-"));
  const shippedAt = async (name, amplitude) => {
    const master = join(dir, `${name}.mp3`);
    execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", `aevalsrc=${amplitude}*sin(2*PI*1000*t):d=3:s=44100`, master]);
    const shipped = join(dir, `${name}.wav`);
    execFileSync("ffmpeg", ["-loglevel", "error", "-i", master, ...(await filterArgs(LEVEL, ["-i", master])), "-ac", "1", shipped]);
    const { stderr } = spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-nostats", "-i", shipped, "-af", "ebur128=peak=true", "-f", "null", "-"], { encoding: "utf8" });
    return { loudness: parseLoudness(stderr), peak: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(stderr)[1]) };
  };
  for (const [name, amplitude] of [["hot", 0.89], ["quiet", 0.06]]) {
    const { loudness, peak } = await shippedAt(name, amplitude);
    assert.ok(Math.abs(loudness - LEVEL_LUFS) < 0.5, `${name} shipped at ${loudness} LUFS`);
    assert.ok(peak < -2, `${name} peaks at ${peak} dBFS`);
  }
});

test("applies a voice's effects before the profile levels it, and lets the reverb ring out", { skip: !ffmpeg && "needs ffmpeg" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "encodings-"));
  const master = join(dir, "hot.mp3");
  execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "aevalsrc=0.95*sin(2*PI*300*t):d=2:s=44100", master]);
  const effects = "double=-10:20:4:7;reverb=-15:40:1:4500";
  const ship = async (key) => {
    const shipped = join(dir, `${key.replace(/\W/g, "-")}.wav`);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", master, ...(await filterArgs(key, ["-i", master])), "-ac", "1", shipped]);
    const { stderr } = spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-nostats", "-i", shipped, "-af", "ebur128=peak=true", "-f", "null", "-"], { encoding: "utf8" });
    const seconds = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", shipped], { encoding: "utf8" }));
    return { loudness: parseLoudness(stderr), peak: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(stderr)[1]), seconds };
  };
  const plain = await ship(`${PLAIN}+${effects}`);
  assert.ok(plain.seconds > 3, `the reverb was cut off at ${plain.seconds} s`);
  assert.ok(plain.peak < -2, `peaks at ${plain.peak} dBFS`);
  const level = await ship(`${LEVEL}+${effects}`);
  assert.ok(Math.abs(level.loudness - LEVEL_LUFS) < 1, `shipped at ${level.loudness} LUFS`);
  await assert.rejects(filterArgs(`${PLAIN}+echo=1`, ["-i", master]), /unknown step "echo"/);
});
