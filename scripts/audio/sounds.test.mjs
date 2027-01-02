// Needs DATABASE_URL naming a migrated test database (spoken_ci_pin), as an owner that bypasses
// row-level security; skipped without one.
//
// A language with two teams, each holding a live take of the same line: a release's listing
// holds its own team's take alone, and a build outside a release the plain packs' team's.
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import { readPieceLengths, writePieceLengths } from "../../pipelines/lib/pieces.mjs";
import { seedDatabase } from "../../pipelines/lib/test-db.mjs";
import { cacheSuffix } from "../lib/encodings.mjs";

const SOUNDS = join(dirname(fileURLToPath(import.meta.url)), "sounds.mjs");
const seed = seedDatabase();
const skip = seed ? false : "DATABASE_URL is not set";
const A_SHA = "a".repeat(64);
const B_SHA = "b".repeat(64);
const C_SHA = "c".repeat(64);
const OGG_SHA = "e".repeat(64);
const R_SHA = "9".repeat(64);
const OLD_SHA = "8".repeat(64);
const GONE_SHA = "7".repeat(64);
const ROOT = join(dirname(SOUNDS), "../..");
let lang;
let a;
let b;
let actors;

before(() => {
  if (!seed) return;
  const { sql, lit } = seed;
  lang = seed.language();
  a = seed.team(lang);
  b = seed.team(lang, { packName: "slug" });
  actors = seed.team(lang, { packName: "slug", kind: "va" });
  seed.onCleanup(`delete from "entity_name" where "lang" = ${lit(lang)}`);
  seed.onCleanup(`delete from "quest_line" where "lang" = ${lit(lang)}`);

  // And the voice actors' newest recording of it, an older one and a newer one removed beside it.
  const both = (take) => {
    seed.take({ ...take, team: a.id, sha256: A_SHA });
    seed.take({ ...take, team: b.id, sha256: B_SHA });
    seed.recording({ ...take, team: actors.id, sha256: OLD_SHA, credit: "Old", version: 1 });
    seed.recording({ ...take, team: actors.id, sha256: R_SHA, credit: "Ada", version: 2 });
    seed.recording({ ...take, team: actors.id, sha256: GONE_SHA, credit: "Gone", version: 3, deleted: true });
  };
  both({ source: "readables", lang, file: "b-1", lineId: "b:1" });

  // A quests take ships only when a current line names its file.
  const fileName = `xq-${randomInt(1e9)}`;
  sql(`insert into "quest_line" ("lineId", "lang", "version", "isCurrent", "origin", "source", "fileName", "text", "originalText")
       values ('q:1:accept', ${lit(lang)}, 1, true, 'extracted', 'quest', ${lit(fileName)}, 'Hi.', 'Hi.')`);
  both({ source: "quests", lang, file: `quests/${fileName}.mp3`, lineId: "q:1:accept" });

  // A boss take ships only for a boss that is not retired.
  const map = 900_000_000 + randomInt(1e8);
  sql(`insert into "boss_instance" ("map", "kind", "zone", "position") values (${map}, 'dungeon', 1, 1)`);
  sql(`insert into "boss" ("id", "map", "key", "position", "encounterIds") values (${map}, ${map}, 'boss', 1, '{}')`);
  seed.onCleanup(`delete from "boss_instance" where "map" = ${map}`);
  seed.onCleanup(`delete from "boss" where "map" = ${map}`);
  both({ source: "bosses", lang, file: `boss-${map}`, lineId: `boss:${map}:boss` });
});

after(() => seed?.cleanup());

/** The Ogg a release ships for a take, as the site records it when the take is committed. */
function encoded(source, sha256) {
  seed.sql(`insert into "take_encoding" ("source", "sha256", "profile", "encodedSha256", "bytes", "durationSec")
       values (${seed.lit(source)}, ${seed.lit(sha256)}, 'ogg-q0-44k', ${seed.lit(OGG_SHA)}, 7, 1.4)
       on conflict do nothing`);
  seed.onCleanup(`delete from "take_encoding" where "source" = ${seed.lit(source)} and "sha256" = ${seed.lit(sha256)}`);
}

