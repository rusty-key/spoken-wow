import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { seedDatabase } from "../../pipelines/lib/test-db.mjs";
import { encodesOf } from "../lib/archives.mjs";
import { cacheSuffix } from "../lib/encodings.mjs";
import { fillCache, keyOf, liveEncodings, teamEncoding } from "./fetch-encodings.mjs";

const hash = (algorithm, text) => createHash(algorithm).update(text).digest("hex");

test("names the quests cache the way package-audio.sh does", () => {
  const before = process.env.CACHE_ROOT;
  process.env.CACHE_ROOT = "/c";
  try {
    assert.equal(encodesOf("quests", "enUS"), "/c/ogg-q0-44k");
    assert.equal(encodesOf("quests", "deDE"), "/c/deDE-ogg-q0-44k");
    assert.equal(encodesOf("quests", "enUS", "ogg-q0-44k-soft"), "/c/ogg-q0-44k-soft");
  } finally {
    if (before === undefined) delete process.env.CACHE_ROOT;
    else process.env.CACHE_ROOT = before;
  }
});

test("lays each encoding under its master's md5, and skips what it cannot place", async () => {
  const archive = mkdtempSync(join(tmpdir(), "enc-archive-"));
  const cache = join(mkdtempSync(join(tmpdir(), "enc-cache-")), "ogg-q0-44k");
  mkdirSync(join(archive, "blobs/takes"), { recursive: true });
  writeFileSync(join(archive, "blobs/takes", hash("sha256", "master")), "master");
  const rows = [
    { sha256: hash("sha256", "master"), encodedSha256: hash("sha256", "ogg") },
    { sha256: hash("sha256", "absent"), encodedSha256: hash("sha256", "other") },
  ];

  const tally = await fillCache(rows, { archive, cache, base: "https://archive.test/", fetchImpl: async () => new Response("ogg") });

  assert.deepEqual({ ...tally, failed: tally.failed.length }, { fetched: 1, cached: 0, noMaster: 1, failed: 0 });
  assert.equal(readFileSync(join(cache, `${hash("md5", "master")}.ogg`), "utf8"), "ogg");

  const again = await fillCache(rows.slice(0, 1), { archive, cache, base: "https://archive.test/", fetchImpl: async () => new Response("x") });
  assert.equal(again.cached, 1);
  assert.equal(existsSync(join(cache, `${hash("md5", "master")}.ogg.part`)), false);
});

test("lays a places, readables or bosses encoding under its take's hash, where sounds.mjs looks", async () => {
  const archive = mkdtempSync(join(tmpdir(), "enc-archive-"));
  const cache = mkdtempSync(join(tmpdir(), "enc-cache-"));
  mkdirSync(join(archive, "blobs/takes"), { recursive: true });
  const sha256 = hash("sha256", "master");
  writeFileSync(join(archive, "blobs/takes", sha256), "master");
  const rows = [{ sha256, encodedSha256: hash("sha256", "ogg") }];

  const tally = await fillCache(rows, { archive, cache, base: "https://archive.test/", key: keyOf("places"), fetchImpl: async () => new Response("ogg") });

  assert.equal(tally.fetched, 1);
  assert.equal(readFileSync(join(cache, `${sha256}.ogg`), "utf8"), "ogg");
});

// Needs DATABASE_URL naming a migrated test database, as an owner that bypasses row-level
// security; skipped without one.
const seed = seedDatabase();
after(() => seed?.cleanup());

test("reads the takes of the team it names, else of the team with plain packs", { skip: seed ? false : "DATABASE_URL is not set" }, () => {
  const lang = seed.language();
  const plain = seed.team(lang);
  const other = seed.team(lang, { packName: "slug" });
  const shas = [];
  for (const team of [plain, other]) {
    const sha256 = `eq-${team.slug}`;
    shas.push(sha256);
    seed.take({ team: team.id, source: "quests", lang, file: `${team.slug}.mp3`, lineId: team.slug, sha256 });
    seed.sql(`insert into "take_encoding" ("source", "sha256", "profile", "encodedSha256", "bytes")
              values ('quests', ${seed.lit(sha256)}, 'ogg-q0-44k', ${seed.lit(`enc-${team.slug}`)}, 1)`);
  }
  seed.onCleanup(`delete from "take_encoding" where "sha256" in (${shas.map(seed.lit).join(", ")})`);
  assert.deepEqual(liveEncodings(seed.url, "quests", lang), [{ sha256: `eq-${plain.slug}`, encodedSha256: `enc-${plain.slug}`, prefix: "takes", suffix: "" }]);
  assert.deepEqual(liveEncodings(seed.url, "quests", lang, other.slug), [{ sha256: `eq-${other.slug}`, encodedSha256: `enc-${other.slug}`, prefix: "takes", suffix: "" }]);
  // One section's takes only.
  assert.deepEqual(liveEncodings(seed.url, "places", lang), []);
});

