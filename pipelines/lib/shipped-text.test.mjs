import { test } from "node:test";
import assert from "node:assert/strict";

import { captionWords, coverage, fault, listedQuests, questWords, readableWords, registerLua, writtenLine } from "./shipped-text.mjs";

test("a line's tokens are written in the forms the addon fills", () => {
  assert.equal(writtenLine("Hola, $$N. $Gamigo:amiga;\r\n\r\nVete.|n"), "Hola, $N. $gamigo:amiga;\n\nVete.");
});

test("a token may touch the next word where the language writes it so", () => {
  for (const text of ["$N님, 안녕", "聪明的$C肯定", "$Ns Aufgabe", "les $cs."]) assert.equal(writtenLine(text), text);
  assert.equal(writtenLine("Des $Rs Tod"), null);
  assert.equal(writtenLine("Hola $Nama"), null);
});

test("a line with a token the addon cannot fill has no words, so the English stands in", () => {
  assert.equal(writtenLine("La nota pide $2oa bombas."), null);
  assert.equal(writtenLine("Reunimos $2063w piezas."), null);
  assert.equal(writtenLine("Solo cuesta 5$."), null);
  assert.equal(writtenLine("Eres $gdigno:digna de esto. Vete; corre."), null);
  assert.equal(writtenLine("  "), null);
});

const LINES = [
  { lineId: "q:7:complete", questId: 7, text: "Bien hecho." },
  { lineId: "q:7:accept:f", questId: 7, text: "Para ella." },
  { lineId: "q:7:accept:m", questId: 7, text: "Para él." },
  { lineId: "q:9:accept", questId: 9, text: "Fuera del Compendio." },
  { lineId: "q:60:accept", questId: 60, text: "Still English." },
  { lineId: "q:60:progress", questId: 60, text: "Ignorada." },
];

test("the quests the Compendium lists, without ignored and untranslated lines", () => {
  const { lines, titles } = questWords({
    listed: new Set([7, 60]),
    lines: LINES,
    english: new Map([["q:60:accept", "Still English."]]),
    ignored: new Set(["q:60:progress"]),
    titles: [{ questId: 7, name: "Limpieza", english: "Cleanup" }, { questId: 60, name: "Candles", english: "Candles" },
      { questId: 9, name: "Otra", english: "Other" }],
  });
  assert.deepEqual([...lines], [["q:7:accept:f", "Para ella."], ["q:7:accept:m", "Para él."], ["q:7:complete", "Bien hecho."]]);
  assert.deepEqual([...titles], [[7, "Limpieza"]]);
});

test("text the database holds damaged is no words, and is named", () => {
  assert.equal(fault("NULL"), "NULL");
  assert.equal(fault("J'ai menÃ© de grandes recherches"), "garbled");
  assert.equal(fault("\uFFFD人的想象力"), "garbled");
  assert.equal(fault("NÃO deixe ninguém. J'ai mené à bien. Null."), null);
  assert.equal(writtenLine(" NULL\n"), null);
  assert.equal(writtenLine("menÃ©"), null);
  const { lines, titles, faults } = questWords({
    listed: new Set([1, 2, 3]),
    lines: [{ lineId: "q:1:accept", questId: 1, text: "NULL" }],
    english: new Map(),
    ignored: new Set(),
    titles: [{ questId: 1, name: "\r\n戰鬥的號角 " }, { questId: 2, name: "[DEPRECATED]Dominar" }, { questId: 3, name: " Same", english: "Same" }],
  });
  assert.equal(lines.size, 0);
  assert.deepEqual([...titles], [[1, "戰鬥的號角"]]);
  assert.deepEqual(faults, ["q:1:accept: NULL", "title of quest 2: tagged"]);
  const readables = readableWords({ pageBook: new Map([[447, 9]]), rows: [{ pageId: "447", pageNumber: 1, title: " Livre\n", text: "menÃ©" }] });
  assert.equal(readables.pages.size, 0);
  assert.deepEqual([...readables.titles], [[9, "Livre"]]);
  assert.deepEqual(readables.faults, ["b:447: garbled"]);
});

