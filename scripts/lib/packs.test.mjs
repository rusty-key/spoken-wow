import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import { compareVersions } from "../manager/publish.mjs";

import {
  SECTIONS,
  actedFolder, derivedFolders, describeFolder, englishFolder, LEGACY_PACK_ID, PACK_ID, teamFolder,
  changelogSection, findPack, isLanguageHeading, managerFolders, loadPacks, metaFor, MIN_SPOKEN, packsFor,
} from "./packs.mjs";

// A publishers/ tree in a temp directory, one page per entry: [group, file, frontmatter].
function tree(pages) {
  const dir = mkdtempSync(join(tmpdir(), "packs-"));
  for (const [group, file, fields] of pages) {
    mkdirSync(join(dir, group), { recursive: true });
    const lines = Object.entries(fields).map(([k, v]) => `${k}: ${v}`);
    writeFileSync(join(dir, group, file), `---\n${lines.join("\n")}\n---\n\nBody.\n`);
  }
  return dir;
}

const placesEn = ["places", "a.md", { section: "places", lang: "enUS", curseforge: "1636532",
  wago: "b6mvD9KP", release: "places-audio", slug: "spoken-audio-places", name: "Spoken Zones Audio" }];
const placesMx = ["places", "b.md", { section: "places", lang: "esMX", version: "1.0.0",
  curseforge: "1711067", release: "places-audio-esMX", slug: "spoken-spanish-al-audio-places",
  name: "Spoken Zones Audio: Spanish (AL)" }];
const hordeEn = ["quests", "h.md", { section: "quests", lang: "enUS", pack: "horde",
  curseforge: "1660198", wago: "vNAg3OKo", release: "quests-audio-horde",
  slug: "spoken-audio-quests-horde", name: "Spoken Quests Audio: Horde" }];
const addonPage = ["places", "addon.md", { curseforge: "1636521", slug: "spoken-zones",
  name: "Spoken Zones" }];

test("English packs keep today's folders and carry no version, zip or tag", () => {
  const packs = loadPacks(tree([placesEn, hordeEn, addonPage]));
  assert.equal(findPack("places", "enUS", null, packs).folder, "SpokenPlacesAudio");
  const horde = findPack("quests", "enUS", "horde", packs);
  assert.equal(horde.folder, "SpokenQuestsAudioHorde");
  assert.equal(horde.version, null);
  assert.equal(horde.zip, null);
  assert.equal(horde.tag, null);
});

test("a language pack gets English's folder plus its code, and a zip and tag from its version", () => {
  const mx = findPack("places", "esMX", null, loadPacks(tree([placesEn, placesMx])));
  assert.equal(mx.folder, "SpokenPlacesAudio_esMX");
  assert.equal(mx.zip, "SpokenPlacesAudio_esMX-1.0.0.zip");
  assert.equal(mx.tag, "places-audio-esMX/v1.0.0");
  assert.equal(mx.wago, null);
});

test("pages without a section are addons, not packs", () => {
  assert.deepEqual(packsFor("places", "enUS", loadPacks(tree([addonPage]))), []);
});

test("packsFor lists only that section and language", () => {
  const packs = loadPacks(tree([placesEn, placesMx, hordeEn]));
  assert.deepEqual(packsFor("places", "esMX", packs).map((p) => p.folder), ["SpokenPlacesAudio_esMX"]);
  assert.deepEqual(packsFor("quests", "esMX", packs), []);
});

test("findPack names what it could not find", () => {
  assert.throws(() => findPack("readables", "deDE", null, loadPacks(tree([placesEn]))),
    /no readables pack registered for deDE/);
});

for (const [why, page, message] of [
  ["a language pack without a version", ["places", "x.md", { ...placesMx[2], version: undefined }], /version/],
  ["a code that is not a language", ["places", "x.md", { ...placesMx[2], lang: "esXX" }], /esXX/],
  ["a quests pack without a pack key", ["quests", "x.md", { ...hordeEn[2], pack: undefined }], /pack/],
  ["a places page with a pack key", ["places", "x.md", { ...placesEn[2], pack: "horde" }], /pack/],
  ["a release tag off the rule", ["places", "x.md", { ...placesMx[2], release: "zones-esMX" }], /places-audio-esMX/],
  ["an unknown section", ["places", "x.md", { ...placesEn[2], section: "maps" }], /maps/],
]) {
  test(`rejects ${why}`, () => {
    const fields = Object.fromEntries(Object.entries(page[2]).filter(([, v]) => v !== undefined));
    assert.throws(() => loadPacks(tree([[page[0], page[1], fields]])), message);
  });
}

