#!/usr/bin/env node
// One section and language onto the Manager channel, with no clips on this machine and no zip:
// pointers for the clips, the pack's generated files from the database, then the publish.
//
//   node scripts/manager/release.mjs <quests|places|readables|bosses|stories> <lang> [--team=<slug>] [--bump=patch|minor|major] [--auto-notes|--notes=<file>] [--icon=[<file>]] [--dry-run] [--allow-removals] [--stage-only] [--stage[=<file>]]
//
// --notes names a markdown file of what the release tells players, which every pack it changes
// carries on the channel for the Manager to show. --auto-notes lists the changes when no file is given.
//
// --icon names the team's icon file the release writes over the packs' own, as the site recorded
// it for the run; an empty --icon= ships the default. Without it, the icon the team has set now.
//
// --team names the team the release builds for, which the site passes; without it, the
// language's only team, and a language with several is refused. Every step reads that team's live clips (SPOKEN_RELEASE_TEAM,
// pipelines/lib/release-team.mjs).
//
// --stage publishes without listing: blobs and manifests go up, no index changes, and what a
// site owner's approval would list goes to <file> (dist/staged.json without one) for
// `cli.mjs promote`, with the takes the pack was built from (`takes`), which the site's review
// plays. The site stages every release of a team that is not official.
//
// DATABASE_URL names the database; a checkout's LOCAL_DB wins over it. The team and every step
// read that one database, so the takes a step looks up are the team's. The channel's keys come as
// for cli.mjs. Each step prints `==> step n/m`, then its own progress, and the last line says what
// came of it: `==> released <version>`, `==> staged <version>` or `==> nothing changed`.
import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

import { loadEnv } from "../../pipelines/lib/env.mjs";
import { parseFrontmatter, forStore } from "../lib/frontmatter.mjs";
import { PUBLISHERS_DIR } from "../lib/packs.mjs";
import { errorText, publishFromEnv } from "./channel.mjs";
import { shippedGuids, writeDeveloperList } from "./developers.mjs";
import { applyIcon, teamIcon } from "./pack-icon.mjs";
import { BUMPS } from "./pack-version.mjs";
import { questsSteps } from "./quests-pack.mjs";
import { needsTeamReleases, releasePlan } from "./release-pack.mjs";
import { NOTES_MAX } from "./release-notes.mjs";
import { languageNames, liveActors, releaseTeam } from "./release-team.mjs";
import { stagePack, stagedWithTakes } from "./stage-pack.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const LOOKUPS = {
  places: () => [
    ["export manifest", "pipelines/places/tools/voice/export-manifest.mjs"],
    ["lookup", "pipelines/places/tools/voice/build-lookup.mjs"],
    ["validate", "pipelines/places/tools/voice/validate-audio.mjs"],
  ],
  bosses: (lang) => [
    ["lookup", "pipelines/places/tools/bosses/build-lookup.mjs", "--lang", lang],
    ["validate", "pipelines/places/tools/bosses/validate-audio.mjs", "--lang", lang],
  ],
  stories: (lang) => [["lookup", "pipelines/places/tools/stories/build-lookup.mjs", "--lang", lang]],
  readables: (lang) => [["lookup", "pipelines/readables/tools/build-lookup.mjs", `--lang=${lang}`]],
};

const [section, lang, ...flags] = process.argv.slice(2);
const quests = section === "quests";
const bump = flags.find((flag) => flag.startsWith("--bump="))?.slice("--bump=".length) ?? "patch";
if ((!quests && !LOOKUPS[section]) || !/^[a-z]{2}[A-Z]{2}$/.test(lang ?? "") || !BUMPS.includes(bump)) {
  console.error("usage: release.mjs <quests|places|readables|bosses|stories> <lang> [--team=<slug>] [--bump=patch|minor|major] [--auto-notes|--notes=<file>] [--icon=[<file>]] [--dry-run] [--allow-removals] [--stage-only] [--stage[=<file>]]");
  process.exit(2);
}
const stageOnly = flags.includes("--stage-only");
const stageFlag = flags.find((flag) => flag === "--stage" || flag.startsWith("--stage="));
const stagedFile = stageFlag ? stageFlag.slice("--stage=".length) || join(ROOT, "dist", "staged.json") : null;
const teamSlug = flags.find((flag) => flag.startsWith("--team="))?.slice("--team=".length) || null;
const notesFile = flags.find((flag) => flag.startsWith("--notes="))?.slice("--notes=".length) || null;
const iconFlag = flags.find((flag) => flag.startsWith("--icon="))?.slice("--icon=".length);
// What the clip pointers were made from, for a staged release's review.
const selectionFile = join(ROOT, "dist", "selected-takes.json");

/**
 * The team and language the release builds for (a voice actor team with the actors its pack
 * credits), every language's names, and the characters and icon the team ships, read before any
 * step runs.
 */
async function readTeam() {
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const team = await releaseTeam(db, lang, teamSlug);
    return {
      team: team.kind === "va" ? { ...team, actors: await liveActors(db, section, lang, team.id) } : team,
      languages: await languageNames(db),
      developers: await shippedGuids(db, team),
      icon: iconFlag === undefined ? await teamIcon(db, team.id, lang, section) : iconFlag ? await readFile(iconFlag) : null,
    };
  } finally {
    await db.end();
  }
}