test("reads a team's encodings in the profile its packs ship", { skip: seed ? false : "DATABASE_URL is not set" }, () => {
  const lang = seed.language();
  const team = seed.team(lang);
  const sha256 = `soft-${team.slug}`;
  seed.take({ team: team.id, source: "quests", lang, file: `${team.slug}.mp3`, lineId: team.slug, sha256 });
  for (const profile of ["ogg-q0-44k", "ogg-q0-44k-soft"]) {
    seed.sql(`insert into "take_encoding" ("source", "sha256", "profile", "encodedSha256", "bytes")
              values ('quests', ${seed.lit(sha256)}, ${seed.lit(profile)}, ${seed.lit(`enc-${profile}`)}, 1)`);
  }
  seed.onCleanup(`delete from "take_encoding" where "sha256" = ${seed.lit(sha256)}`);
  seed.sql(`update "team" set "packProfile" = 'ogg-q0-44k-soft' where "id" = ${seed.lit(team.id)}`);

  assert.deepEqual(teamEncoding(seed.url, lang), { team: team.id, profile: "ogg-q0-44k-soft" });
  assert.deepEqual(liveEncodings(seed.url, "quests", lang), [{ sha256, encodedSha256: "enc-ogg-q0-44k-soft", prefix: "takes", suffix: "" }]);
});

test("reads a voice actor team's live recordings, whose masters are recordings", { skip: seed ? false : "DATABASE_URL is not set" }, () => {
  const lang = seed.language();
  const team = seed.team(lang, { kind: "va" });
  const sha256 = `rec-${team.slug}`;
  seed.recording({ team: team.id, source: "places", lang, file: "z-1", lineId: "z:1", sha256, credit: "Ada" });
  seed.sql(`insert into "take_encoding" ("source", "sha256", "profile", "encodedSha256", "bytes")
            values ('places', ${seed.lit(sha256)}, 'ogg-q0-44k', 'enc-rec', 1)`);
  seed.onCleanup(`delete from "take_encoding" where "sha256" = ${seed.lit(sha256)}`);

  assert.deepEqual(liveEncodings(seed.url, "places", lang), [{ sha256, encodedSha256: "enc-rec", prefix: "recordings", suffix: "" }]);
});

test("finds a recording's master among the recordings", async () => {
  const archive = mkdtempSync(join(tmpdir(), "enc-archive-"));
  const cache = mkdtempSync(join(tmpdir(), "enc-cache-"));
  mkdirSync(join(archive, "blobs/recordings"), { recursive: true });
  const sha256 = hash("sha256", "recorded");
  writeFileSync(join(archive, "blobs/recordings", sha256), "recorded");
  const rows = [{ sha256, encodedSha256: hash("sha256", "ogg"), prefix: "recordings" }];

  const tally = await fillCache(rows, { archive, cache, base: "https://archive.test/", key: keyOf("places"), fetchImpl: async () => new Response("ogg") });

  assert.equal(tally.fetched, 1);
  assert.equal(readFileSync(join(cache, `${sha256}.ogg`), "utf8"), "ogg");
});

test("reads the encoding with the voice's effects, and caches it under a name of its own", { skip: seed ? false : "DATABASE_URL is not set" }, async () => {
  const lang = seed.language();
  const team = seed.team(lang);
  const sha256 = hash("sha256", team.slug);
  const effects = "lowshelf=120:-1.5";
  seed.take({ team: team.id, source: "quests", lang, file: `${team.slug}.mp3`, lineId: team.slug, sha256, origin: "generated", voice: "scourge-male-dark" });
  for (const [profile, encoded] of [["ogg-q0-44k", "dry"], [`ogg-q0-44k+${effects}`, hash("sha256", "ogg")]]) {
    seed.sql(`insert into "take_encoding" ("source", "sha256", "profile", "encodedSha256", "bytes")
              values ('quests', ${seed.lit(sha256)}, ${seed.lit(profile)}, ${seed.lit(encoded)}, 1)`);
  }
  seed.onCleanup(`delete from "take_encoding" where "sha256" = ${seed.lit(sha256)}`);
  seed.sql(`insert into "voice_effect" ("teamId", "lang", "key", "effects") values (${seed.lit(team.id)}, ${seed.lit(lang)}, 'scourge', ${seed.lit(effects)})`);

  const rows = liveEncodings(seed.url, "quests", lang);
  const suffix = cacheSuffix(`ogg-q0-44k+${effects}`);
  assert.deepEqual(rows, [{ sha256, encodedSha256: hash("sha256", "ogg"), prefix: "takes", suffix }]);

  const archive = mkdtempSync(join(tmpdir(), "enc-archive-"));
  const cache = mkdtempSync(join(tmpdir(), "enc-cache-"));
  mkdirSync(join(archive, "blobs/takes"), { recursive: true });
  writeFileSync(join(archive, "blobs/takes", sha256), "master");
  await fillCache(rows, { archive, cache, base: "https://archive.test/", fetchImpl: async () => new Response("ogg") });
  assert.equal(readFileSync(join(cache, `${hash("md5", "master")}${suffix}.ogg`), "utf8"), "ogg");
});
