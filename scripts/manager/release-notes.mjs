import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { clipStems } from "./manifest.mjs";

export const NOTES_MAX = 5000;

const AUDIO = /\.(mp3|ogg)$/i;
const SOUND_LOOKUP = "Data/Sounds.lua";
const TEXT_TABLES = ["generated/line_text_table.lua", "generated/text_table.lua"];
const NAME_TABLES = {
  "title_table.lua": "quest title",
  "npc_name_lookups.lua": "NPC name",
  "object_name_lookups.lua": "object name",
  "item_name_lookups.lua": "item name",
};
const LUA_STRING = String.raw`"(?:\\.|[^"\\])*"`;
const FLAT_ROW = new RegExp(String.raw`^\s*\[(${LUA_STRING}|\d+)\]\s*=\s*(${LUA_STRING}),?\s*$`, "gm");
const SOUND_ROW = new RegExp(String.raw`^\s*\[(?:${LUA_STRING}|\d+)\]\s*=\s*\{\s*file = (${LUA_STRING})([^\n]*)$`, "gm");
const SOUND_TEXT = new RegExp(String.raw`, text = (${LUA_STRING})`);

function unquote(literal) {
  if (!literal.startsWith('"')) return literal;
  return literal.slice(1, -1).replace(/\\(\d{3}|.)/g, (_, escape) => {
    if (escape === "n" || escape === "r" || escape === "t") return " ";
    return escape.length === 3 ? String.fromCharCode(Number(escape)) : escape;
  });
}

function flatRows(lua) {
  return Array.from(lua.matchAll(FLAT_ROW), ([, key, value]) => [unquote(key), unquote(value)]);
}

function audioRows(lua) {
  return Array.from(lua.matchAll(SOUND_ROW), ([, file, fields]) => {
    const text = SOUND_TEXT.exec(fields)?.[1];
    return [unquote(file).replaceAll("\\", "/"), text ? unquote(text) : ""];
  });
}

function audioByStem(files) {
  const stemOf = clipStems(files);
  const clips = new Map();
  for (const { path, sha256 } of files) {
    if (!AUDIO.test(path)) continue;
    const stem = stemOf(path);
    if (!clips.has(stem)) clips.set(stem, new Map());
    clips.get(stem).set(path, sha256);
  }
  return clips;
}

function changedRows(before, after) {
  return Array.from(new Set([...before.keys(), ...after.keys()])).flatMap((key) => {
    const old = before.get(key), value = after.get(key);
    return old === value ? [] : [{ key, value: value ?? old, action: !after.has(key) ? "Removed" : before.has(key) ? "Updated" : "Added" }];
  });
}

function describe(kind, key, text) {
  const chars = Array.from((text ?? "").replace(/[\s\x00-\x1f]+/g, " ").trim());
  const excerpt = chars.slice(0, 100).join("") + (chars.length > 100 ? "…" : "");
  const quest = /^(?:[mf]-)?(\d+)-(accept|progress|complete)(.*)$/.exec(key);
  const label = quest ? `Quest ${quest[1]}, ${quest[2]}${quest[3]}` : key;
  return `- ${kind} · ${label}${excerpt ? ` «${excerpt}»` : ""}`;
}

