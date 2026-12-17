import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { filterArgs, parseLoudness, PLAIN, SOFT, SOFT_CEILING_LUFS, softChain } from "./encodings.mjs";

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

test("filters nothing for the plain profile and refuses one it does not know", async () => {
  assert.deepEqual(await filterArgs(PLAIN, ["-i", "x.mp3"]), []);
  await assert.rejects(filterArgs("ogg-q9", ["-i", "x.mp3"]), /unknown encoding profile/);
  assert.notEqual(SOFT, PLAIN);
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