test("rejects two pages for one pack", () => {
  assert.throws(() => loadPacks(tree([placesMx, ["places", "c.md", placesMx[2]]])), /two pages/);
});

test("a language heading is told from an English one", () => {
  assert.equal(isLanguageHeading("## 1.0.0 — places-audio-esMX — 2026-09-30"), true);
  assert.equal(isLanguageHeading("## 2.0.0 — quests-audio-horde-deDE"), true);
  assert.equal(isLanguageHeading("## 2.1.0 — audio — 2026-09-18"), false);
  assert.equal(isLanguageHeading("## 2.1.0 — 2026-09-21"), false);
  assert.equal(isLanguageHeading("## 0.3.3 — 2026-08-19 (sound packs)"), false);
});

const CHANGELOG = `# Changelog

## 2.1.0 — readables-audio-esMX — 2026-10-01

- Spanish.

## 2.1.0 — 2026-09-21

- English.
`;

test("changelogSection takes exactly the language pack's section", () => {
  assert.equal(changelogSection(CHANGELOG, "2.1.0", "readables-audio-esMX"),
    "## 2.1.0 — readables-audio-esMX — 2026-10-01\n\n- Spanish.");
  assert.throws(() => changelogSection(CHANGELOG, "2.1.0", "readables-audio-deDE"), /no "## 2.1.0 — readables-audio-deDE"/);
  assert.throws(() => changelogSection(CHANGELOG + "\n## 2.1.0 — readables-audio-esMX\n", "2.1.0", "readables-audio-esMX"), /two/);
});

test("a language's all is a bundle of its four split packs' folders, like English's", () => {
  const allFr = ["quests", "fr.md", { section: "quests", lang: "frFR", pack: "all",
    version: "2.0.0", release: "quests-audio-frFR", slug: "spoken-quests-audio-frfr",
    name: "Spoken Quests Audio: French", manager: "true" }];
  const packs = loadPacks(tree([allFr]));
  const fr = findPack("quests", "frFR", "all", packs);
  assert.equal(fr.zip, "SpokenQuestsAudioAll_frFR-2.0.0.zip");
  assert.equal(fr.tag, "quests-audio-frFR/v2.0.0");
  assert.equal(fr.curseforge, null);
  assert.deepEqual(managerFolders(packs).map((p) => p.folder), [
    "SpokenQuestsAudioAlliance_frFR", "SpokenQuestsAudioHorde_frFR", "SpokenQuestsAudioShared_frFR", "SpokenQuestsAudioGossip_frFR",
  ]);
});

test("every language has the structure English has", () => {
  const packs = loadPacks();
  const shape = (lang) => packsFor(null, lang, packs).filter((p) => p.section === "quests").map((p) => `${p.pack} ${p.github} ${p.manager}`).sort();
  for (const lang of new Set(packs.map((p) => p.lang))) assert.deepEqual(shape(lang), shape("enUS"), lang);
});

test("English's all is a bundle of the four split packs' folders, zipped clear of the meta addon's name", () => {
  const allEn = ["quests", "en.md", { section: "quests", lang: "enUS", pack: "all",
    curseforge: "1660196", release: "quests-audio", slug: "spoken-audio-quests-all",
    name: "Spoken Quests Audio: All" }];
  const all = findPack("quests", "enUS", "all", loadPacks(tree([allEn])));
  assert.equal(all.folder, "SpokenQuestsAudioAll");
  assert.equal(all.release, "quests-audio");
  assert.equal(all.github, true);
  assert.deepEqual(all.bundles, ["SpokenQuestsAudioAlliance", "SpokenQuestsAudioHorde",
    "SpokenQuestsAudioShared", "SpokenQuestsAudioGossip"]);
  assert.equal(findPack("quests", "enUS", "horde", loadPacks(tree([hordeEn]))).bundles, null);
  assert.throws(() => loadPacks(tree([["quests", "en.md", { ...allEn[2], release: "quests-audio-all" }]])),
    /release should be quests-audio,/);
});

test("github: false keeps a pack off GitHub, and nothing else is accepted", () => {
  const packs = loadPacks(tree([["quests", "h.md", { ...hordeEn[2], github: "false" }], placesEn]));
  assert.equal(findPack("quests", "enUS", "horde", packs).github, false);
  assert.equal(findPack("places", "enUS", null, packs).github, true);
  assert.throws(() => loadPacks(tree([["quests", "h.md", { ...hordeEn[2], github: "true" }]])),
    /github may only be false/);
});