function run(command, args, { cwd, env, label }) {
  const { status, error } = spawnSync(command, args, { cwd, env: { ...process.env, ...env }, stdio: "inherit" });
  if (error) throw error;
  if (status !== 0) throw new Error(`${label} exited ${status}`);
}

function runNode(script, args = [], extra = {}) {
  const env = { SPOKEN_CLIP_POINTERS: "1", SPOKEN_PLACES_LANG: lang, ...extra };
  run(process.execPath, [join(ROOT, script), ...args], { cwd: ROOT, env, label: script });
}

function soundSteps(plan) {
  return [
    ...LOOKUPS[section](lang).map(([name, script, ...args]) => [name, () => runNode(script, args)]),
    ["the pack's folder", async () => {
      const staged = await stagePack(section, lang, { root: ROOT, plan, readme: await readmeOf(plan) });
      console.log(`${staged.folder} ${staged.version}`);
    }],
  ];
}

async function readmeOf({ readmePage }) {
  if (readmePage === null) return null;
  const page = parseFrontmatter(await readFile(join(PUBLISHERS_DIR, readmePage), "utf8"), readmePage);
  return forStore(page.body, "curseforge");
}

try {
  await loadEnv();
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  if (!process.env.SPOKEN_ARCHIVE_URL) throw new Error("SPOKEN_ARCHIVE_URL is not set");
  // Some steps read LOCAL_DB and some DATABASE_URL: each names the one database, which every step
  // inherits, so the team read here is the one whose takes they look up.
  process.env.LOCAL_DB = process.env.DATABASE_URL = process.env.LOCAL_DB || process.env.DATABASE_URL;
  // Read before any step, so a missing file fails the release before it builds anything.
  const notes = notesFile ? (await readFile(notesFile, "utf8")).trim() || null : null;
  // The Manager drops longer notes, so no player would see them.
  if (notes && notes.length > NOTES_MAX) throw new Error(`the notes run to ${notes.length} characters; the most is ${NOTES_MAX}`);
  const { team, languages, developers, icon } = await readTeam();
  const plan = releasePlan(section, lang, team);
  // Only where the site has opened team releases (docs/platform/TEAMS.md, *Releases*) does a
  // release build a pack the Manager labels with its team.
  if (needsTeamReleases(plan) && process.env.SPOKEN_TEAM_RELEASES !== "1") {
    throw new Error("team releases are not open here: set SPOKEN_TEAM_RELEASES=1 in app.env to open them");
  }
  // Every step this runs inherits it, so each reads this team's live clips.
  process.env.SPOKEN_RELEASE_TEAM = team.id;
  const build = quests ? await questsSteps(lang, { root: ROOT, plan, run }) : soundSteps(plan);

  const dryRun = flags.includes("--dry-run");
  let published = null;
  const steps = [
    ["developer list", async () => {
      // Every build step after this copies it into the pack it builds.
      process.env.SPOKEN_DEVELOPER_LIST = await writeDeveloperList({ root: ROOT, guids: developers, out: join(ROOT, "build", "Developers.lua") });
    }],
    ["clip pointers", async () => {
      await rm(selectionFile, { force: true });
      await mkdir(dirname(selectionFile), { recursive: true });
      runNode("scripts/audio/sounds.mjs", [`--lang=${lang}`, section], { SPOKEN_SELECTED_TAKES: selectionFile });
    }],
    ...build,
    ...(icon ? [["the team's icon", () => applyIcon(join(ROOT, "dist"), plan.folders.map((f) => f.folder), icon)]] : []),
    ...(stageOnly ? [] : [["publish", async () => {
      published = await publishFromEnv({
        packs: plan.folders,
        languages,
        notes,
        autoNotes: flags.includes("--auto-notes"),
        distDir: join(ROOT, "dist"),
        cache: new Map(),
        bump,
        dryRun,
        stage: Boolean(stagedFile),
        // Archiving a story or switching a teller off takes a large share of so small a pack, and
        // its lookup already fails on a build that came up short.
        allowRemovals: section === "stories" || flags.includes("--allow-removals"),
        ...(process.env.SPOKEN_PACK_DIFF ? { reportPath: process.env.SPOKEN_PACK_DIFF } : {}),
      });
    }]]),
  ];
  for (const [i, [name, work]] of steps.entries()) {
    console.log(`==> step ${i + 1}/${steps.length}: ${name}`);
    await work();
  }
  const staged = published?.staged ? Object.keys(published.staged.packs) : [];
  if (staged.length > 0 && !dryRun) {
    await writeFile(stagedFile, `${JSON.stringify(await stagedWithTakes(published.staged, selectionFile), null, 2)}\n`);
    console.log(`==> staged${published.version ? ` ${published.version}` : ""}: ${staged.join(", ")}`);
  } else if (published?.version) console.log(`==> ${dryRun ? "would release" : "released"} ${published.version}: ${published.changed.join(", ")}`);
  else if (published) console.log("==> nothing changed: nothing was released");
  else console.log("==> done");
} catch (error) {
  console.error(errorText(error));
  process.exit(1);
}