async function readPackChanges({ folder, before, files, requirementsChanged }, { store, distDir, items, other }) {
  const old = new Map(before.map((f) => [f.path, f.sha256]));
  const next = new Map(files.map((f) => [f.path, f.sha256]));
  const paths = new Set([...old.keys(), ...next.keys()].filter((path) => old.get(path) !== next.get(path)));
  const readOld = async (path) => {
    if (!old.has(path)) return "";
    const file = await store.get(`blobs/${old.get(path)}`);
    if (!file) throw new Error(`Missing published data for ${folder}/${path}`);
    return file.body.toString("utf8");
  };
  const readNew = (path) => next.has(path) ? readFile(join(distDir, folder, path), "utf8") : "";
  const loadRows = async (paths, parser, read) => new Map(
    (await Promise.all(paths.map(async (path) => parser(await read(path))))).flat(),
  );
  const lookup = old.has(SOUND_LOOKUP) || next.has(SOUND_LOOKUP) ? [SOUND_LOOKUP] : TEXT_TABLES;
  const parser = lookup[0] === SOUND_LOOKUP ? audioRows : flatRows;
  const priorAudio = audioByStem(before), nextAudio = audioByStem(files);
  const lookupChanged = lookup.some((path) => paths.has(path));
  const audioChanged = [...paths].some((path) => AUDIO.test(path));
  const [priorText, nextText] = lookupChanged || audioChanged
    ? await Promise.all([loadRows(lookup, parser, readOld), loadRows(lookup, parser, readNew)])
    : [new Map(), new Map()];

  const audioKeys = new Set();
  for (const stem of new Set([...priorAudio.keys(), ...nextAudio.keys()])) {
    const prior = priorAudio.get(stem), current = nextAudio.get(stem);
    if (prior && current && prior.size === current.size && [...current].every(([path, sha]) => prior.get(path) === sha)) continue;
    const key = stem.startsWith("Sounds/") ? stem.slice("Sounds/".length) : basename(stem);
    audioKeys.add(key);
    const kind = !prior ? "Added voice" : current ? "Updated voice" : "Removed voice";
    const text = (current ? nextText : priorText).get(key);
    items.set(`audio:${kind}:${stem}`, { kind, detail: describe(kind, key, text) });
  }
  if (lookupChanged) {
    const rows = changedRows(priorText, nextText);
    for (const { key, value, action } of rows) {
      if (audioKeys.has(key)) continue;
      const kind = lookup[0] === SOUND_LOOKUP && !value ? `${action} lookup` : `${action} text`;
      items.set(`text:${kind}:${key}:${value}`, { kind, detail: describe(kind, key, value) });
    }
    if (rows.length === 0 && audioKeys.size === 0) other.add("Playback data");
    lookup.forEach((path) => paths.delete(path));
  }

  for (const path of paths) {
    if (AUDIO.test(path)) continue;
    const label = path.startsWith("generated/") ? NAME_TABLES[basename(path)] : null;
    if (label) {
      const [prior, current] = await Promise.all([readOld(path), readNew(path)]);
      const rows = changedRows(new Map(flatRows(prior)), new Map(flatRows(current)));
      for (const { key, value, action } of rows) {
        const kind = `${action} ${label}`;
        items.set(`name:${kind}:${key}:${value}`, { kind, detail: describe(kind, key, value) });
      }
    } else if (path.startsWith("generated/")) {
      if (!audioKeys.size || !/(?:sound_(?:length|pieces)|word_times)_table\.lua$/.test(path)) other.add("Playback lookups");
    } else if (/\.tga$/i.test(path)) other.add("Pack artwork");
    else if (path.endsWith(".toc")) other.add("Pack information");
    else if (path === "README.md") other.add("Pack description");
    else other.add("Pack files");
  }
  if (requirementsChanged) other.add("Spoken version requirement");
}

export async function buildReleaseNotes(changes, { store, distDir }) {
  const items = new Map(), other = new Set();
  for (const change of changes) await readPackChanges(change, { store, distDir, items, other });

  const counts = new Map();
  for (const { kind } of items.values()) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const summary = [...counts].map(([kind, count]) => `- ${kind}: ${count}`);
  if (other.size) summary.push(`- Also changed: ${[...other].sort().join(", ")}`);
  if (!summary.length) return null;

  const header = `## What's new\n\n${summary.join("\n")}`;
  const details = [...items.values()].map(({ detail }) => detail);
  if (!details.length) return header;

  let notes = `${header}\n\n### Changed lines\n`;
  for (const [i, detail] of details.entries()) {
    const remainder = `\n- ${details.length - i} more changes included in the counts above.`;
    if (notes.length + detail.length + remainder.length + 1 > NOTES_MAX) return notes.trimEnd() + remainder;
    notes += `\n${detail}`;
  }
  return notes;
}
