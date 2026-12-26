// Needs DATABASE_URL naming a migrated test database (spoken_ci_pin), as an owner that bypasses
// row-level security; skipped without one.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import pg from "pg";

import { seedDatabase } from "../../pipelines/lib/test-db.mjs";
import { languageNames, liveActors, releaseTeam, teamPackFolders } from "./release-team.mjs";

const seed = seedDatabase();
const skip = seed ? false : "DATABASE_URL is not set";
const db = seed && new pg.Pool({ connectionString: seed.url, max: 1 });
let lang;
let other;
let only;
let first;
let second;
let elsewhere;

before(async () => {
  if (!seed) return;
  lang = await seed.language({ name: "Xq German", native: "Xq Deutsch" });
  other = await seed.language();
  only = await seed.language();
  first = await seed.team(lang, { packName: "plain", official: true });
  second = await seed.team(lang, { packName: "slug", official: false, name: "Stimmen" });
  elsewhere = await seed.team(other, { packName: "plain" });
  await seed.team(only, { packName: "slug", official: false });
});

after(async () => {
  await seed?.cleanup();
  await db?.end();
});

test("a team with plain packs builds them", { skip }, async () => {
  const team = await releaseTeam(db, lang, first.slug);
  assert.deepEqual(team, {
    id: first.id, slug: first.slug, name: first.name, official: true, packName: "plain", kind: "ai", game: "classic", donation: null, authors: [],
    language: { code: lang, name: "Xq German", native: "Xq Deutsch", client: false },
  });
});

test("a Retail team is never a language's default, and builds when it is named", { skip }, async () => {
  const both = seed.language();
  const classic = seed.team(both);
  const retail = seed.team(both, { packName: "slug", game: "retail" });
  assert.equal((await releaseTeam(db, both, null)).id, classic.id);
  assert.equal((await releaseTeam(db, both, retail.slug)).game, "retail");
  const alone = seed.language();
  seed.team(alone, { packName: "slug", game: "retail" });
  await assert.rejects(releaseTeam(db, alone, null), { message: `${alone} has no team` });
});

test("a team's packs are credited to its members in the language, admins first, then by who joined first, leaving out voice actors and test accounts", { skip }, async () => {
  const team = await seed.team(lang, { packName: "slug", official: false });
  seed.member(team.id, lang, { name: "Early", grantedAt: "2026-01-01" });
  seed.member(team.id, lang, { name: "Admin", capabilities: ["regenerate", "admin"], grantedAt: "2026-06-01" });
  seed.member(team.id, lang, { name: "Late", capabilities: ["record", "ignore"], grantedAt: "2026-03-01" });
  seed.member(team.id, lang, { name: "Banned", grantedAt: "2025-01-01", banned: true });
  seed.member(team.id, lang, { name: "Pardoned", grantedAt: "2026-09-01", banned: true, banExpires: "2026-01-01" });
  seed.member(team.id, lang, { name: "Suspended", grantedAt: "2025-01-01", banned: true, banExpires: "2999-01-01" });
  seed.member(team.id, lang, { name: "  ", grantedAt: "2025-01-01" });
  seed.member(team.id, lang, { name: "\u3000\t", grantedAt: "2025-01-01" });
  seed.member(team.id, other, { name: "Elsewhere", capabilities: ["admin"] });
  seed.member(team.id, lang, { name: "Actor", capabilities: ["record"], grantedAt: "2025-01-01" });
  seed.member(team.id, lang, { name: "Test", grantedAt: "2025-01-01" });
  seed.member(team.id, lang, { name: "test 2", capabilities: ["admin"], grantedAt: "2025-01-01" });
  seed.member(team.id, lang, { name: "Tester", grantedAt: "2026-10-01" });
  assert.deepEqual((await releaseTeam(db, lang, team.slug)).authors, ["Admin", "Early", "Late", "Pardoned", "Tester"]);
});

