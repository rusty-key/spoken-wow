// The quest and book text Spoken_Quests and Spoken_Readables ship in each client language
// (Text/<lang>.lua), for a player with no voice pack in it: which rows of the database a file holds.
// pipelines/readables/tools/export-languages.mjs reads them and writes the files.

import { quote } from "./lua-text.mjs";
import { GLUED, writtenPlayerTokens } from "./player-words.mjs";

const MOMENTS = ["accept", "progress", "complete"];

/** The tokens the addon fills (Utils:FillPlayerTokens). One glued to a letter is a
 * broken token, save German's and French's s ("$Ns", "$cs"). */
const FILLED = new RegExp(String.raw`\$g[^:;]*:[^;]*;|\$[bB]|\$[nNcCrR](?!${GLUED})|\$[nNcC]s(?!\p{L})`, "gu");

/**
 * A line as the addon reads it, or null where it has no words or a token the addon cannot fill
 * ("$2oa bombas"): shown raw it would read as a fault, and the English line has the amount.
 */
export function writtenLine(text) {
  const written = writtenPlayerTokens(String(text ?? "").replace(/\r\n?/g, "\n").replace(/\|n/g, "\n")).trim();
  return written === "" || written.replace(FILLED, "").includes("$") ? null : written;
}

/** The ids of the quests in the text of Data/Compendium.lua. */
export function listedQuests(lua) {
  const start = lua.indexOf("\tquests = {\n");
  const block = lua.slice(start, lua.indexOf("\n\t},", start));
  return new Set([...block.matchAll(/^\t\t\[(\d+)\] = /gm)].map(([, id]) => Number(id)));
}

/**
 * @param listed the quests the Compendium lists: any other quest's words have no page
 * @param lines `{ lineId, questId, text }`, the language's current lines
 * @param english line id -> English words: a line that repeats them is not translated yet
 * @param ignored line ids left out of every pack
 * @param titles `{ questId, name, english }`. One that repeats the English is left out, so a
 *   client that knows the quest in its own language still titles it.
 */
export function questWords({ listed, lines, english, ignored, titles }) {
  const kept = [];
  for (const { lineId, questId, text } of lines) {
    if (!listed.has(questId) || ignored.has(lineId) || english.get(lineId) === text) continue;
    const words = writtenLine(text);
    if (words) kept.push({ lineId, questId, moment: MOMENTS.indexOf(lineId.split(":")[2]), words });
  }
  kept.sort((a, b) => a.questId - b.questId || a.moment - b.moment || (a.lineId < b.lineId ? -1 : 1));
  const named = titles.filter((t) => listed.has(t.questId) && t.name && t.name !== t.english);
  named.sort((a, b) => a.questId - b.questId);
  return {
    lines: new Map(kept.map((line) => [line.lineId, line.words])),
    titles: new Map(named.map((t) => [t.questId, t.name])),
  };
}

const tableId = (id) => (/^\d+$/.test(String(id)) ? Number(id) : String(id));
const byId = ([a], [b]) => typeof a === typeof b ? (a < b ? -1 : a > b ? 1 : 0) : typeof a === "number" ? -1 : 1;

/**
 * @param pageBook page id -> book id, as Books.lua has them: a page it lacks has no place to show
 * @param rows `{ pageId, pageNumber, title, text, english, englishTitle, ownerName }`, the
 *   language's current pages. A book is titled by its owner's name, which is what the client
 *   shows, else by the first of its pages whose title is translated.
 */
export function readableWords({ pageBook, rows }) {
  const pages = new Map();
  const titles = new Map();
  for (const row of [...rows].sort((a, b) => a.pageNumber - b.pageNumber)) {
    const pageId = tableId(row.pageId);
    if (!pageBook.has(pageId)) continue;
    const words = row.text === row.english ? null : writtenLine(row.text);
    if (words) pages.set(pageId, words);
    const title = [row.ownerName, row.title].find((name) => name && name !== row.englishTitle);
    const book = pageBook.get(pageId);
    if (title && !titles.has(book)) titles.set(book, title);
  }
  return { pages: new Map([...pages].sort(byId)), titles: new Map([...titles].sort(byId)) };
}

/**
 * One section's file: each of `kinds` a Map of id to words. Every client parses every language's
 * file, so it returns before its tables are built anywhere but where its language is read, and on
 * Retail, whose quests are others under the same ids.
 */
export function registerLua(lang, section, kinds, header) {
  const out = [
    header,
    `if Spoken:TextLanguage() ~= ${quote(lang)} or not Spoken:HasBuiltinContent() then return end`,
    "",
    `Spoken:RegisterText(${quote(lang)}, ${quote(section)}, {`,
  ];
  for (const [kind, words] of Object.entries(kinds)) {
    out.push(`\t${kind} = {`);
    for (const [id, text] of words) out.push(`\t\t[${typeof id === "number" ? id : quote(id)}] = ${quote(text)},`);
    out.push("\t},");
  }
  return [...out, "}, true)", ""].join("\n");
}

/**
 * How much of the English the language covers.
 *
 * @param english quest id -> the moments it has English words for
 * @returns the quests in all, whole, partly and not at all in the language, and the texts missing
 */
export function coverage(english, lines) {
  const has = new Set([...lines.keys()].map((id) => id.split(":").slice(1, 3).join(":")));
  const found = { quests: english.size, whole: 0, partly: 0, none: 0, texts: 0, missing: 0 };
  for (const [quest, moments] of english) {
    const there = moments.filter((moment) => has.has(`${quest}:${moment}`)).length;
    found[there === moments.length ? "whole" : there ? "partly" : "none"] += 1;
    found.texts += moments.length;
    found.missing += moments.length - there;
  }
  return found;
}
