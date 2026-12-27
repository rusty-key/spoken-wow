// Needs DATABASE_URL naming a migrated test database, as a superuser who may create databases:
// the sync runs between two scratch databases made with its schema. Skipped without one.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "sync-section.sh");
const url = process.env.DATABASE_URL;
const skip = url ? false : "DATABASE_URL is not set";
const tag = randomUUID().slice(0, 8);
const names = { up: `sync_up_${tag}`, down: `sync_down_${tag}` };
const urlOf = (name) => {
  const at = new URL(url);
  at.pathname = `/${name}`;
  return at.toString();
};
const psql = (db, sql) =>
  execFileSync("psql", [db, "-qtAX", "-v", "ON_ERROR_STOP=1", "-f", "-"], { input: sql, encoding: "utf8" }).trim();

// Teams of the same slug have different ids in each database, as production and a laptop do. No
// team voices xqBB here.
// One team besides stimmen has the plain packs of xqAA in each.
const teams = (plain) => `
  insert into "team" ("slug", "name") values ('english', 'English'), ('stimmen', 'Stimmen'), ('${plain}', 'Plain');
  insert into "team_language" ("teamId", "lang", "packName")
    select "id", case "slug" when 'english' then 'enUS' else 'xqAA' end,
           case "slug" when 'stimmen' then 'slug' else 'plain' end from "team";`;

