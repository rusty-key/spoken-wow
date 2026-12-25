import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { describeFolder } from "../lib/packs.mjs";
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
    if (!clips.has(stem)) clips.set(stem, []);
    clips.get(stem).push(`${path}:${sha256}`);
  }
  return new Map([...clips].map(([stem, parts]) => [stem, parts.sort().join("\n")]));
}

function changedRows(before, after) {
  return Array.from(new Set([...before.keys(), ...after.keys()])).flatMap((key) => {
    const old = before.get(key), value = after.get(key);
    return old === value ? [] : [{ key, value: value ?? old, action: !after.has(key) ? "Removed" : before.has(key) ? "Updated" : "Added" }];
  });
}

function describe({ kind, key, text = "" }) {
  const chars = Array.from(text.replace(/[\s\x00-\x1f]+/g, " ").trim());
  const excerpt = chars.slice(0, 100).join("") + (chars.length > 100 ? "…" : "");
  const quest = /^(?:[mf]-)?(\d+)-(accept|progress|complete)(.*)$/.exec(key);
  const label = quest ? `Quest ${quest[1]}, ${quest[2]}${quest[3]}` : key;
  return `- ${kind} · ${label}${excerpt ? ` «${excerpt}»` : ""}`;
}

async function readPackChanges({ folder, before, files, requirementsChanged }, { store, distDir }) {
  const items = new Map(), other = new Set();
  const add = (kind, key, text, id = `${key}:${text}`) => items.set(`${kind}:${id}`, { kind, key, text });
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
  const loadRows = async (tables, parser, read) => new Map(
    (await Promise.all(tables.map(async (path) => parser(await read(path))))).flat(),
  );
  const loadBoth = (tables, parser) => Promise.all([loadRows(tables, parser, readOld), loadRows(tables, parser, readNew)]);
  const hasSoundLookup = old.has(SOUND_LOOKUP) || next.has(SOUND_LOOKUP);
  const [lookup, parser] = hasSoundLookup ? [[SOUND_LOOKUP], audioRows] : [TEXT_TABLES, flatRows];
  const lookupChanged = lookup.some((path) => paths.has(path));
  const audioChanged = [...paths].some((path) => AUDIO.test(path));
  const [priorText, nextText] = lookupChanged || audioChanged
    ? await loadBoth(lookup, parser)
    : [new Map(), new Map()];

  const audioKeys = new Set();
  for (const { key: stem, action } of changedRows(audioByStem(before), audioByStem(files))) {
    const key = stem.startsWith("Sounds/") ? stem.slice("Sounds/".length) : basename(stem);
    audioKeys.add(key);
    add(`${action} voice`, key, (action === "Removed" ? priorText : nextText).get(key), stem);
  }
  if (lookupChanged) {
    const rows = changedRows(priorText, nextText);
    for (const { key, value, action } of rows) {
      if (audioKeys.has(key)) continue;
      add(hasSoundLookup && !value ? `${action} lookup` : `${action} text`, key, value);
    }
    if (rows.length === 0 && audioKeys.size === 0) other.add("Playback data");
    lookup.forEach((path) => paths.delete(path));
  }

  for (const path of paths) {
    if (AUDIO.test(path)) continue;
    const label = path.startsWith("generated/") ? NAME_TABLES[basename(path)] : null;
    if (label) {
      for (const { key, value, action } of changedRows(...(await loadBoth([path], flatRows)))) add(`${action} ${label}`, key, value);
    } else if (path.startsWith("generated/")) {
      if (!audioKeys.size || !/(?:sound_(?:length|pieces)|word_times)_table\.lua$/.test(path)) other.add("Playback lookups");
    } else if (/\.tga$/i.test(path)) other.add("Pack artwork");
    else if (path.endsWith(".toc")) other.add("Pack information");
    else if (path === "README.md") other.add("Pack description");
    else other.add("Pack files");
  }
  if (requirementsChanged) other.add("Spoken version requirement");
  return { folder, items, other };
}

function summarize({ items, other }) {
  const counts = new Map();
  for (const { kind } of items.values()) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const summary = [...counts].map(([kind, count]) => `- ${kind}: ${count}`);
  if (other.size) summary.push(`- Also changed: ${[...other].sort().join(", ")}`);
  return summary.join("\n");
}

function packLabel(folder) {
  const side = describeFolder(folder)?.pack;
  return side ? side[0].toUpperCase() + side.slice(1) : folder;
}

// The Manager shows one pack's notes for a whole quests bundle, so every pack carries the same
// notes. Counts are split by pack, as each side also has its own store page.
export async function buildReleaseNotes(changes, { store, distDir }) {
  const packs = [];
  for (const change of changes) packs.push(await readPackChanges(change, { store, distDir }));
  const summaries = packs.map((pack) => ({ folder: pack.folder, summary: summarize(pack) })).filter(({ summary }) => summary);
  if (!summaries.length) return null;

  const summary = summaries.length === 1
    ? summaries[0].summary
    : summaries.map(({ folder, summary }) => `### ${packLabel(folder)}\n\n${summary}`).join("\n\n");
  const header = `## What's new\n\n${summary}`;
  // The sides share name tables, so a row changed in several of them is listed once.
  const details = [...new Map(packs.flatMap(({ items }) => [...items])).values()];
  if (!details.length) return header;

  let notes = `${header}\n\n### Changed lines\n`;
  for (const [i, item] of details.entries()) {
    const detail = describe(item);
    const remainder = `\n- ${details.length - i} more changes included in the counts above.`;
    if (notes.length + detail.length + remainder.length + 1 > NOTES_MAX) return notes.trimEnd() + remainder;
    notes += `\n${detail}`;
  }
  return notes;
}
