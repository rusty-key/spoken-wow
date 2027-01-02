// The quest and book text Spoken_Quests and Spoken_Readables ship in each client language
// (Text/<lang>.lua), for a player with no voice pack in it: which rows of the database a file holds.

import { compareIds, luaId, luaTableId, quote } from "./lua-text.mjs";
import { GLUED, writtenPlayerTokens } from "./player-words.mjs";

const MOMENTS = ["accept", "progress", "complete"];

/** The tokens the addon fills. One glued to a letter is broken, save German's and French's s ("$Ns", "$cs"). */
const FILLED = new RegExp(String.raw`\$g[^:;]*:[^;]*;|\$[bB]|\$[nNcCrR](?!${GLUED})|\$[nNcC]s(?!\p{L})`, "gu");

/** UTF-8 once read as Latin-1 ("menÃ©"), or a character already lost. Portuguese writes "NÃO". */
const GARBLED = /[ÃÂ][\u0080-\u00BF]|\uFFFD/;

/** What is wrong with a database row's words, or null: the English reads better than any of these. */
export function fault(text) {
  if (String(text ?? "").trim() === "NULL") return "NULL";
  return GARBLED.test(text ?? "") ? "garbled" : null;
}

/** A title that opens with a bracket carries a developer's note: "[DEPRECATED]…". */
const titleFault = (name) => fault(name) ?? (name.startsWith("[") ? "tagged" : null);

/**
 * A line as the addon reads it, or null where it is empty, damaged or has a token the addon cannot
 * fill ("$2oa bombas"), whose English line has the amount.
 */
export function writtenLine(text) {
  if (fault(text)) return null;
  const written = writtenPlayerTokens(String(text ?? "").replace(/\r\n?/g, "\n").replace(/\|n/g, "\n")).trim();
  return written === "" || written.replace(FILLED, "").includes("$") ? null : written;
}

/** What a token nobody could fill leaves in words that were spoken: `$g!`, `|3-6(Друид)`. */
const LEFT_RAW = /\$|\|\d+-\d+\(/;

/** The words a take was voiced from as its caption shows them, or null where a raw token is left in them. */
export const captionWords = (text) => (text && !LEFT_RAW.test(text) ? text : null);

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
 * @returns the words, and `faults`, the rows left out until the database is repaired
 */
export function questWords({ listed, lines, english, ignored, titles }) {
  const kept = [];
  const faults = [];
  for (const { lineId, questId, text } of lines) {
    if (!listed.has(questId) || ignored.has(lineId) || english.get(lineId) === text) continue;
    const wrong = fault(text);
    if (wrong) faults.push(`${lineId}: ${wrong}`);
    const words = writtenLine(text);
    if (words) kept.push({ lineId, questId, moment: MOMENTS.indexOf(lineId.split(":")[2]), words });
  }
  // The Compendium asks for a quest's plain line, which one kept only by its wordings does not have.
  const momentOf = (line) => `${line.questId}:${line.moment}`;
  const plain = new Set(kept.filter((line) => !/:w\d/.test(line.lineId)).map(momentOf));
  const first = kept.filter((line) => /:w1\b/.test(line.lineId) && !plain.has(momentOf(line)));
  kept.push(...first.map((line) => ({ ...line, lineId: line.lineId.replace(":w1", "") })));
  kept.sort((a, b) => a.questId - b.questId || a.moment - b.moment || (a.lineId < b.lineId ? -1 : 1));
  const named = new Map();
  for (const t of [...titles].sort((a, b) => a.questId - b.questId)) {
    const name = t.name?.trim();
    if (!listed.has(t.questId) || !name || name === t.english?.trim()) continue;
    const wrong = titleFault(name);
    if (wrong) faults.push(`title of quest ${t.questId}: ${wrong}`);
    else named.set(t.questId, name);
  }
  return {
    lines: new Map(kept.map((line) => [line.lineId, line.words])),
    titles: named,
    faults,
  };
}

const byId = ([a], [b]) => compareIds(a, b);

/**
 * @param pageBook page id -> book id, as Books.lua has them: a page it lacks has no place to show
 * @param rows `{ pageId, pageNumber, title, text, english, englishTitle, ownerName }`, the
 *   language's current pages. A book is titled by its owner's name, which is what the client
 *   shows, else by the first of its pages whose title is translated.
 */
export function readableWords({ pageBook, rows }) {
  const pages = new Map();
  const titles = new Map();
  const faults = [];
  for (const row of [...rows].sort((a, b) => a.pageNumber - b.pageNumber)) {
    const pageId = luaTableId(row.pageId);
    if (!pageBook.has(pageId)) continue;
    const wrong = fault(row.text);
    if (wrong) faults.push(`b:${pageId}: ${wrong}`);
    const words = row.text === row.english ? null : writtenLine(row.text);
    if (words) pages.set(pageId, words);
    const title = [row.ownerName, row.title].map((name) => name?.trim())
      .find((name) => name && name !== row.englishTitle?.trim() && !fault(name));
    const book = pageBook.get(pageId);
    if (title && !titles.has(book)) titles.set(book, title);
  }
  return { pages: new Map([...pages].sort(byId)), titles: new Map([...titles].sort(byId)), faults };
}

/**
 * One section's file: each of `kinds` a Map of id to words. Every client parses it, so it returns
 * before building its tables where its language is not read, and on Retail, whose quests are others
 * under the same ids.
 */
export function registerLua(lang, section, kinds, header) {
  const out = [
    header,
    `if not Spoken:KeepsText(${quote(lang)}) or not Spoken:HasBuiltinContent() then return end`,
    "",
    `Spoken:RegisterText(${quote(lang)}, ${quote(section)}, {`,
  ];
  for (const [kind, words] of Object.entries(kinds)) {
    out.push(`\t${kind} = {`);
    for (const [id, text] of words) out.push(`\t\t[${luaId(id)}] = ${quote(text)},`);
    out.push("\t},");
  }
  return [...out, "}, true)", ""].join("\n");
}

/**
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
