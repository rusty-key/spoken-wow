/**
 * Whether an uploaded or edited story can be saved, with every problem at once. Browser-safe: the
 * editor and the API give the same answers. The zones are passed in because their list is the
 * server's.
 */
import { objectOf } from "@/lib/api-body";
import { VOICE_MARKER } from "@/lib/generation/narration";
import { bare } from "@/lib/generation/word-times";
import { hasNul } from "@/lib/text-api/types";

import { isLineKey } from "./naming";
import {
  LENGTHS,
  LINE_KINDS,
  linePath,
  STORY_KINDS,
  TELLERS,
  type LineKind,
  type Problem,
  type StoryDraft,
  type StoryLine,
} from "./types";

/** What the game sends in one chat message. */
export const MAX_LINE_BYTES = 255;

/** Directions are paid for by the character, once per teller. */
const MAX_VOICE_TEXT = 1000;

const HEAD_FIELDS = ["id", "title", "teaser", "teller", "kind", "length", "places", "races", "sources", "parts"];

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Half a surrogate pair or a NUL is legal JSON that a jsonb column refuses. */
const storable = (text: string) => !hasNul(text) && text.isWellFormed();

const UNSTORABLE = "holds a character that cannot be stored";

type Fields = Record<string, unknown>;

function isObject(value: unknown): value is Fields {
  return objectOf(value) !== null;
}

function characterProblem(text: string): string | null {
  if (/[\p{Cc}\u2028\u2029]/u.test(text)) return "a line cannot hold a line break or control character";
  if (!storable(text)) return UNSTORABLE;
  if (text.includes("|")) return "| is the game's escape character";
  return null;
}

function unvoiceable(text: string): string | null {
  if (/[<>$]/.test(text)) return "<, > and $ would show in chat as written and cannot be voiced";
  if (VOICE_MARKER.test(text)) return "a voice marker would show in chat as written";
  return null;
}

/** Captions are timed by counting words between spaces, so the spaces have to match as well. */
const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).map(bare).join(" ");

/** Why a voice cannot be sent `text` for a line that shows `words`. */
function voiceTextProblem(text: string, words: string): string | null {
  if (text.length > MAX_VOICE_TEXT) return `the voice text is ${text.length} characters, and ${MAX_VOICE_TEXT} is the most`;
  const wrong = characterProblem(text) ?? unvoiceable(text);
  if (wrong) return wrong;
  const said = text.replace(/\[[^[\]]*[\p{L}\p{N}][^[\]]*\]/gu, " ");
  if (/[[\]]/.test(said)) return "a direction goes between [ and ], as in [sighs]";
  if (wordsIn(said) !== wordsIn(words)) {
    return "must say the line's own words, spaced alike: only directions in [ ], capitals and punctuation may differ";
  }
  return null;
}

/** Why a line cannot be sent to chat, or said by a voice. */
function lineProblem(kind: LineKind, text: string): string | null {
  if (!text) return "the line is empty";
  const bytes = byteLength(text);
  if (bytes > MAX_LINE_BYTES) return `the line is ${bytes} bytes, and chat takes ${MAX_LINE_BYTES}`;
  const wrong = characterProblem(text);
  if (wrong) return wrong;
  if (!/[^\p{Cf}\s]/u.test(text)) return "the line shows nothing";
  if (kind === "emote") return null;
  if (!/[\p{L}\p{N}]/u.test(text)) return "a voice has no word to say; make a silent beat an emote";
  if (/[[\]]/.test(text)) return "[ ] would show in chat as written: put directions in the voice text";
  return unvoiceable(text);
}

