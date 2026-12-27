// The Oggs a team's packs ship, by encoding profile (team."packProfile"; none means PLAIN). The
// site and every build encode from these recipes, so one team's pack never mixes clips made two ways.
// Encodings are recorded per profile, so switching a team's re-encodes its live takes, and its
// players download every clip again once.
import { spawn } from "node:child_process";
import { open } from "node:fs/promises";

import { afirRawFor, effectsGraph, effectsId, parseEffects } from "./voice-effects.mjs";

export const PLAIN = "ogg-q0-44k";

/**
 * PLAIN after three steps: a gentle cut where eleven_v4 is brighter than eleven_v3 on the same line
 * and voice (median +3.6 dB at 6-7 kHz), a loudness ceiling that turns a loud take down and never
 * a quiet one up, and a limiter low enough that oggenc's overshoot stays under full scale.
 */
export const SOFT = "ogg-q0-44k-soft";

/**
 * PLAIN with every take brought to one loudness, and the same limiter. Voices come back from the
 * providers up to 15 dB apart, so without it players reach for the volume between two NPCs.
 */
export const LEVEL = "ogg-q0-44k-level";

export const PROFILES = [PLAIN, SOFT, LEVEL];

// Mono first, in the chain as in its measure: ffmpeg's -ac 1 after it downmixes at another level.
const MONO = "aformat=channel_layouts=mono";
export const SOFT_EQ = "equalizer=f=6500:t=q:w=1.0:g=-3.5";
// What the soft profile measures through, so its gain fits the clip that ships.
const SOFT_BEFORE = `${MONO},${SOFT_EQ}`;
export const SOFT_CEILING_LUFS = -18;
// -3 dBFS. At -2 dBFS, 2 of the 300 newest enUS takes still decoded past full scale.
const LIMITER = "alimiter=limit=0.708:level=0:attack=1:release=50";

/** SOFT's ceiling, so a hot voice is as loud in either profile. */
export const LEVEL_LUFS = SOFT_CEILING_LUFS;
/** The quietest of 586 deDE takes needed 11.3 dB. A clip that needs more is a breath or noise, not a voice, so its lift stops here. */
export const LEVEL_MAX_LIFT_DB = 12;
/** ebur128's floor, which it also reports for a clip too short or too quiet to measure. */
const UNMEASURED_LUFS = -70;

export function isProfile(profile) {
  return PROFILES.includes(profile);
}

/**
 * SQL for what the "take" row `take` is encoded as, which its encoding is recorded under: `profile`
 * (SQL for its team's), then "+" and its voice's effects when it has any. The effects are spelled
 * out, so an encoder needs nothing else, and a changed setting encodes its takes again. The most
 * specific "voice_effect" key wins: a slot, then its race and gender, then its race.
 *
 * An imported clip has none: it ships as its team made it. Nor has a take that a narrator shares
 * with the voice: both are in one file, and the narrator would sound like a ghost too.
 */
export function encodingKeySql(profile, take) {
  return `(${profile} || coalesce('+' || (
    select fx."effects" from "voice_effect" fx
     where fx."teamId" = ${take}."teamId" and fx."lang" = ${take}."lang" and fx."effects" <> ''
       and ${take}."origin" <> 'imported' and ${take}."narratorVoice" is null
       and (${take}."voice" = fx."key" or starts_with(${take}."voice", fx."key" || '-'))
     order by length(fx."key") desc limit 1), ''))`;
}

function splitKey(key) {
  const at = key.indexOf("+");
  return at < 0 ? { profile: key, effects: "" } : { profile: key.slice(0, at), effects: key.slice(at + 1) };
}

/** What a build cache adds to a master's hash: "" without effects, so their clips keep their names. */
export function cacheSuffix(key) {
  const id = effectsId(splitKey(key).effects);
  return id ? `-${id}` : "";
}

/** The integrated loudness ffmpeg's ebur128 summary reports, null when it reports none. */
export function parseLoudness(stderr) {
  const found = [...stderr.matchAll(/\bI:\s+(-?\d+(?:\.\d+)?) LUFS/g)];
  return found.length ? Number(found[found.length - 1][1]) : null;
}

/** The soft chain for a take measured at `loudness` LUFS after its EQ. */
export function softChain(loudness) {
  const gain = loudness === null ? 0 : Math.min(0, SOFT_CEILING_LUFS - loudness);
  return gainChain(SOFT_BEFORE, gain);
}

export function levelChain(loudness) {
  const measured = loudness !== null && loudness > UNMEASURED_LUFS;
  const gain = measured ? Math.min(LEVEL_MAX_LIFT_DB, LEVEL_LUFS - loudness) : 0;
  return gainChain(MONO, gain);
}

function gainChain(before, gain) {
  return `${before},volume=${gain.toFixed(2)}dB,${LIMITER}`;
}

function measure(ffmpeg, input, filter) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ["-nostdin", "-hide_banner", "-nostats", ...input, ...filter, "-f", "null", "-"], {
      stdio: ["ignore", "ignore", "pipe"],
      timeout: 60_000,
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code, signal) =>
      code === 0 ? resolve(parseLoudness(stderr)) : reject(new Error(`${ffmpeg} exited ${code ?? signal}: ${stderr.slice(-300)}`)),
    );
  });
}

/**
 * The format to force on ffmpeg for a master, which has no extension to go by: an imported pack's
 * clip is kept as the Ogg it came as, and every other master is an mp3.
 */
export async function inputFormat(file) {
  const handle = await open(file, "r");
  try {
    const head = Buffer.alloc(4);
    await handle.read(head, 0, 4, 0);
    return head.toString("latin1") === "OggS" ? "ogg" : "mp3";
  } finally {
    await handle.close();
  }
}

/**
 * ffmpeg's filter arguments for `key` (encodingKeySql), for a decode of `input` (ffmpeg's arguments
 * up to the output's). Measured on the whole take, so the pieces cut from it share one gain, and
 * after its effects, so what ships is as loud as the profile says.
 */
export async function filterArgs(key, input, ffmpeg = "ffmpeg") {
  const { profile, effects } = splitKey(key);
  if (!isProfile(profile)) throw new Error(`unknown encoding profile ${profile}`);
  const steps = parseEffects(effects);
  const graph = steps.length ? effectsGraph(steps, { afirRaw: await afirRawFor(ffmpeg) }) : null;
  const through = (chain) => (graph ? ["-filter_complex", `${graph};[fx]${chain}[out]`, "-map", "[out]"] : ["-af", chain]);
  // The effects add to the voice, and a hot take would clip.
  if (profile === PLAIN) return graph ? through(LIMITER) : [];
  const [before, chain] = profile === SOFT ? [SOFT_BEFORE, softChain] : [MONO, levelChain];
  return through(chain(await measure(ffmpeg, input, through(`${before},ebur128`))));
}