function removeBuild(section) {
  rmSync(join(ROOT, "build", section, lang), { recursive: true, force: true });
  // And the folders above it, when this made them.
  for (const dir of [join(ROOT, "build", section), join(ROOT, "build")]) {
    try {
      rmdirSync(dir);
    } catch {
      break;
    }
  }
}

function listing(section, team) {
  const env = { PATH: process.env.PATH, LOCAL_DB: seed.url, SPOKEN_ARCHIVE_URL: "https://archive.invalid/" };
  if (team) env.SPOKEN_RELEASE_TEAM = team.id;
  return execFileSync(process.execPath, [SOUNDS, "--list", `--lang=${lang}`, section], { env, encoding: "utf8" }).trim().split("\n");
}

for (const section of ["readables", "quests", "bosses"]) {
  test(`a slug team's ${section} release lists its own take, not the plain team's`, { skip }, () => {
    assert.deepEqual(listing(section, b), [`blobs/takes/${B_SHA}`]);
  });

  test(`a ${section} build outside a release lists the plain team's take`, { skip }, () => {
    assert.deepEqual(listing(section, null), [`blobs/takes/${A_SHA}`]);
  });

  test(`a voice actor team's ${section} release lists its newest recording not removed`, { skip }, () => {
    assert.deepEqual(listing(section, actors), [`blobs/recordings/${R_SHA}`]);
  });
}

test("a stories release holds the clips current stories have, each as one file", { skip }, () => {
  const { sql, lit } = seed;
  const story = `s${randomInt(1e9)}`;
  const gone = `${story}-gone`;
  const line = (id, text) => ({ id, ...text });
  const doc = { title: "T", teller: "horde", parts: [{ title: "P", lines: [line("aaaaaaaa", { say: "One. Two." }), line("bbbbbbbb", { emote: "nods." })] }] };
  for (const [id, archived] of [[story, "null"], [gone, "now()"]]) {
    sql(`insert into "story" ("id", "archivedAt") values (${lit(id)}, ${archived})`);
    sql(`insert into "story_version" ("storyId", "lang", "version", "isCurrent", "doc", "origin")
         values (${lit(id)}, 'enUS', 1, true, ${lit(JSON.stringify(doc))}, 'uploaded')`);
    seed.onCleanup(`delete from "story" where "id" = ${lit(id)}`);
    seed.onCleanup(`delete from "story_version" where "storyId" = ${lit(id)}`);
  }
  const take = (sha256, id, key, teller) =>
    seed.take({ source: "stories", lang, team: b.id, sha256, file: `${id}/${key}-${teller}`, lineId: `st:${id}:${key}:${teller}` });
  take(A_SHA, story, "aaaaaaaa", "orc-male");
  take(B_SHA, story, "aaaaaaaa", "human-male"); // the other side
  take(C_SHA, story, "bbbbbbbb", "orc-male"); // an emote now
  take(R_SHA, story, "cccccccc", "orc-male"); // cut from the story
  take(OLD_SHA, gone, "aaaaaaaa", "orc-male"); // archived
  assert.deepEqual(listing("stories", b), [`blobs/takes/${A_SHA}`]);
});

test("a voice actor team's release points each recorded line at its recording's Ogg", { skip }, async () => {
  const archive = createServer((_request, response) => response.writeHead(200, { "content-length": "10" }).end());
  await new Promise((resolve) => archive.listen(0, "127.0.0.1", resolve));
  const selected = join(mkdtempSync(join(tmpdir(), "selected-")), "takes.json");
  encoded("readables", R_SHA);
  try {
    const env = {
      PATH: process.env.PATH, LOCAL_DB: seed.url, SPOKEN_CLIP_POINTERS: "1", SPOKEN_RELEASE_TEAM: actors.id,
      SPOKEN_ARCHIVE_URL: `http://127.0.0.1:${archive.address().port}/`, SPOKEN_SELECTED_TAKES: selected,
    };
    await promisify(execFile)(process.execPath, [SOUNDS, `--lang=${lang}`, "readables"], { env });
    assert.deepEqual(JSON.parse(readFileSync(selected, "utf8")), { "b-1": { version: 2, sha256: R_SHA } });
    const sounds = join(ROOT, "build", "readables", lang, "Sounds");
    assert.equal(readFileSync(join(sounds, "b-1.ogg"), "utf8"), `spoken-clip-pointer encodings/${OGG_SHA} 7\n`);
  } finally {
    archive.close();
    removeBuild("readables");
  }
});