export function validateStory(
  input: unknown,
  storyId: string,
  zones: ReadonlyMap<string, number>,
): { ok: true; draft: StoryDraft } | { ok: false; problems: Problem[] } {
  if (!isObject(input)) return { ok: false, problems: [{ path: "", message: "a story is a JSON object" }] };

  const problems: Problem[] = [];
  const problem = (path: string, message: string) => void problems.push({ path, message });

  const onlyFields = (value: Fields, known: readonly string[], under: string) => {
    for (const name of Object.keys(value)) {
      if (!known.includes(name)) problem(under + name, `unknown field; this takes ${known.join(", ")}`);
    }
  };
  const text = (value: unknown, path: string): string => {
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (!trimmed) problem(path, "needs some text");
    else if (!storable(trimmed)) problem(path, UNSTORABLE);
    return trimmed;
  };
  const choice = <T extends string>(value: unknown, choices: readonly T[], path: string): T => {
    const found = choices.find((each) => each === value);
    if (!found) problem(path, `must be one of ${choices.join(", ")}`);
    return found ?? choices[0];
  };
  const list = (value: unknown, path: string): unknown[] => {
    if (Array.isArray(value)) return value;
    problem(path, "must be a list");
    return [];
  };

  onlyFields(input, HEAD_FIELDS, "");
  if (input.id !== undefined && input.id !== storyId) problem("id", `must be ${storyId}, as in the address`);

  const head = {
    title: text(input.title, "title"),
    teaser: text(input.teaser, "teaser"),
    teller: choice(input.teller, TELLERS, "teller"),
    kind: choice(input.kind, STORY_KINDS, "kind"),
    length: choice(input.length, LENGTHS, "length"),
  };

  const zoneIds = new Set(zones.values());
  const places = list(input.places, "places").map((place, i) => {
    const id = typeof place === "string" ? zones.get(place) : zoneIds.has(place as number) ? (place as number) : undefined;
    if (id === undefined) problem(`places[${i}]`, `no zone ${JSON.stringify(place)}: give its English name or map id`);
    return id ?? 0;
  });

  const races = list(input.races, "races").map((race, i) => {
    if (typeof race === "string" && /^[a-z]+$/.test(race)) return race;
    problem(`races[${i}]`, "must be a lowercase word");
    return "";
  });

  const sources = list(input.sources, "sources").map((source, i) => {
    const path = `sources[${i}]`;
    if (!isObject(source)) {
      problem(path, "must be {title, url}");
      return { title: "", url: "" };
    }
    onlyFields(source, ["title", "url"], `${path}.`);
    const title = text(source.title, `${path}.title`);
    const url = typeof source.url === "string" && URL.canParse(source.url) ? source.url : "";
    if (!url.startsWith("https://")) problem(`${path}.url`, "must be an https address");
    else if (!storable(url)) problem(`${path}.url`, UNSTORABLE);
    return { title, url };
  });

  let voiced = 0;
  let shaped = true;
  const parts = list(input.parts, "parts").map((part, p) => {
    if (!isObject(part)) {
      problem(`parts[${p}]`, "must be {title, lines}");
      shaped = false;
      return { title: "", lines: [] };
    }
    onlyFields(part, ["title", "lines"], `parts[${p}].`);
    const title = text(part.title, `parts[${p}].title`);
    const given = list(part.lines, `parts[${p}].lines`);
    if (Array.isArray(part.lines) && given.length === 0) problem(`parts[${p}].lines`, "a part needs a line");

    const lines = given.map((line, l): StoryLine<string | null> => {
      const path = linePath(p, l);
      const kinds = isObject(line) ? LINE_KINDS.filter((kind) => kind in line) : [];
      if (!isObject(line) || kinds.length !== 1) {
        problem(path, "needs exactly one of say, yell and emote");
        shaped = false;
        return { id: null, emote: "" };
      }
      onlyFields(line, ["id", ...LINE_KINDS, "voiceText"], `${path}.`);
      const [kind] = kinds;
      if (kind !== "emote") voiced += 1;
      const id = line.id ?? null;
      if (id !== null && !isLineKey(id)) problem(`${path}.id`, "is not a line id this site gave out");
      const words = typeof line[kind] === "string" ? line[kind].trim() : "";
      const wrong = lineProblem(kind, words);
      if (wrong) problem(path, wrong);

      const given = line.voiceText ?? "";
      const voiceText = typeof given === "string" ? given.trim() : "";
      if (typeof given !== "string") problem(`${path}.voiceText`, "must be text");
      else if (voiceText && kind === "emote") problem(`${path}.voiceText`, "an emote is never voiced");
      // A line that is wrong itself is named once: its voice text cannot match it yet.
      else if (voiceText && !wrong) {
        const unsaid = voiceTextProblem(voiceText, words);
        if (unsaid) problem(`${path}.voiceText`, unsaid);
      }
      const directed = voiceText !== "" && voiceText !== words;
      return { id: id as string | null, [kind]: words, ...(directed && { voiceText }) } as StoryLine<string | null>;
    });
    return { title, lines };
  });
  // Only once the lines could be read: a misshapen one may be the one that speaks.
  if (Array.isArray(input.parts) && shaped && voiced === 0) problem("parts", "a story needs a line that is said or yelled");

  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, draft: { ...head, places: [...new Set(places)], races, sources, parts } };
}
