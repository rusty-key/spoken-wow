// The story documents as Spoken_Stories/Data/Stories.lua.

import { quote } from "../../../lib/lua-text.mjs";

const BASE_LANG = "enUS";

/** A line's kinds: how the player sends it to chat. */
const KINDS = ["say", "yell", "emote"];

/** The client's file name for a race where a story's word for it is another. */
const RACES = { undead: "scourge" };

const linesOf = (doc) => doc.parts.flatMap((part) => part.lines);

function kindOf(line) {
  const kind = KINDS.find((each) => each in line);
  if (!kind) throw new Error(`the line ${line.id} is none of ${KINDS.join(", ")}`);
  return kind;
}

/**
 * readVersions's rows as [{ id, head, texts: [{ lang, doc, was }] }], by id, English first. `was` is
 * { [line id]: the other words the line has had }, newest first: a player whose Spoken is a release
 * behind still says those.
 */
export function storiesForExport(versions) {
  const byStory = new Map();
  for (const row of versions) {
    const langs = byStory.get(row.story) ?? new Map();
    byStory.set(row.story, langs.set(row.lang, [...(langs.get(row.lang) ?? []), row]));
  }
  const stories = [];
  for (const [id, langs] of [...byStory].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const texts = [];
    for (const [lang, rows] of langs) {
      const doc = rows.find((row) => row.isCurrent)?.doc;
      if (!doc) continue;
      const was = {};
      for (const line of linesOf(doc)) {
        const kind = kindOf(line);
        // An emote is only shown, and only in the words that were acted.
        if (kind === "emote") continue;
        const older = rows
          .filter((row) => !row.isCurrent)
          .flatMap((row) => linesOf(row.doc))
          .filter((each) => each.id === line.id && kindOf(each) !== "emote")
          .map((each) => each[kindOf(each)]);
        const others = [...new Set(older)].filter((text) => text !== line[kind]);
        if (others.length > 0) was[line.id] = others;
      }
      texts.push({ lang, doc, was });
    }
    if (texts.length === 0) continue;
    texts.sort((a, b) => (a.lang === BASE_LANG ? -1 : b.lang === BASE_LANG ? 1 : a.lang < b.lang ? -1 : 1));
    // The addon falls back to English, so a story without it could show no title.
    if (texts[0].lang !== BASE_LANG) throw new Error(`the story ${id} has no English`);
    stories.push({ id, head: texts[0].doc, texts });
  }
  return stories;
}

const list = (values) => (values.length > 0 ? `{ ${values.join(", ")} }` : "{}");

function lineLua(line, was) {
  const kind = kindOf(line);
  const older = was[line.id] ? `, was = ${list(was[line.id].map(quote))}` : "";
  return `{ ${quote(line.id)}, ${kind} = ${quote(line[kind])}${older} },`;
}

function storyLua({ id, head, texts }) {
  return [
    `\t[${quote(id)}] = {`,
    `\t\tteller = ${quote(head.teller)}, kind = ${quote(head.kind)}, length = ${quote(head.length)},`,
    `\t\traces = ${list([...new Set(head.races.map((race) => RACES[race] ?? race))].map(quote))},`,
    `\t\tzones = ${list(head.places)},`,
    `\t\tsources = ${list(head.sources.map((source) => `{ ${quote(source.title)}, ${quote(source.url)} }`))},`,
    "\t\ttext = {",
    ...texts.flatMap(({ lang, doc, was }) => [
      `\t\t\t${lang} = {`,
      `\t\t\t\ttitle = ${quote(doc.title)},`,
      `\t\t\t\tteaser = ${quote(doc.teaser)},`,
      "\t\t\t\tparts = {",
      ...doc.parts.flatMap((part) => [
        `\t\t\t\t\t{ title = ${quote(part.title)}, lines = {`,
        ...part.lines.map((line) => `\t\t\t\t\t\t${lineLua(line, was)}`),
        "\t\t\t\t\t} },",
      ]),
      "\t\t\t\t},",
      "\t\t\t},",
    ]),
    "\t\t},",
    "\t},",
  ];
}

/** The Lua file, `stories` as storiesForExport gives them. */
export function renderStories(stories) {
  return `-- AUTO-GENERATED from the story tables by pipelines/places/tools/stories/export.mjs (make
-- stories-export). Do not edit: the next export overwrites it.
--
--   SpokenStories[story] = { teller, kind, length, races, zones, sources = { { title, url } },
--     text = { [language] = { title, teaser, parts = { { title, lines } } } } }
-- A line is { its frozen key, say | yell | emote = "...", was = { its older words } }.
-- Adapted from warcraft.wiki.gg contributors (CC BY-SA 4.0); each story names its pages.

SpokenStories = {
${stories.flatMap(storyLua).map((line) => `${line}\n`).join("")}}
`;
}