test("an acted overlay is the section's English folder plus Acted, and the language's code", () => {
  assert.equal(actedFolder("quests", "enUS"), "SpokenQuestsAudioActed");
  assert.equal(actedFolder("places", "deDE"), "SpokenPlacesAudioActed_deDE");
  assert.equal(actedFolder("readables", "ptBR"), "SpokenReadablesAudioActed_ptBR");
  assert.throws(() => actedFolder("places", "xxYY"));
});

test("manager: true puts a pack's folders on the manager channel", () => {
  const onChannel = ["places", "b.md", { ...placesMx[2], manager: "true" }];
  assert.deepEqual(managerFolders(loadPacks(tree([placesEn, onChannel]))),
    [{ folder: "SpokenPlacesAudio_esMX", section: "places", lang: "esMX" }]);
});

test("English's quests bundle puts its four folders on the channel", () => {
  const all = ["quests", "all.md", { section: "quests", lang: "enUS", pack: "all", release: "quests-audio",
    slug: "spoken-audio-quests", name: "Spoken Quests Audio", manager: "true" }];
  assert.deepEqual(managerFolders(loadPacks(tree([all]))).map((p) => p.folder), [
    "SpokenQuestsAudioAlliance", "SpokenQuestsAudioHorde", "SpokenQuestsAudioShared", "SpokenQuestsAudioGossip",
  ]);
});

test("manager may only be true", () => {
  assert.throws(() => loadPacks(tree([["places", "b.md", { ...placesMx[2], manager: "yes" }]])), /manager may only be true/);
});

test("every section names the oldest Spoken its packs need", () => {
  for (const section of SECTIONS) assert.match(MIN_SPOKEN[section], /^\d+\.\d+\.\d+$/);
});

test("the bosses pack is SpokenBossesAudio, and a language's is that plus its code", () => {
  assert.equal(englishFolder("bosses"), "SpokenBossesAudio");
  const en = ["bosses", "a.md", { section: "bosses", lang: "enUS", release: "bosses-audio",
    slug: "spoken-audio-bosses", name: "Spoken Audio: Bosses", manager: "true" }];
  const de = ["bosses", "b.md", { section: "bosses", lang: "deDE", version: "1.0.0",
    release: "bosses-audio-deDE", slug: "spoken-german-audio-bosses", name: "Spoken German Audio: Bosses" }];
  const packs = loadPacks(tree([en, de]));
  assert.equal(findPack("bosses", "enUS", null, packs).folder, "SpokenBossesAudio");
  const german = findPack("bosses", "deDE", null, packs);
  assert.equal(german.folder, "SpokenBossesAudio_deDE");
  assert.equal(german.tag, "bosses-audio-deDE/v1.0.0");
  assert.deepEqual(managerFolders(packs), [{ folder: "SpokenBossesAudio", section: "bosses", lang: "enUS" }]);
});

test("the stories pack waits for the Spoken that ships its module", () => {
  const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const needs = MIN_SPOKEN.stories;
  const page = loadPacks().find((pack) => pack.section === "stories").page;
  assert.ok(read(`publishers/${page}`).includes(`Spoken ${needs} or later`), `${page} names another Spoken than MIN_SPOKEN.stories, ${needs}`);
  if (/^for module in .*\bSpoken_Stories\b/m.test(read("scripts/spoken/package.sh"))) return;
  const version = /^## Version: (\S+)/m.exec(read("addons/Spoken/Spoken.toc"))[1];
  assert.ok(compareVersions(version, needs) < 0, `Spoken ${version} ships without Spoken_Stories: raise MIN_SPOKEN.stories past it`);
});

test("the stories pack is the Manager's alone, for the client its module loads on", () => {
  const packs = loadPacks().filter((pack) => pack.section === "stories");
  assert.deepEqual(packs.map((p) => [p.folder, p.lang, p.manager, p.github, p.curseforge ?? null]), [["SpokenStoriesAudio", "enUS", true, false, null]]);
  const interfaceLine = (folder) => /^## Interface:.*$/m.exec(readFileSync(new URL(`../../addons/${folder}/${folder}.toc`, import.meta.url), "utf8"))[0];
  assert.equal(interfaceLine("SpokenStoriesAudio"), interfaceLine("Spoken_Stories"));
});