test("a release whose recordings are in a team's own bucket needs a site's archive route", { skip }, async () => {
  const { sql, lit } = seed;
  const [backend] = sql(`insert into "storage_backend" ("teamId", "label", "provider", "endpoint", "bucket", "accessKeyId", "secretSealed")
    values (${lit(actors.id)}, 'test', 'r2', 'https://bucket.invalid', 'team-test', 'key', 'sealed') returning "id"`)[0];
  sql(`insert into "archive_object" ("prefix", "sha256", "backendId", "teamId") values ('recordings', ${lit(R_SHA)}, ${lit(backend)}, ${lit(actors.id)})`);
  encoded("readables", R_SHA);
  const env = {
    PATH: process.env.PATH, LOCAL_DB: seed.url, SPOKEN_CLIP_POINTERS: "1", SPOKEN_RELEASE_TEAM: actors.id,
    SPOKEN_ARCHIVE_URL: "https://archive.invalid/",
  };
  try {
    await assert.rejects(
      promisify(execFile)(process.execPath, [SOUNDS, `--lang=${lang}`, "readables"], { env }),
      (error) => /kept in their team's own bucket/.test(error.stderr),
    );
  } finally {
    sql(`delete from "archive_object" where "backendId" = ${lit(backend)}`);
    sql(`delete from "storage_backend" where "id" = ${lit(backend)}`);
    removeBuild("readables");
  }
});

test("a release stops, before it makes a folder, on a line that tells the voice how to speak", { skip }, () => {
  const id = `b:${randomInt(1e9, 2e9)}`;
  seed.onCleanup(`delete from "book_line" where "lineId" = ${seed.lit(id)}`);
  seed.onCleanup(`delete from "book_page" where "lineId" = ${seed.lit(id)}`);
  seed.sql(`insert into "book_page" ("lineId", "pageTextId", "bookId", "pageNumber", "material")
            values (${seed.lit(id)}, ${id.slice(2)}, ${seed.lit(id.slice(2))}, 1, 0)`);
  seed.sql(`insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "pageId", "bookId", "pageNumber", "pageCount", "title", "material", "text")
            values (${seed.lit(id)}, ${seed.lit(lang)}, 1, true, 'edited', 1, 1, 1, 1, 'Xq', 0, '[calmo] Andate.')`);
  const run = spawnSync(process.execPath, [SOUNDS, `--lang=${lang}`, "readables"], {
    env: { PATH: process.env.PATH, LOCAL_DB: seed.url, SPOKEN_ARCHIVE_URL: "https://archive.invalid/" }, encoding: "utf8",
  });
  seed.sql(`update "book_line" set "isCurrent" = false where "lineId" = ${seed.lit(id)}`);
  assert.equal(run.status, 1);
  assert.match(run.stderr, new RegExp(`${id}: \\[calmo\\]`));
  assert.equal(existsSync(join(ROOT, "build", "readables", lang, "Sounds")), false);
});

