// A voice's post-processing, written as one settings string and run by ffmpeg before the pack's
// encoding profile. The site and every build read this module, so a clip processed on either is
// the same.
//
//   lowshelf=120:-1.5;double=-15:8:18:27;reverb=-20:60:0.35:3500
//
// Steps run in the order written, separated by ";":
//   lowshelf=<Hz>:<dB>                  shelf below <Hz>, by <dB>
//   double=<dB>:<cents>:<ms>:<ms>       two copies detuned by +-<cents>, delayed by the two <ms> with a
//                                       slow drift, <dB> under the voice
//   reverb=<dB>:<pre-delay ms>:<tail s>:<roll-off Hz>
//                                       a room <dB> under the voice that starts <pre-delay> late, dies
//                                       away (-60 dB) over <tail> and loses its top above <roll-off>
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";

export class EffectsError extends Error {}

const RATE = 44100;

const STEPS = {
  lowshelf: [
    ["freqHz", 20, 1000],
    ["gainDb", -24, 24],
  ],
  double: [
    ["levelDb", -40, 0],
    ["cents", 0, 50],
    ["delayMs", 1, 80],
    ["delay2Ms", 1, 80],
  ],
  reverb: [
    ["levelDb", -40, 0],
    ["preDelayMs", 0, 500],
    ["tailSec", 0.05, 5],
    ["rollOffHz", 500, 16000],
  ],
};

/** "" and whitespace mean no processing. */
export function parseEffects(text) {
  const steps = [];
  for (const part of String(text ?? "").split(";").map((p) => p.trim()).filter(Boolean)) {
    const match = /^([a-z]+)\s*=\s*(.+)$/.exec(part);
    if (!match) throw new EffectsError(`"${part}" is not <step>=<values>`);
    const [, kind, raw] = match;
    const spec = STEPS[kind];
    if (!spec) throw new EffectsError(`unknown step "${kind}" (known: ${Object.keys(STEPS).join(", ")})`);
    const values = raw.split(":").map((v) => v.trim());
    if (values.length !== spec.length) throw new EffectsError(`${kind} takes ${spec.length} values (${spec.map(([n]) => n).join(":")}), got ${values.length}`);
    const step = { kind };
    spec.forEach(([name, min, max], i) => {
      const n = Number(values[i]);
      if (!Number.isFinite(n) || values[i] === "") throw new EffectsError(`${kind} ${name} "${values[i]}" is not a number`);
      if (n < min || n > max) throw new EffectsError(`${kind} ${name} ${n} is outside ${min} to ${max}`);
      step[name] = n;
    });
    steps.push(step);
  }
  return steps;
}

/** The one spelling of a settings string, so two that do the same thing share an encoding. */
export function formatEffects(steps) {
  return steps.map((s) => `${s.kind}=${STEPS[s.kind].map(([name]) => String(s[name])).join(":")}`).join(";");
}

/** Short and stable: it goes into the encoding key, so a changed setting encodes its takes again. */
export function effectsId(text) {
  const canonical = formatEffects(parseEffects(text));
  return canonical ? createHash("sha256").update(canonical).digest("hex").slice(0, 8) : null;
}

const db = (x) => 10 ** (x / 20);
// The settings were chosen by ear on a room this much quieter than the formula below gives.
const ROOM_TRIM_DB = -2.5;

/**
 * afir rescales the room unless told not to, which would override the step's dB. ffmpeg 6 (the
 * droplet's) takes gtype=none, ffmpeg 7 and later irnorm=-1; both give the same room within 0.2 dB.
 */
const AFIR_RAW_V6 = "gtype=none";
const AFIR_RAW_V7 = "irnorm=-1";
const afirRawCache = new Map();