before(() => {
  if (!url) return;
  const schema = execFileSync("pg_dump", ["--schema-only", "--no-owner", url], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  for (const name of Object.values(names)) {
    psql(url, `create database "${name}"`);
    execFileSync("psql", [urlOf(name), "-qX", "-v", "ON_ERROR_STOP=1", "-f", "-"], { input: schema, stdio: ["pipe", "ignore", "pipe"] });
  }
  // Upstream gone has the plain packs, a team this machine lacks.
  psql(urlOf(names.up), `${teams("gone")}
    insert into "take" ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "teamId")
      select 'places', case t."slug" when 'english' then 'enUS' else 'xqAA' end, t."slug" || '.mp3', t."slug", 1, true,
             'generated', 1, t."id" from "team" t
      union all select 'places', 'xqBB', 'nobody.mp3', 'nobody', 1, true, 'generated', 1, "id" from "team" where "slug" = 'stimmen';
    insert into "line_ignore" ("lineId", "reason", "lang", "teamId")
      select 'team-' || "slug", 'x', 'xqAA', "id" from "team" where "slug" <> 'english'
      union all select 'language', 'x', 'xqAA', null
      union all select 'everywhere', 'x', null, null;
    insert into "infill_plan" ("teamId", "lang", "file", "takeVersion", "sha256", "shown")
      select "id", 'xqAA', 'f', 1, 's', 'Hi.' from "team" where "slug" = 'stimmen';
    insert into "infill_variant" ("teamId", "planId", "phrase", "race") select "teamId", "id", 0, 'orc' from "infill_plan";
    insert into "infill_encoding" ("variantId", "profile", "encodedSha256", "bytes", "lengthSec") select "id", 'p', 'e', 1, 1 from "infill_variant";`);
  psql(urlOf(names.down), teams("lokal"));
});

after(() => {
  if (!url) return;
  for (const name of Object.values(names)) psql(url, `drop database if exists "${name}" with (force)`);
});

test("a synced row goes to the local team of its slug, else the one with plain packs, and a language's own ignore keeps no team", { skip }, () => {
  execFileSync("bash", [SCRIPT, "places", "lore_line", "line_ignore", "infill_plan", "infill_variant", "infill_pieces", "infill_encoding"], {
    input: "y\n",
    env: { ...process.env, SOURCE_DB: urlOf(names.up), LOCAL_DB: urlOf(names.down) },
    stdio: ["pipe", "ignore", "pipe"],
  });
  const down = urlOf(names.down);
  const rows = (sql) => psql(down, sql).split("\n").filter(Boolean);
  assert.deepEqual(rows(`select k."lineId" || ' ' || t."slug" from "take" k join "team" t on t."id" = k."teamId" order by 1`), [
    "english english",
    "gone lokal",
    "nobody english",
    "stimmen stimmen",
  ]);
  assert.deepEqual(
    rows(`select i."lineId" || ' ' || coalesce(i."lang", '-') || ' ' || coalesce(t."slug", '-')
            from "line_ignore" i left join "team" t on t."id" = i."teamId" order by 1`),
    ["everywhere - -", "language xqAA -", "team-gone xqAA lokal", "team-stimmen xqAA stimmen"],
  );
  assert.deepEqual(
    rows(`select t."slug" || ' ' || e."encodedSha256" from "infill_encoding" e
            join "infill_variant" v on v."id" = e."variantId" join "team" t on t."id" = v."teamId"
            join "infill_plan" p on p."id" = v."planId" and p."teamId" = v."teamId"`),
    ["stimmen e"],
  );
});

test("the synced barks are production's alone, though this machine types their NPC otherwise", { skip }, () => {
  const [up, down] = [urlOf(names.up), urlOf(names.down)];
  const types = `insert into "race" ("key") values ('orc'), ('troll');
    insert into "gender" ("race", "gender") values ('orc', 'female'), ('troll', 'male');`;
  const npc = (race, gender) => `insert into "npc" ("npcKind", "npcId", "race", "gender", "provenance")
    values ('creature', 7, '${race}', '${gender}', 'display');`;
  psql(up, `${types} ${npc("orc", "female")}
    insert into "npc_bark_clip" ("gameFile", "text") values (5, 'Hail.');
    insert into "npc_bark_set" ("setId", "greeting", "farewell", "pissed") values (1, '{5}', '{}', '{}');
    insert into "npc_bark_creature" ("npcId", "setId") values (7, 1);`);
  psql(down, `${types} ${npc("troll", "male")}`);
  const sync = () => execFileSync("bash", [SCRIPT, "quests", "npc_bark_set", "npc_bark", "npc_bark_creature", "npc_bark_clip"], {
    input: "y\n",
    env: { ...process.env, SOURCE_DB: up, LOCAL_DB: down },
    stdio: ["pipe", "ignore", "pipe"],
  });
  sync();
  const barks = `select "id" || ' ' || "gameFile" || ' ' || "race" || ' ' || "text" from "npc_bark" order by "id"`;
  assert.equal(psql(down, barks), psql(up, barks));
  // And an NPC typed here afterwards still gets its barks.
  psql(down, `update "npc" set "race" = 'troll', "flavor" = 'x' where "npcId" = 7`);
  psql(down, `insert into "npc_bark_clip" ("gameFile", "text") values (6, 'Bye.');
    update "npc_bark_set" set "farewell" = '{6}' where "setId" = 1;`);
  assert.match(psql(down, barks), / 6 troll Bye\./);
});

test("a section's clips sync past another section's local rows holding their ids, and those rows stay", { skip }, () => {
  const [up, down] = [urlOf(names.up), urlOf(names.down)];
  const clip = (source, sha) => `
    insert into "take_encoding" ("id", "source", "sha256", "profile", "encodedSha256", "bytes") values (900, '${source}', '${sha}', 'p', 'e', 1);
    insert into "take_pieces" ("id", "source", "sha256", "profile", "method") values (900, '${source}', '${sha}', 'p', 'whole');
    select setval('take_encoding_id_seq', 900), setval('take_pieces_id_seq', 900);`;
  psql(up, clip("readables", "a".repeat(64)));
  psql(down, clip("quests", "b".repeat(64)));
  execFileSync("bash", [SCRIPT, "readables", "book_line", "book_page"], {
    input: "y\n",
    env: { ...process.env, SOURCE_DB: up, LOCAL_DB: down },
    stdio: ["pipe", "ignore", "pipe"],
  });
  for (const table of ["take_encoding", "take_pieces"]) {
    assert.equal(psql(down, `select string_agg("source", ' ' order by "source") from "${table}"`), "quests readables", table);
  }
});