test("a line there is only in its first wording answers for the plain one too", () => {
  const line = (lineId) => ({ lineId, questId: 7, text: lineId });
  const { lines } = questWords({
    listed: new Set([7]), english: new Map(), ignored: new Set(), titles: [],
    lines: ["q:7:accept:w1:f", "q:7:accept:w1:m", "q:7:progress", "q:7:progress:w1", "q:7:complete:w1"].map(line),
  });
  assert.deepEqual([...lines.keys()], ["q:7:accept:f", "q:7:accept:m", "q:7:accept:w1:f", "q:7:accept:w1:m",
    "q:7:progress", "q:7:progress:w1", "q:7:complete", "q:7:complete:w1"]);
  assert.equal(lines.get("q:7:accept:f"), "q:7:accept:w1:f");
});

const PAGES = new Map([[15, 1], [16, 1], ["nabc", "nbook"]]);

test("a readable's title is its owner's name, else the line's own where it is translated", () => {
  const { pages, titles } = readableWords({
    pageBook: PAGES,
    rows: [
      { pageId: "16", pageNumber: 2, title: "Town Registry", text: "Dos.\n\nTres.", english: "Two.", englishTitle: "Town Registry" },
      { pageId: "15", pageNumber: 1, title: "Town Registry", text: "Uno.", english: "One.", englishTitle: "Town Registry", ownerName: "Registro" },
      { pageId: "nabc", pageNumber: 1, title: "Carta lisa", text: "Hola, $n.", english: null, englishTitle: null },
      { pageId: "99", pageNumber: 1, title: "Nada", text: "Nada.", english: null, englishTitle: null },
    ],
  });
  assert.deepEqual([...pages], [[15, "Uno."], [16, "Dos.\n\nTres."], ["nabc", "Hola, $n."]]);
  assert.deepEqual([...titles], [[1, "Registro"], ["nbook", "Carta lisa"]]);
});

test("a page left in English is no translation, nor is its title", () => {
  const { pages, titles } = readableWords({
    pageBook: PAGES,
    rows: [{ pageId: "15", pageNumber: 1, title: "Town Registry", text: "One.", english: "One.", englishTitle: "Town Registry" }],
  });
  assert.equal(pages.size + titles.size, 0);
});

test("the file keeps its tables only where its language is read", () => {
  assert.equal(
    registerLua("esES", "quests", { titles: new Map([[7, 'La "cera"']]), lines: new Map([["q:7:accept", "Uno.\nDos."]]) }, "-- head"),
    ["-- head", 'if not Spoken:KeepsText("esES") or not Spoken:HasBuiltinContent() then return end', "", 'Spoken:RegisterText("esES", "quests", {', "\ttitles = {", '\t\t[7] = "La \\"cera\\"",', "\t},", "\tlines = {",
      '\t\t["q:7:accept"] = "Uno.\\010Dos.",', "\t},", "}, true)", ""].join("\n"),
  );
});

test("the listed quests are read from the Compendium's data, not its sorts or chains", () => {
  assert.deepEqual([...listedQuests('\tsorts = {\n\t\t[61] = { "Mage" },\n\t},\n\tquests = {\n\t\t[7] = { "Kobolds" },\n\t\t[60] = { "Candles" },\n\t},\n')], [7, 60]);
});

test("coverage counts what stays in English, a line split by sex as one", () => {
  const english = new Map([[7, ["accept", "complete"]], [60, ["accept"]], [61, ["accept"]]]);
  const lines = new Map([["q:7:accept:m", "a"], ["q:7:accept:f", "b"], ["q:61:accept", "c"]]);
  assert.deepEqual(coverage(english, lines), { quests: 3, whole: 1, partly: 1, none: 1, texts: 4, missing: 2 });
});

test("a caption with a raw token left in it is not shown, so the line's own text is", () => {
  assert.equal(captionWords("Hola, aventurero."), "Hola, aventurero.");
  for (const text of ["Hola, $gamigo.", "Привет, |3-6(Друид).", "", null]) assert.equal(captionWords(text), null);
});