test("a release's pointers record the takes they hold, by version and hash", { skip }, async () => {
  // The archive's address, answering every take's size, as the bucket would.
  const archive = createServer((_request, response) => response.writeHead(200, { "content-length": "10" }).end());
  await new Promise((resolve) => archive.listen(0, "127.0.0.1", resolve));
  const selected = join(mkdtempSync(join(tmpdir(), "selected-")), "takes.json");
  seed.take({ source: "readables", lang, file: "b-2", lineId: "b:2", team: b.id, sha256: C_SHA, version: 4 });
  encoded("readables", B_SHA);
  encoded("readables", C_SHA);
  try {
    const env = {
      PATH: process.env.PATH, LOCAL_DB: seed.url, SPOKEN_CLIP_POINTERS: "1", SPOKEN_RELEASE_TEAM: b.id,
      SPOKEN_ARCHIVE_URL: `http://127.0.0.1:${archive.address().port}/`, SPOKEN_SELECTED_TAKES: selected,
    };
    await promisify(execFile)(process.execPath, [SOUNDS, `--lang=${lang}`, "readables"], { env });
    assert.deepEqual(JSON.parse(readFileSync(selected, "utf8")), {
      "b-1": { version: 1, sha256: B_SHA },
      "b-2": { version: 4, sha256: C_SHA },
    });
    // The pack ships the take's Ogg, and nothing beside the clips that would ship with them.
    const sounds = join(ROOT, "build", "readables", lang, "Sounds");
    assert.equal(readFileSync(join(sounds, "b-1.ogg"), "utf8"), `spoken-clip-pointer encodings/${OGG_SHA} 7\n`);
    assert.deepEqual(readdirSync(sounds).sort(), [".from-takes", "b-1.ogg", "b-2.ogg"]);
  } finally {
    archive.close();
    seed.sql(`delete from "take" where "lang" = ${seed.lit(lang)} and "file" = 'b-2'`);
    removeBuild("readables");
  }
});

test("a take whose voice has effects ships the Ogg made with them, and a local build is told to make it", { skip }, async () => {
  const { sql, lit } = seed;
  const effects = "lowshelf=120:-1.5";
  const key = `ogg-q0-44k+${effects}`;
  const [spoken, wet] = ["5".repeat(64), "6".repeat(64)];
  const fileName = `xq-${randomInt(1e9)}`;
  const history = mkdtempSync(join(tmpdir(), "history-"));
  sql(`insert into "quest_line" ("lineId", "lang", "version", "isCurrent", "origin", "source", "fileName", "text", "originalText")
       values ('q:2:accept', ${lit(lang)}, 1, true, 'extracted', 'quest', ${lit(fileName)}, 'Hi.', 'Hi.')`);
  seed.take({ source: "quests", lang, file: `quests/${fileName}.mp3`, lineId: "q:2:accept", team: b.id, sha256: spoken, origin: "generated", voice: "scourge-male-dark" });
  sql(`insert into "voice_effect" ("teamId", "lang", "key", "effects") values (${lit(b.id)}, ${lit(lang)}, 'scourge', ${lit(effects)})`);
  encoded("quests", B_SHA);
  encoded("quests", spoken);
  sql(`insert into "take_encoding" ("source", "sha256", "profile", "encodedSha256", "bytes", "durationSec")
       values ('quests', ${lit(spoken)}, ${lit(key)}, ${lit(wet)}, 9, 2.5)`);
  const env = {
    PATH: process.env.PATH, LOCAL_DB: seed.url, SPOKEN_RELEASE_TEAM: b.id, SPOKEN_ARCHIVE_URL: "https://archive.invalid/", SPOKEN_QUESTS_AUDIO_HISTORY: history,
  };
  const store = join(ROOT, "build", "quests", lang, "audio");
  const run = (more) => promisify(execFile)(process.execPath, [SOUNDS, `--lang=${lang}`, "quests"], { env: { ...env, ...more } });
  try {
    await run({ SPOKEN_CLIP_POINTERS: "1" });
    assert.equal(readFileSync(join(store, "quests", `${fileName}.ogg`), "utf8"), `spoken-clip-pointer encodings/${wet} 9\n`);
    assert.equal(JSON.parse(readFileSync(join(store, "durations.json"), "utf8"))[`quests/${fileName}`], 2.5);

    mkdirSync(join(history, "blobs", "takes"), { recursive: true });
    for (const sha of [B_SHA, spoken]) writeFileSync(join(history, "blobs", "takes", sha), "master");
    await run({});
    assert.equal(readFileSync(join(store, "voice-effects.tsv"), "utf8"), `quests/${fileName}.mp3\t${cacheSuffix(key)}\t${key}\n`);
  } finally {
    sql(`delete from "voice_effect" where "lang" = ${lit(lang)}`);
    sql(`delete from "take_encoding" where "source" = 'quests' and "sha256" in (${lit(B_SHA)}, ${lit(spoken)})`);
    sql(`delete from "take" where "lang" = ${lit(lang)} and "file" = ${lit(`quests/${fileName}.mp3`)}`);
    sql(`delete from "quest_line" where "lang" = ${lit(lang)} and "lineId" = 'q:2:accept'`);
    rmSync(history, { recursive: true, force: true });
    removeBuild("quests");
  }
});

