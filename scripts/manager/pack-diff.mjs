import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { describeFolder } from "../lib/packs.mjs";
import { clipStems, diffFiles } from "./manifest.mjs";

const QUEST_AUDIO = /^generated\/sounds\/quests\/(?:[mf]-)?(\d+)-[^/]+$/;
const QUEST_PACKS = new Set(["shared", "alliance", "horde"]);
const LENGTHS = "generated/sound_length_table.lua";
const PIECES = "generated/sound_pieces_table.lua";

function questPack(given, fields) {
  const pack = describeFolder(given.folder);
  if (pack?.section !== "quests" || !QUEST_PACKS.has(pack.pack) || fields.clients) return null;
  if (pack.lang !== fields.lang || pack.pack !== fields.pack) return null;
  // An unofficial team is listed by its slug even where its plain folders carry none.
  if (pack.slug !== null && pack.slug !== fields.team?.slug) return null;
  return pack;
}

function groupKey({ lang, slug, pack }) {
  return JSON.stringify([lang, slug, pack]);
}

async function playableQuestClips(distDir, { given, files }) {
  if (!files.some(({ path }) => path === LENGTHS)) return new Set();
  const lua = await readFile(join(distDir, given.folder, LENGTHS), "utf8");
  const lengths = new Set([...lua.matchAll(/^\s*\["([^"]+)"\] = ([\d.eE+-]+),\s*$/gm)]
    .filter(([, , length]) => Number.isFinite(Number(length)) && Number(length) > 0)
    .map(([, name]) => name));
  const counts = new Map();
  if (files.some(({ path }) => path === PIECES)) {
    const pieces = await readFile(join(distDir, given.folder, PIECES), "utf8");
    for (const [, name, times] of pieces.matchAll(/^\s*\["([^"]+)"\] = "([\d. ]+)",?\s*$/gm)) {
      counts.set(name, times.trim().split(/ +/).length);
    }
  }
  const paths = new Set(files.filter(({ size }) => size > 0).map(({ path }) => path));
  const stemOf = clipStems(files);
  const playable = new Set();
  for (const path of paths) {
    const extension = /\.(ogg|mp3)$/.exec(path)?.[0];
    if (!extension) continue;
    const stem = stemOf(path);
    const name = basename(stem);
    if (!QUEST_AUDIO.test(stem) || !lengths.has(name)) continue;
    const count = counts.get(name);
    if (count === undefined) {
      if (path === stem + extension) playable.add(stem);
    } else if (path === `${stem}/01${extension}` && count >= 2) {
      const complete = Array.from({ length: count }, (_, i) =>
        paths.has(`${stem}/${String(i + 1).padStart(2, "0")}${extension}`)).every(Boolean);
      if (complete) playable.add(stem);
    }
  }
  return playable;
}

export async function comparePacks(candidates, { distDir, questSides, reportPath, stage }) {
  const diffs = candidates.map(({ given, before, files, entry, fields }) => {
    const paths = [];
    const pack = questPack(given, fields);
    const previous = entry && questPack(given, entry);
    const diff = diffFiles(before, files, (kind, path, stem) => {
      if (reportPath || (previous && pack && kind === "missing")) paths.push({ kind, path, stem });
    });
    return { folder: given.folder, before: before.length, diff, paths, pack, previous };
  });
  // A staged release pins only packs it changes. An unchanged sibling could disappear before promotion.
  const destinations = new Map(diffs.flatMap(({ pack, diff }, index) => {
    const candidate = candidates[index];
    const staged = !diff.same || candidate.entry?.requires.Spoken !== candidate.requires.Spoken;
    return pack && (!stage || staged) ? [[groupKey(pack), candidate]] : [];
  }));
  const playable = new Map();
  let sides;
  for (const { pack, previous, diff, paths } of diffs) {
    if (!previous || !pack || !diff.lost) continue;
    const siblings = pack.pack === "shared" ? ["alliance", "horde"] : ["shared"];
    const keys = new Map(siblings.flatMap((side) => {
      const key = groupKey({ ...pack, pack: side });
      return destinations.has(key) ? [[side, key]] : [];
    }));
    if (!keys.size) continue;

    for (const change of paths) {
      if (change.kind !== "missing") continue;
      const quest = QUEST_AUDIO.exec(change.stem)?.[1];
      if (!quest) continue;
      // Shared can narrow only if the quest's current faction data proves who can take it.
      if (pack.pack === "shared" && sides === undefined) sides = await questSides();
      const side = pack.pack === "shared" ? sides[quest] : "shared";
      const key = keys.get(side);
      if (!key) continue;
      const destination = destinations.get(key);
      if (!playable.has(key)) playable.set(key, await playableQuestClips(distDir, destination));
      if (!playable.get(key).has(change.stem)) continue;
      change.kind = "moved";
      change.to = destination.given.folder;
      diff.lost--;
    }
  }
  return diffs;
}

/** How many of a pack's files moved, by the pack they moved to. */
export function movedFiles({ paths }) {
  const moved = new Map();
  for (const { kind, to } of paths) if (kind === "moved") moved.set(to, (moved.get(to) ?? 0) + 1);
  return moved;
}

function showClips(paths) {
  const clips = new Map();
  for (const { kind, path, stem, to } of paths) {
    const label = `${kind} ${stem}${to ? ` -> ${to}` : ""}`;
    const clip = clips.get(label) ?? { stem, files: [] };
    clip.files.push(path);
    clips.set(label, clip);
  }
  return [...clips].sort(([a], [b]) => a.localeCompare(b)).flatMap(([label, { stem, files }]) =>
    files.length === 1 && files[0] === stem
      ? [label] : [label, ...files.map((file) => `  ${file}`)]);
}

export function formatPackDiff(diffs) {
  return ["Voice pack changes", ...diffs.flatMap(({ folder, before, diff, paths }) => [
    "",
    `${folder} (+${diff.added} ~${diff.changed} -${diff.removed}, ${diff.lost} missing of ${before} previous files)`,
    ...showClips(paths),
  ]), ""].join("\n");
}
