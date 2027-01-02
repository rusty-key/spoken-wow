import assert from "node:assert/strict";
import { test } from "node:test";

import { directions, originalFaults, withoutDirections } from "./original-text.mjs";

const found = (text, game) => directions(text, game).map((span) => span.found);

test("a cue is a direction whatever language, case or accents it is written in", () => {
  for (const cue of ["[calm]", "[SOSPIRA]", "[con voce più bassa]", "[тихо]", "[低声]", "[pausa di 2 secondi]"]) {
    assert.deepEqual(found(`${cue} Andate.`), [cue]);
  }
});

test("a cue inside quotes, and one glued to a word, are found", () => {
  assert.deepEqual(found('"[sussurrando] Non qui," disse.[ride]'), ["[sussurrando]", "[ride]"]);
});

test("a cue that lost its closing bracket is found to the end of its line", () => {
  assert.deepEqual(found("[calm Go now.\nAnd hurry."), ["[calm Go now."]);
});

test("a cue that lost its opening bracket is found by the word before the closing one", () => {
  assert.deepEqual(found("calm] Go now.\n[sighs] Or not."), ["calm]", "[sighs]"]);
});

test("a voice marker is a direction, and a name with underscores in a word is not", () => {
  assert.deepEqual(found("_gnome-male-standard_ Tinkers. file_name_here"), ["_gnome-male-standard_"]);
});

test("Blizzard's own stage directions, sounds, item links and parentheses stay", () => {
  for (const text of ["<Der Ork nickt.> Gut.", "Ich <hicks> gehe.", "|cffffffff|Hitem:1:0|h[Linen Cloth]|h|r", "Go (now)!", "*hic*"]) {
    assert.equal(originalFaults(text), null);
  }
});

test("a line may keep as many brackets as the game's own text has, a cue beside them still counts", () => {
  const english = "[The words below were quickly scrawled on the back of the deed]\nGive me the land.";
  const own = "[Die folgenden Worte wurden hastig auf die Rückseite gekritzelt]\nGebt mir das Land.";
  assert.deepEqual(found(own, [english]), []);
  assert.deepEqual(found(`[leise] ${own}`, [english]), ["[leise]"]);
  assert.deepEqual(found(own).length, 1);
});

test("a token the addon cannot fill is a fault, and the ones the game fills are not", () => {
  const tokens = (text, game) => originalFaults(text, { game })?.tokens ?? [];
  assert.deepEqual(tokens("Hola, $N, $C y $R. $gBienvenido:Bienvenida;. Faltan $2113w."), []);
  assert.deepEqual(tokens("Hola.$B$BVete. $gHERR! HERR:DAME! DAME; LOS!"), []);
  assert.deepEqual(tokens("$GHERR!:DAME!; LOS. Olá, $gSr.:Senhora;. Olá, $gSenhor:Sra.;."), []);
  for (const [text, token] of [
    ["Eres $gdigno:digna de esto.", "$gdigno:digna"],
    ["Eres $gdigno:digna de esto. Vete; corre.", "$gdigno:digna"],
    ["Eres $gdigno:digna de esto.$B$BVete; corre.", "$gdigno:digna"],
    ["你$g好:坏。再见;。", "$g好:坏"],
    ["你好，$g兄弟：姐妹；再见。", "$g兄弟：姐妹"],
    ["Ты $готов:готова; идти?", "$готов:готова"],
  ]) {
    assert.deepEqual(tokens(text), [token]);
  }
});

test("a damaged token the game's own text has is the game's, in either case", () => {
  assert.equal(originalFaults("$Nath, phải không?", { game: ["$nath, is it?"] }), null);
});

test("taking the directions out leaves the words with their spaces and lines", () => {
  for (const [text, words] of [
    ["[calm] Go now.", "Go now."],
    ["Go [sighs] now.", "Go now."],
    ["Go now [sighs]", "Go now"],
    ["Wait [sighs], friend [nods].", "Wait, friend."],
    ["Attends [soupir] !", "Attends !"],
    ["Go [sighs] ...now.", "Go ...now."],
    ["[calm]\n\nGo.\n\n[sighs] Now.", "Go.\n\nNow."],
    ["One.\n\n[pause]\n\nTwo.", "One.\n\nTwo."],
    ["_orc-male_ Zug. _narrator_ He left.", "Zug. He left."],
    ['"[sussurrando] Non qui."', '"Non qui."'],
  ]) {
    assert.equal(withoutDirections(text), words);
    assert.equal(originalFaults(words), null);
  }
});
