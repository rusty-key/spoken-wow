// The Oggs a team's packs ship, by encoding profile (team."packProfile"; none means PLAIN). The
// site and every build encode from these recipes, so one team's pack never mixes clips made two ways.
// Encodings are recorded per profile, so switching a team's re-encodes its live takes, and its
// players download every clip again once.
import { spawn } from "node:child_process";
import { open } from "node:fs/promises";

export const PLAIN = "ogg-q0-44k";

/**
 * PLAIN after three steps: a gentle cut where eleven_v4 is brighter than eleven_v3 on the same line
 * and voice (median +3.6 dB at 6-7 kHz), a loudness ceiling that turns a loud take down and never
 * a quiet one up, and a limiter low enough that oggenc's overshoot stays under full scale.
 */
export const SOFT = "ogg-q0-44k-soft";

export const PROFILES = [PLAIN, SOFT];

// Mono first, in the chain as in its measure: ffmpeg's -ac 1 after it downmixes at another level.
const MONO = "aformat=channel_layouts=mono";
export const SOFT_EQ = "equalizer=f=6500:t=q:w=1.0:g=-3.5";
export const SOFT_CEILING_LUFS = -18;
// -3 dBFS. At -2 dBFS, 2 of the 300 newest enUS takes still decoded past full scale.
const SOFT_LIMITER = "alimiter=limit=0.708:level=0:attack=1:release=50";

export function isProfile(profile) {
  return PROFILES.includes(profile);
}

/** The integrated loudness ffmpeg's ebur128 summary reports, null when it reports none. */
export function parseLoudness(stderr) {
  const found = [...stderr.matchAll(/\bI:\s+(-?\d+(?:\.\d+)?) LUFS/g)];
  return found.length ? Number(found[found.length - 1][1]) : null;
}

/** The soft chain for a take measured at `loudness` LUFS after its EQ. */
export function softChain(loudness) {
  const gain = loudness === null ? 0 : Math.min(0, SOFT_CEILING_LUFS - loudness);
  return `${MONO},${SOFT_EQ},volume=${gain.toFixed(2)}dB,${SOFT_LIMITER}`;
}

function measure(ffmpeg, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ["-nostdin", "-hide_banner", "-nostats", ...input, "-af", `${MONO},${SOFT_EQ},ebur128`, "-f", "null", "-"], {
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
 * ffmpeg's filter arguments for `profile`, for a decode of `input` (ffmpeg's arguments up to the
 * output's). Measured on the whole take, so the pieces cut from it share one gain.
 */
export async function filterArgs(profile, input, ffmpeg = "ffmpeg") {
  if (profile === PLAIN) return [];
  if (profile === SOFT) return ["-af", softChain(await measure(ffmpeg, input))];
  throw new Error(`unknown encoding profile ${profile}`);
}
