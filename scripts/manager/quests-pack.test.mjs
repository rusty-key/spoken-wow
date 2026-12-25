import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { packsFor } from "../lib/packs.mjs";
import { buildArgs, englishVersion, questsSteps } from "./quests-pack.mjs";
import { releasePlan } from "./release-pack.mjs";

test("English's version is the newest audio section of the changelog", () => {
  const changelog = "## 9.0.0\n\n## 2.3.0 — Spoken Quests Audio\n\n## 2.2.0 — Spoken Quests Audio\n";
  assert.equal(englishVersion(changelog), "2.3.0");
  assert.throws(() => englishVersion("## 9.0.0\n"), /no Spoken Quests Audio section/);
});

const plain = (lang) => ({
  id: "0b7e6a3c-1d2f-4a5b-8c9d-0e1f2a3b4c5d", slug: "x", name: "X", official: true, packName: "plain",
  language: { code: lang, name: "X", native: "X", client: true },
});
const pagePlan = (lang) => releasePlan("quests", lang, plain(lang));

test("English builds its four folders, each its own slice, under one version", () => {
  const builds = buildArgs("enUS", pagePlan("enUS"), { changelogVersion: "2.3.0", localeText: "/tmp/text.json.gz" });
  assert.deepEqual(builds.map(({ args }) => args[args.indexOf("--pack") + 1]).sort(), ["alliance", "gossip", "horde", "shared"]);
  for (const { folder, args } of builds) {
    assert.deepEqual(args, ["--module", folder, "--pack", args[args.indexOf("--pack") + 1], "--version", "2.3.0"]);
  }
});

test("every language builds English's four folders from their pages, its gossip text with Gossip", () => {
  for (const lang of ["deDE", "esES", "esMX", "frFR", "koKR", "ptBR", "ruRU", "zhCN", "zhTW"]) {
    const pages = packsFor("quests", lang);
    const builds = buildArgs(lang, pagePlan(lang), { localeText: "/tmp/text.json.gz", badge: false });
    assert.deepEqual(builds.map(({ folder }) => folder), ["Alliance", "Horde", "Shared", "Gossip"].map((side) => `SpokenQuestsAudio${side}_${lang}`));
    for (const { folder, args } of builds) {
      const page = pages.find((p) => p.folder === folder);
      assert.deepEqual(args, [
        "--module", folder,
        "--pack", page.pack,
        "--version", page.version,
        "--module-title", page.name,
        "--language", lang,
        ...(page.pack === "gossip" ? ["--locale-text", "/tmp/text.json.gz"] : []),
      ]);
    }
  }
});

const derived = (lang, toc) => ({
  folders: ["Alliance", "Horde", "Shared", "Gossip"].map((side) => ({
    folder: `SpokenQuestsAudio${side}_${lang}`, section: "quests", lang, pack: side.toLowerCase(), title: `T ${side}`,
    version: "1.0.0", team: { slug: "t", name: "T", official: false },
  })),
  toc,
  readmePage: null,
  badgeOptional: true,
});

test("a derived pack builds from its own titles and keys, wearing English's mark without a badge", () => {
  const builds = buildArgs("jaJP", derived("jaJP", { languageName: "Japanese", languageNative: "日本語" }), { badge: false });
  assert.deepEqual(builds[0].args, [
    "--module", "SpokenQuestsAudioAlliance_jaJP",
    "--pack", "alliance",
    "--version", "1.0.0",
    "--module-title", "T Alliance",
    "--language", "jaJP",
    "--icon-language", "enUS",
    "--toc-extra", "X-Spoken-LanguageName=Japanese",
    "--toc-extra", "X-Spoken-LanguageNative=日本語",
  ]);
});

test("a second team's derived pack keeps its language's badge and gossip text", () => {
  const builds = buildArgs("deDE", derived("deDE", { team: "stimmen", teamName: "Stimmen" }), { badge: true, localeText: "text.json.gz" });
  assert.deepEqual(builds[3].args, [
    "--module", "SpokenQuestsAudioGossip_deDE",
    "--pack", "gossip",
    "--version", "1.0.0",
    "--module-title", "T Gossip",
    "--language", "deDE",
    "--toc-extra", "X-Spoken-Team=stimmen",
    "--toc-extra", "X-Spoken-TeamName=Stimmen",
    "--locale-text", "text.json.gz",
  ]);
});

test("a language's release exports that language's ignore list before it builds", async () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  for (const lang of ["enUS", "koKR"]) {
    const calls = [];
    const run = (_tool, args) => calls.push(args);
    const steps = await questsSteps(lang, { root, plan: pagePlan(lang), run });
    await steps.find(([name]) => name === "export the ignore list")[1]();
    assert.deepEqual(calls, [["cli-main.py", "export-ignores", "--lang", lang]]);
  }
});

test("a Retail release exports to files of its own and builds from them, never Classic's committed ones", async () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const team = { ...plain("enUS"), slug: "stories", packName: "slug", game: "retail" };
  const calls = [];
  for (const [, step] of await questsSteps("enUS", { root, plan: releasePlan("quests", "enUS", team), run: (_tool, args) => calls.push(args) })) await step();
  const own = ["--corpus", `${root}build/quests/retail/enUS/corpus.json.gz`];
  const ignored = ["--ignored", `${root}build/quests/retail/enUS/ignored.json`];
  assert.deepEqual(calls[0], ["cli-main.py", "export-corpus", ...own]);
  assert.deepEqual(calls[1], ["cli-main.py", "export-ignores", "--lang", "enUS", ...ignored]);
  const builds = calls.filter(([, command]) => command === "build");
  assert.ok(builds.length > 0);
  for (const args of builds) for (const flags of [own, ignored]) assert.deepEqual(args.slice(args.indexOf(flags[0]), args.indexOf(flags[0]) + 2), flags);
});