export function afirRawFor(ffmpeg = "ffmpeg") {
  if (!afirRawCache.has(ffmpeg)) {
    afirRawCache.set(
      ffmpeg,
      new Promise((resolve) =>
        execFile(ffmpeg, ["-hide_banner", "-h", "filter=afir"], (error, stdout) =>
          resolve(!error && /\birnorm\b/.test(stdout) ? AFIR_RAW_V7 : AFIR_RAW_V6),
        ),
      ),
    );
  }
  return afirRawCache.get(ffmpeg);
}
const num = (x) => Number(x.toFixed(6)).toString();
// The impulse runs past the tail so its decay reaches silence instead of stopping mid-ring.
const irSec = (s) => s.tailSec * 1.3;

/** Empty steps give a plain pass-through, so callers need no special case. */
export function effectsGraph(steps, { input = "0:a", output = "fx", afirRaw = AFIR_RAW_V6 } = {}) {
  const chains = [];
  let n = 0;
  const label = () => `v${n++}`;
  let cur = label();
  const tail = steps.filter((s) => s.kind === "reverb").reduce((t, s) => t + s.preDelayMs / 1000 + irSec(s), 0);
  // Room for the reverb to ring out after the last word, instead of being cut off with it.
  chains.push(`[${input}]aformat=channel_layouts=mono,aresample=${RATE}${tail ? `,apad=pad_dur=${num(tail)}` : ""}[${cur}]`);
  for (const s of steps) {
    const next = label();
    if (s.kind === "lowshelf") {
      chains.push(`[${cur}]lowshelf=f=${num(s.freqHz)}:g=${num(s.gainDb)}[${next}]`);
    } else if (s.kind === "double") {
      const [d0, d1, d2, c1, c2, mix] = [label(), label(), label(), label(), label(), label()];
      const copy = (from, to, cents, ms, speed, depth) =>
        // in_gain=0 keeps only the delayed copy.
        `[${from}]asetrate=${num(RATE * 2 ** (cents / 1200))},aresample=${RATE},chorus=0:1:${num(ms)}:1:${speed}:${depth}[${to}]`;
      chains.push(`[${cur}]asplit=3[${d0}][${d1}][${d2}]`);
      chains.push(copy(d1, c1, s.cents, s.delayMs, 0.17, 2));
      chains.push(copy(d2, c2, -s.cents, s.delay2Ms, 0.23, 2.5));
      // Two copies that do not line up add up about 3 dB above one, so each sits 3 dB lower.
      chains.push(`[${c1}][${c2}]amix=inputs=2:normalize=0:duration=first,lowpass=f=6000,volume=${num(db(s.levelDb - 3))}[${mix}]`);
      chains.push(`[${d0}][${mix}]amix=inputs=2:normalize=0:duration=first[${next}]`);
    } else if (s.kind === "reverb") {
      const [dry, send, ir, wet] = [label(), label(), label(), label()];
      // Seeded, so the room is the same every run. Scaled to unit energy (power a^2/3, the lowpass
      // keeps about rollOff/(rate/2), the decay integrates to tail/13.8) so the dB holds at any length.
      const a = Math.sqrt((3 * 13.8155) / (2 * s.rollOffHz * s.tailSec)) * db(ROOM_TRIM_DB);
      const k = 6.9078 / s.tailSec;
      chains.push(`[${cur}]asplit=2[${dry}][${send}]`);
      chains.push(
        `anoisesrc=d=${num(irSec(s))}:c=white:r=${RATE}:a=1:seed=7:n=64,` +
          `lowpass=f=${num(s.rollOffHz)},volume='${num(a)}*exp(-${num(k)}*t)':eval=frame,` +
          `afade=t=in:d=0.01${s.preDelayMs ? `,adelay=${num(s.preDelayMs)}` : ""}[${ir}]`,
      );
      chains.push(`[${send}][${ir}]afir=dry=1:wet=1:${afirRaw},volume=${num(db(s.levelDb))}[${wet}]`);
      chains.push(`[${dry}][${wet}]amix=inputs=2:normalize=0:duration=first[${next}]`);
    }
    cur = next;
  }
  chains.push(`[${cur}]anull[${output}]`);
  return chains.join(";");
}