test("a team's donation link in the language comes with it, and not another language's", { skip }, async () => {
  const { sql, lit } = seed;
  seed.onCleanup(`delete from "pack_donation" where "teamId" = ${lit(second.id)}`);
  sql(`insert into "pack_donation" ("teamId", "lang", "url") values (${lit(second.id)}, ${lit(lang)}, 'https://ko-fi.com/stimmen')`);
  sql(`insert into "pack_donation" ("teamId", "lang", "url") values (${lit(elsewhere.id)}, ${lit(lang)}, 'https://ko-fi.com/other')`);
  seed.onCleanup(`delete from "pack_donation" where "teamId" = ${lit(elsewhere.id)}`);
  assert.equal((await releaseTeam(db, lang, second.slug)).donation, "https://ko-fi.com/stimmen");
  assert.equal((await releaseTeam(db, other, elsewhere.slug)).donation, null);
});

test("a team whose packs carry its slug builds those", { skip }, async () => {
  const team = await releaseTeam(db, lang, second.slug);
  assert.equal(team.id, second.id);
  assert.equal(team.name, "Stimmen");
  assert.equal(team.official, false);
  assert.equal(team.packName, "slug");
});

test("no slug is the language's only team, whatever its packs are named", { skip }, async () => {
  assert.equal((await releaseTeam(db, other, null)).id, elsewhere.id);
  assert.equal((await releaseTeam(db, only, null)).packName, "slug");
});

test("no slug in a language with several teams is refused, not given a main team", { skip }, async () => {
  await assert.rejects(releaseTeam(db, lang, null), { message: `${lang} has several teams: name one with --team` });
});

test("a language with no team is refused", { skip }, async () => {
  const empty = await seed.language();
  await assert.rejects(releaseTeam(db, empty, null), { message: `${empty} has no team` });
});

test("a team that does not voice the language is refused", { skip }, async () => {
  await assert.rejects(releaseTeam(db, lang, elsewhere.slug), { message: `no team ${elsewhere.slug} voices ${lang}` });
});

test("a code with no language row is refused", { skip }, async () => {
  await assert.rejects(releaseTeam(db, "qqQQ", null), { message: "qqQQ is not a language" });
});

test("every language's names come with it, for index-v2.json", { skip }, async () => {
  const names = await languageNames(db);
  assert.deepEqual(names.find((row) => row.code === lang), { code: lang, name: "Xq German", native: "Xq Deutsch" });
  assert.ok(names.some((row) => row.code === "deDE"));
});

test("a delisting takes every folder the team's pack can have: plain or with its slug, as its pack name says", { skip }, async () => {
  const sides = ["Alliance", "Horde", "Shared", "Gossip"];
  assert.deepEqual(await teamPackFolders(db, "quests", lang, second.slug), sides.map((side) => `SpokenQuestsAudio${side}_${lang}_${second.slug}`));
  assert.deepEqual(await teamPackFolders(db, "places", lang, first.slug), [`SpokenPlacesAudio_${lang}`]);
  await assert.rejects(teamPackFolders(db, "places", lang, elsewhere.slug), { message: `no team ${elsewhere.slug} voices ${lang}` });
});

test("a voice actor team's actors are those whose live recordings it ships, in the order they first recorded", { skip }, async () => {
  const actors = await seed.team(lang, { packName: "slug", kind: "va" });
  const record = (file, credit, createdAt, extra = {}) =>
    seed.recording({ team: actors.id, source: "places", lang, file, lineId: `z:${file}`, sha256: null, credit, createdAt, ...extra });
  record("1", "Bo", "2026-03-01");
  record("2", "Ada", "2026-02-01");
  record("3", "Bo", "2026-01-01");
  // Replaced, removed, or in another section: not shipped, so not credited.
  record("4", "Old", "2025-01-01");
  record("4", "Cy", "2026-04-01", { version: 2 });
  record("5", "Gone", "2025-01-01", { deleted: true });
  seed.recording({ team: actors.id, source: "readables", lang, file: "6", lineId: "b:6", sha256: null, credit: "Elsewhere", createdAt: "2025-01-01" });

  assert.equal((await releaseTeam(db, lang, actors.slug)).kind, "va");
  assert.deepEqual(await liveActors(db, "places", lang, actors.id), ["Bo", "Ada", "Cy"]);
});