test("the English bosses pack is its own CurseForge project, apart from the places pack", () => {
  const packs = loadPacks();
  const bosses = findPack("bosses", "enUS", null, packs);
  assert.equal(bosses.curseforge, "1780747");
  assert.notEqual(bosses.curseforge, findPack("places", "enUS", null, packs).curseforge);
});

test("inMeta: false keeps a pack on CurseForge out of its language's meta addon, and nothing else is accepted", () => {
  const pack = (key, extra = {}) => ["quests", `${key}.md`, { section: "quests", lang: "koKR", pack: key,
    version: "0.0.2", curseforge: "1", release: `quests-audio-${key}-koKR`,
    slug: `spoken-korean-audio-quests-${key}`, name: key, ...extra }];
  const meta = ["spoken", "all-kokr.md", { curseforge: "2", lang: "koKR", version: "1.1.0",
    slug: "spoken-korean", name: "Spoken: Korean" }];
  const dir = tree([pack("shared"), pack("horde", { inMeta: "false" }), meta]);
  assert.deepEqual(metaFor("koKR", loadPacks(dir), dir).dependencies,
    ["spoken", "spoken-korean-audio-quests-shared"]);
  assert.equal(findPack("quests", "koKR", "horde", loadPacks(dir)).curseforge, "1");
  assert.throws(() => loadPacks(tree([pack("horde", { inMeta: "true" })])), /inMeta may only be false/);
});

test("teamFolder suffixes English's folder with the language, then the team's slug", () => {
  assert.equal(teamFolder("SpokenPlacesAudio", "deDE", "stimmen"), "SpokenPlacesAudio_deDE_stimmen");
  assert.equal(teamFolder("SpokenPlacesAudio", "jaJP", null), "SpokenPlacesAudio_jaJP");
  assert.equal(teamFolder("SpokenPlacesAudio", "enUS", null), "SpokenPlacesAudio");
});

test("teamFolder refuses a slug or a code of the wrong shape", () => {
  assert.throws(() => teamFolder("SpokenPlacesAudio", "deDE", "Stimmen"), /slug/);
  assert.throws(() => teamFolder("SpokenPlacesAudio", "de", null), /language/);
  assert.throws(() => teamFolder("SpokenPlacesAudio", "deDE_x", null), /language/);
});

test("derivedFolders gives English's split quests folders for a new language", () => {
  assert.deepEqual(derivedFolders("quests", "jaJP", null), ["Alliance", "Horde", "Shared", "Gossip"].map((side) => ({
    folder: `SpokenQuestsAudio${side}_jaJP`, section: "quests", lang: "jaJP", english: `SpokenQuestsAudio${side}`,
  })));
  assert.deepEqual(derivedFolders("places", "deDE", "stimmen"),
    [{ folder: "SpokenPlacesAudio_deDE_stimmen", section: "places", lang: "deDE", english: "SpokenPlacesAudio" }]);
});

test("every folder the pages give today is unchanged and a valid id; a suffixed one is not legacy", () => {
  for (const pack of loadPacks()) {
    assert.equal(pack.folder, teamFolder(englishFolder(pack.section, pack.pack), pack.lang, null));
  }
  for (const { folder } of managerFolders()) {
    assert.match(folder, PACK_ID);
    assert.match(folder, LEGACY_PACK_ID);
  }
  assert.match("SpokenPlacesAudio_deDE_stimmen", PACK_ID);
  assert.doesNotMatch("SpokenPlacesAudio_deDE_stimmen", LEGACY_PACK_ID);
  assert.doesNotMatch("SpokenPlacesAudio_deDE_Stimmen", PACK_ID);
});

test("describeFolder reads a folder's section, side, language and slug back", () => {
  assert.deepEqual(describeFolder("SpokenPlacesAudio_deDE_stimmen"), { section: "places", pack: null, lang: "deDE", slug: "stimmen" });
  assert.deepEqual(describeFolder("SpokenQuestsAudioHorde_jaJP"), { section: "quests", pack: "horde", lang: "jaJP", slug: null });
  assert.deepEqual(describeFolder("SpokenBossesAudio"), { section: "bosses", pack: null, lang: "enUS", slug: null });
  assert.equal(describeFolder("SpokenPlacesAudioActed_deDE"), null);
  assert.equal(describeFolder("SpokenQuestsAudio"), null);
  for (const { folder, section, lang } of managerFolders()) {
    assert.deepEqual({ ...describeFolder(folder), pack: undefined }, { section, pack: undefined, lang, slug: null });
  }
});