const encoders = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    execFileSync("oggenc", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

test("a build outside a release encodes each readables master into the pack's Ogg", { skip: skip || (!encoders && "needs ffmpeg and oggenc") }, async () => {
  const history = mkdtempSync(join(tmpdir(), "history-"));
  const master = join(history, "blobs", "takes", A_SHA);
  mkdirSync(dirname(master), { recursive: true });
  execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-f", "mp3", master]);
  const cached = join(ROOT, "pipelines", "readables", "audio-transcoded", "ogg-q0-44k", `${A_SHA}.ogg`);
  try {
    const env = {
      PATH: process.env.PATH, HOME: process.env.HOME, LOCAL_DB: seed.url, SPOKEN_ARCHIVE_URL: "https://archive.invalid/",
      SPOKEN_READABLES_AUDIO_HISTORY: history,
    };
    await promisify(execFile)(process.execPath, [SOUNDS, `--lang=${lang}`, "readables"], { env });
    const clip = readFileSync(join(ROOT, "build", "readables", lang, "Sounds", "b-1.ogg"));
    assert.equal(clip.subarray(0, 4).toString("latin1"), "OggS");
    assert.deepEqual(readFileSync(cached), clip);
  } finally {
    rmSync(history, { recursive: true, force: true });
    rmSync(cached, { force: true });
    removeBuild("readables");
  }
});

for (const section of ["readables", "bosses"]) {
  test(`a ${section} release stops on a live take that has no Ogg`, { skip }, async () => {
    const env = {
      PATH: process.env.PATH, LOCAL_DB: seed.url, SPOKEN_CLIP_POINTERS: "1", SPOKEN_RELEASE_TEAM: a.id,
      SPOKEN_ARCHIVE_URL: "https://archive.invalid/",
    };
    try {
      await assert.rejects(
        promisify(execFile)(process.execPath, [SOUNDS, `--lang=${lang}`, section], { env }),
        (error) => /live takes have no Ogg in take_encoding/.test(error.stderr),
      );
    } finally {
      removeBuild(section);
    }
  });
}

test("a release whose takes are in a team's own bucket needs a site's archive route", { skip }, async () => {
  const { sql, lit } = seed;
  const [backend] = sql(`insert into "storage_backend" ("teamId", "label", "provider", "endpoint", "bucket", "accessKeyId", "secretSealed")
    values (${lit(b.id)}, 'test', 'r2', 'https://bucket.invalid', 'team-test', 'key', 'sealed') returning "id"`)[0];
  sql(`insert into "archive_object" ("prefix", "sha256", "backendId", "teamId") values ('takes', ${lit(B_SHA)}, ${lit(backend)}, ${lit(b.id)})`);
  const archive = createServer((_request, response) => response.writeHead(200, { "content-length": "10" }).end());
  await new Promise((resolve) => archive.listen(0, "127.0.0.1", resolve));
  encoded("readables", B_SHA);
  const build = (base) => {
    const env = {
      PATH: process.env.PATH, LOCAL_DB: seed.url, SPOKEN_CLIP_POINTERS: "1", SPOKEN_RELEASE_TEAM: b.id, SPOKEN_ARCHIVE_URL: base,
    };
    return promisify(execFile)(process.execPath, [SOUNDS, `--lang=${lang}`, "readables"], { env });
  };
  try {
    const site = `http://127.0.0.1:${archive.address().port}`;
    await assert.rejects(build(`${site}/`), (error) => /kept in their team's own bucket.*\/api\/archive\//s.test(error.stderr));
    await build(`${site}/api/archive/`);
  } finally {
    archive.close();
    sql(`delete from "archive_object" where "backendId" = ${lit(backend)}`);
    sql(`delete from "storage_backend" where "id" = ${lit(backend)}`);
    removeBuild("readables");
  }
});

test("a release ships a quests line cut into pieces as a folder of pointers, and SPOKEN_PIECES=0 ships it whole", { skip }, async () => {
  const { sql, lit } = seed;
  const encoded = "d".repeat(64);
  const [first, second] = ["e".repeat(64), "f".repeat(64)];
  sql(`insert into "take_encoding" ("source", "sha256", "profile", "encodedSha256", "bytes", "durationSec")
       values ('quests', ${lit(B_SHA)}, 'ogg-q0-44k', ${lit(encoded)}, 10, 9)`);
  sql(`insert into "take_pieces" ("source", "sha256", "profile", "method", "encodedSha256s", "bytes", "lengthsSec")
       values ('quests', ${lit(B_SHA)}, 'ogg-q0-44k', 'times', array[${lit(first)}, ${lit(second)}], '{6, 4}', '{5.25, 3.75}')`);
  const archive = createServer((_request, response) => response.writeHead(200, { "content-length": "10" }).end());
  await new Promise((resolve) => archive.listen(0, "127.0.0.1", resolve));
  const out = join(ROOT, "build", "quests", lang, "audio");
  const build = (whole) => {
    const env = {
      PATH: process.env.PATH, LOCAL_DB: seed.url, SPOKEN_CLIP_POINTERS: "1", SPOKEN_RELEASE_TEAM: b.id,
      SPOKEN_ARCHIVE_URL: `http://127.0.0.1:${archive.address().port}/`, ...(whole ? { SPOKEN_PIECES: "0" } : {}),
    };
    return promisify(execFile)(process.execPath, [SOUNDS, `--lang=${lang}`, "quests"], { env });
  };
  try {
    await build(true);
    const [stem] = Object.keys(JSON.parse(readFileSync(join(out, "durations.json"), "utf8")));
    assert.match(readFileSync(join(out, `${stem}.ogg`), "utf8"), new RegExp(`encodings/${encoded} 10`));
    assert.throws(() => readFileSync(join(out, "pieces.json")), "no pieces when turned off");

    await build(false);
    assert.throws(() => readFileSync(join(out, `${stem}.ogg`)), "the line's file is a folder");
    assert.match(readFileSync(join(out, stem, "01.ogg"), "utf8"), new RegExp(`encodings/${first} 6`));
    assert.match(readFileSync(join(out, stem, "02.ogg"), "utf8"), new RegExp(`encodings/${second} 4`));
    assert.deepEqual(JSON.parse(readFileSync(join(out, "pieces.json"), "utf8")), { [stem]: "5.25 3.75" });
    assert.deepEqual(JSON.parse(readFileSync(join(out, "durations.json"), "utf8")), { [stem]: 9 });
  } finally {
    archive.close();
    sql(`delete from "take_pieces" where "sha256" = ${lit(B_SHA)}`);
    sql(`delete from "take_encoding" where "sha256" = ${lit(B_SHA)}`);
    rmSync(join(ROOT, "build", "quests", lang), { recursive: true, force: true });
    for (const dir of [join(ROOT, "build", "quests"), join(ROOT, "build")]) {
      try {
        rmdirSync(dir);
      } catch {
        break;
      }
    }
  }
});

test("a bark ships whole though its take was cut, as the addon plays its one file", { skip }, async () => {
  const { sql, lit } = seed;
  const [sha, whole] = ["3".repeat(64), "4".repeat(64)];
  const gameFile = 900_000_000 + randomInt(1e8);
  const [[race, gender, flavor, voice]] = sql(`select "race", "gender", "flavor", "voice_for"("race", "gender", "flavor") from "flavor"
       where "voice_for"("race", "gender", "flavor") is not null limit 1`);
  const stem = `barks/n${gameFile}-${voice}`;
  sql(`insert into "npc_bark" ("gameFile", "race", "gender", "flavor", "kind", "lang", "version", "isCurrent", "origin", "text")
       values (${gameFile}, ${lit(race)}, ${lit(gender)}, ${lit(flavor)}, 'greeting', ${lit(lang)}, 1, true, 'extracted', 'Hi. You.')`);
  seed.take({ team: b.id, source: "quests", lang, file: `${stem}.mp3`, lineId: `n:${gameFile}:${race}-${gender}-${flavor}`, sha256: sha });
  sql(`insert into "take_encoding" ("source", "sha256", "profile", "encodedSha256", "bytes", "durationSec")
       values ('quests', ${lit(B_SHA)}, 'ogg-q0-44k', ${lit(OGG_SHA)}, 7, 1.4), ('quests', ${lit(sha)}, 'ogg-q0-44k', ${lit(whole)}, 9, 2)`);
  sql(`insert into "take_pieces" ("source", "sha256", "profile", "method", "encodedSha256s", "bytes", "lengthsSec")
       values ('quests', ${lit(sha)}, 'ogg-q0-44k', 'pauses', array[${lit("5".repeat(64))}, ${lit("6".repeat(64))}], '{4, 5}', '{1, 1}')`);
  const out = join(ROOT, "build", "quests", lang, "audio");
  const env = { PATH: process.env.PATH, LOCAL_DB: seed.url, SPOKEN_CLIP_POINTERS: "1", SPOKEN_RELEASE_TEAM: b.id, SPOKEN_ARCHIVE_URL: "https://archive.invalid/" };
  try {
    await promisify(execFile)(process.execPath, [SOUNDS, `--lang=${lang}`, "quests"], { env });
    assert.equal(readFileSync(join(out, `${stem}.ogg`), "utf8"), `spoken-clip-pointer encodings/${whole} 9\n`);
  } finally {
    sql(`delete from "npc_bark" where "gameFile" = ${gameFile}`);
    sql(`delete from "take" where "sha256" = ${lit(sha)}`);
    sql(`delete from "take_pieces" where "sha256" = ${lit(sha)}`);
    sql(`delete from "take_encoding" where "sha256" in (${lit(sha)}, ${lit(B_SHA)})`);
    removeBuild("quests");
  }
});

test("a readables page cut into pieces ships as a folder, its lengths beside the pack", { skip }, async () => {
  const { sql, lit } = seed;
  const [first, second] = ["1".repeat(64), "2".repeat(64)];
  encoded("readables", B_SHA);
  sql(`insert into "take_pieces" ("source", "sha256", "profile", "method", "encodedSha256s", "bytes", "lengthsSec")
       values ('readables', ${lit(B_SHA)}, 'ogg-q0-44k', 'pauses', array[${lit(first)}, ${lit(second)}], '{4, 3}', '{1, 0.4}')`);
  const archive = createServer((_request, response) => response.writeHead(200, { "content-length": "10" }).end());
  await new Promise((resolve) => archive.listen(0, "127.0.0.1", resolve));
  const sounds = join(ROOT, "build", "readables", lang, "Sounds");
  try {
    const env = {
      PATH: process.env.PATH, LOCAL_DB: seed.url, SPOKEN_CLIP_POINTERS: "1", SPOKEN_RELEASE_TEAM: b.id,
      SPOKEN_ARCHIVE_URL: `http://127.0.0.1:${archive.address().port}/`,
    };
    await promisify(execFile)(process.execPath, [SOUNDS, `--lang=${lang}`, "readables"], { env });
    assert.deepEqual(readdirSync(sounds).sort(), [".from-takes", "b-1"]);
    assert.equal(readFileSync(join(sounds, "b-1", "01.ogg"), "utf8"), `spoken-clip-pointer encodings/${first} 4\n`);
    assert.equal(readFileSync(join(sounds, "b-1", "02.ogg"), "utf8"), `spoken-clip-pointer encodings/${second} 3\n`);
    assert.deepEqual(readPieceLengths("readables", lang), { "b-1": "1 .4" });

    // With SPOKEN_PIECES=0 the page is one clip again, and the last run's lengths are gone.
    env.SPOKEN_PIECES = "0";
    await promisify(execFile)(process.execPath, [SOUNDS, `--lang=${lang}`, "readables"], { env });
    assert.deepEqual(readdirSync(sounds).sort(), [".from-takes", "b-1.ogg"]);
    assert.deepEqual(readPieceLengths("readables", lang), {});
  } finally {
    archive.close();
    sql(`delete from "take_pieces" where "source" = 'readables' and "sha256" = ${lit(B_SHA)}`);
    await writePieceLengths("readables", lang, {});
    try {
      rmdirSync(join(ROOT, "build", "pieces"));
    } catch {
      // Another run's lengths are still there.
    }
    removeBuild("readables");
  }
});

test("a quests line whose team deleted a piece from its own bucket ships whole, though its clip is in ours", { skip }, async () => {
  const { sql, lit } = seed;
  const encoded = "d".repeat(64);
  const [first, second] = ["3".repeat(64), "4".repeat(64)];
  sql(`insert into "take_encoding" ("source", "sha256", "profile", "encodedSha256", "bytes", "durationSec")
       values ('quests', ${lit(B_SHA)}, 'ogg-q0-44k', ${lit(encoded)}, 10, 9)`);
  sql(`insert into "take_pieces" ("source", "sha256", "profile", "method", "encodedSha256s", "bytes", "lengthsSec")
       values ('quests', ${lit(B_SHA)}, 'ogg-q0-44k', 'times', array[${lit(first)}, ${lit(second)}], '{6, 4}', '{5.25, 3.75}')`);
  // The pieces were cut after the team brought its bucket; the whole clip stayed in ours.
  const [backend] = sql(`insert into "storage_backend" ("teamId", "label", "provider", "endpoint", "bucket", "accessKeyId", "secretSealed")
    values (${lit(b.id)}, 'test', 'r2', 'https://bucket.invalid', 'team-test', 'key', 'sealed') returning "id"`)[0];
  sql(`insert into "archive_object" ("prefix", "sha256", "backendId", "teamId") values ('encodings', ${lit(second)}, ${lit(backend)}, ${lit(b.id)})`);
  // The team deleted the second piece: the site answers 404 for it alone.
  const archive = createServer((request, response) =>
    response.writeHead(request.url.endsWith(second) ? 404 : 200, { "content-length": "10" }).end());
  await new Promise((resolve) => archive.listen(0, "127.0.0.1", resolve));
  const out = join(ROOT, "build", "quests", lang, "audio");
  try {
    const env = {
      PATH: process.env.PATH, LOCAL_DB: seed.url, SPOKEN_CLIP_POINTERS: "1", SPOKEN_RELEASE_TEAM: b.id,
      SPOKEN_ARCHIVE_URL: `http://127.0.0.1:${archive.address().port}/api/archive/`,
    };
    await promisify(execFile)(process.execPath, [SOUNDS, `--lang=${lang}`, "quests"], { env });
    const [stem] = Object.keys(JSON.parse(readFileSync(join(out, "durations.json"), "utf8")));
    assert.match(readFileSync(join(out, `${stem}.ogg`), "utf8"), new RegExp(`encodings/${encoded} 10`));
    assert.deepEqual(JSON.parse(readFileSync(join(out, "pieces.json"), "utf8")), {});
  } finally {
    archive.close();
    sql(`delete from "archive_object" where "backendId" = ${lit(backend)}`);
    sql(`delete from "storage_backend" where "id" = ${lit(backend)}`);
    sql(`delete from "take_pieces" where "sha256" = ${lit(B_SHA)}`);
    sql(`delete from "take_encoding" where "sha256" = ${lit(B_SHA)}`);
    removeBuild("quests");
  }
});
